#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Kestra OS: Kestra diventa il desktop di Windows.

Richiesta di Alessio (24/11/2026): "Kestra deve diventare il sistema operativo, deve essere direttamente il
desktop, deve raggruppare da sola le app in cartelle, se c'è una webcam deve vedermi: con le mani ingrandisco,
rimpicciolisco e sposto finestre e video, deve riconoscere il volto".

Cosa fa (il perché delle scelte è in docs/decisioni/STORICO.md, "Kestra OS"):
- una finestra a tutto schermo (pywebview) che sta SEMPRE sotto le altre finestre e sopra il desktop di Explorer,
  con le icone di Windows nascoste: al posto del desktop c'è Kestra (kestra_finestre.keep_bottom);
- la pagina è desktop/os/os.html, servita da un piccolo server locale (127.0.0.1:47840) che serve anche la sfera
  (web/orb.js) e passa le chiamate /api/* al server di Kestra col token, così la pagina il token non lo vede;
- app installate raggruppate da sole in cartelle (kestra_app_catalogo), a zero token;
- webcam: mani (kestra_visione + kestra_gesti) per prendere, spostare, ingrandire, rimpicciolire le finestre
  (anche i video dell'HUD), volto del Capo riconosciuto in locale;
- Windows resta sotto: kernel, driver, app e la barra delle applicazioni (a meno della "modalità totale").
Uscita di sicurezza: Ctrl+Alt+Fine (se c'è il pacchetto keyboard) o il pulsante "Esci" nelle impostazioni;
le icone del desktop e la barra tornano sempre come prima.
"""

import json
import re
import mimetypes
import os
import socket
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DIR = Path(__file__).resolve().parent
OS_DIR = DIR / "os"
WEB_DIR = DIR.parent / "web"
ICON_DIR = DIR / "os_icone"
LOCAL_CFG = DIR / "config.local.json"
HUD_STATE = DIR / "hud_state.json"
LOG = DIR / "kestra_os.log"
PORT = 47840
APP_PORT = 47841  # la web app VERA di Kestra dentro il desktop (stesso grafo, stesse funzioni)
APP_TOKEN = "kestra-os"  # segnaposto nella pagina: il token vero lo aggiunge solo il server locale
TITLE = "Kestra OS"

sys.path.insert(0, str(DIR))
import kestra_app_catalogo as catalogo  # noqa: E402
import kestra_finestre as fin  # noqa: E402
import kestra_os_comandi as comandi  # noqa: E402
import kestra_abitudini as abitudini  # noqa: E402
import kestra_file  # noqa: E402
import kestra_occhio  # noqa: E402
from kestra_gesti import Gestures, Magnet, settings_from  # noqa: E402

DEFAULTS = {
    "os_gesti": True,          # mani dalla webcam
    "os_volto": True,          # riconoscimento del volto
    "os_solo_capo": True,      # i gesti valgono solo se la webcam vede il Capo (dopo la registrazione del volto)
    "os_taskbar": False,       # False (predefinito) = barra di Windows nascosta + Barra Start di Kestra sempre sopra
    "os_blocca_assente": False,  # blocca il PC se il Capo va via e davanti c'è un altro volto
    "os_camera": 0,            # numero = webcam del PC; "occhio" = sempre lo XIAO (senza webcam lo prova da sola)
    "os_occhio": "http://kestra-occhio.local:81/stream",  # flusso dell'occhio XIAO (hardware/kestra_occhio)
    "os_ascolto": True,        # Kestra ascolta sempre dal microfono del PC (accende l'ascolto di Kestra Desktop)
    "os_calib": {},            # "calibra visione": mano dominante, area della webcam, pizzico, fluidità
    "os_ologramma": True,      # contorno olografico sopra la finestra puntata/presa e anello della selezione
    "os_lancio": True,         # finestre lasciate in corsa scivolano; lancio forte = via; bordi = mezzo/tutto schermo
    "os_lancio_fuori": "chiudi",  # finestra lanciata fuori dallo schermo: "chiudi" (come la X) o "riduci"
    "os_scatto": "chiudi",      # scatto veloce di lato a mano aperta sopra una finestra: "chiudi" o "riduci"
    "os_mani_sguardo": True,    # le mani comandano solo se guardi lo schermo (volto verso la webcam)
    "os_accartoccia": "riduci",  # due mani strette sulla finestra: "riduci", "chiudi" o "no"
    "os_tema": "viola",        # "viola" (Viola Lab, 26/11/2026) o "classico" (nero e verde neon di prima)
    "os_widget": {},           # widget del desktop: {"L": [...], "R": [...]} (vuoto = disposizione di base)
    "os_widget_auto": False,   # "Sempre da sola": Kestra riorganizza i widget senza chiedere (e te lo dice)
    "os_meteo": "Klagenfurt",  # città del widget Meteo
    # Mentre Kestra dorme (Alessio 26/11: "l'apertura file a voce e la gestione con le mani deve funzionare se
    # attivato"): le mani comandano lo stesso, e i comandi chiari del PC a voce (apri app/file, finestre) si fanno
    # in silenzio. Kestra non risponde e non chiama il server finché non la svegli.
    "os_sonno_mani": True,
    "os_sonno_comandi": True,
    # Aprendo Chrome (dalla barra, dal menu o a voce) Chrome chiede ogni volta quale profilo usare (Alessio 27/11).
    # False = entra subito nel profilo di "chrome_profile" o nell'ultimo usato, come dal 26/11.
    "os_chrome_scegli": True,
}
HABITS_FILE = DIR / "os_abitudini.json"
APPS_CACHE_FILE = DIR / "os_apps_cache.json"
SHELL = None  # la Shell accesa (per i comandi a voce che arrivano da Kestra Desktop su /os/comando)
_CFG_CACHE = (None, 0.0, None)  # (path, mtime, dict)
_SSL_CTX = None


def log(msg: str) -> None:
    line = time.strftime("%H:%M:%S ") + str(msg)
    if not getattr(sys.stdout, "_kestra_log", False):  # con pythonw stdout è già il registro: niente righe doppie
        print(line, flush=True)
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def load_cfg() -> dict:
    global _CFG_CACHE
    for p in (LOCAL_CFG, DIR / "config.json"):
        try:
            mt = p.stat().st_mtime
            if _CFG_CACHE[0] == p and _CFG_CACHE[1] == mt and _CFG_CACHE[2] is not None:
                return _CFG_CACHE[2]
            d = json.loads(p.read_text(encoding="utf-8"))
            if d:
                merged = {**DEFAULTS, **d}
                _CFG_CACHE = (p, mt, merged)
                return merged
        except Exception:
            pass
    return dict(DEFAULTS)


def save_cfg(patch: dict) -> dict:
    global _CFG_CACHE
    data = {}
    try:
        data = json.loads(LOCAL_CFG.read_text(encoding="utf-8"))
    except Exception:
        pass
    data.update({k: v for k, v in patch.items() if k in DEFAULTS})
    LOCAL_CFG.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    merged = {**DEFAULTS, **data}
    try:
        _CFG_CACHE = (LOCAL_CFG, LOCAL_CFG.stat().st_mtime, merged)
    except Exception:
        _CFG_CACHE = (None, 0.0, None)
    return merged


def server_base(cfg: dict) -> str:
    base = str(cfg.get("server_url", "")).strip().rstrip("/")
    if base and not base.startswith(("http://", "https://")):
        base = "https://" + base
    return base


def ssl_ctx():
    global _SSL_CTX
    if _SSL_CTX is not None:
        return _SSL_CTX
    try:
        import certifi
        import ssl
        _SSL_CTX = ssl.create_default_context(cafile=certifi.where())
        return _SSL_CTX
    except Exception:
        return None


def pc_id() -> str:
    return f"desktop-{socket.gethostname().lower()}"[:60]


# ── server locale: pagina, sfera, icone, ponte verso il server di Kestra ──
# Cloudflare risponde 403 alle richieste con la firma "Python-urllib" (Alessio, 24/11/2026: "Errore 403" al centro
# di Kestra OS). Kestra Desktop manda da sempre la firma di un browser: qui si fa lo stesso per tutte le chiamate.
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"


def fetch(url: str, timeout: int = 15):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": BROWSER_UA}), timeout=timeout, context=ssl_ctx())


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *a):
        # la pagina e i suoi file (non le chiamate /api, troppe): serve a capire se WebView2 la sta caricando
        code = str(a[1]) if len(a) > 1 else ""
        path = str(getattr(self, "path", ""))
        if code[:1] in ("4", "5") or path in ("/", "/index.html", "/os/os.html"):
            log(f"pagina {self.server.server_port}: {self.command} {path} -> {code}")

    def _send(self, code: int, body: bytes, ctype: str = "text/plain; charset=utf-8", cache: str = "no-store") -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _file(self, root: Path, rel: str, cache: str = "no-store") -> bool:
        p = (root / rel).resolve()
        if root.resolve() not in p.parents or not p.is_file():
            return False
        ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        if p.suffix == ".js":
            ctype = "text/javascript; charset=utf-8"
        self._send(200, p.read_bytes(), ctype, cache=cache)
        return True

    def _try_local_brain(self, data, token: str, cfg: dict) -> bool:
        """
        Se il Cervello Unico locale (`kestra_core.brain_server` sulla RTX 5070) è acceso,
        instrada qui la chat di Kestra OS a 0 token. Se è spento o la richiesta riguarda
        moduli solo cloud (dieta, progetti, video, promemoria, allegati), ripiega su Cloudflare.
        """
        if not data or cfg.get("local_brain_enabled") is False:
            return False
        try:
            body = json.loads(data.decode("utf-8"))
        except Exception:
            return False
        if not isinstance(body, dict) or body.get("files") or body.get("image"):
            return False
        msg = str(body.get("message") or body.get("text") or "").strip()
        if not msg:
            return False

        # Richieste gestite dai moduli cloud di Jarvis-Cast restano sul Worker Cloudflare
        low = msg.lower()
        cloud_hints = (
            "dieta", "colazione", "pranzo", "cena", "spuntino", "calorie", "peso",
            "spesa", "supermercato", "calendario", "promemoria", "ricordami",
            "progetto", "lezione", "inglese", "meteo", "che tempo fa",
            "video", "musica", "canzone", "chiama ", "telefon", "claude",
        )
        if any(h in low for h in cloud_hints):
            return False

        brain_url = str(cfg.get("local_brain_url") or "http://127.0.0.1:47850").rstrip("/")
        try:
            # Check rapido (<0.35s): se il cervello locale è spento non rallenta mai Kestra OS
            with urllib.request.urlopen(urllib.request.Request(brain_url + "/health"), timeout=0.35) as hr:
                hdata = json.loads(hr.read().decode("utf-8"))
                if not hdata.get("ok"):
                    return False

            headers = {"Content-Type": "application/json", "Accept": "application/json"}
            if token:
                headers["Authorization"] = f"Bearer {token}"
            payload = json.dumps({"message": msg, "device_id": "kestra_os"}).encode("utf-8")
            req = urllib.request.Request(brain_url + "/api/core/chat", data=payload, method="POST", headers=headers)
            with urllib.request.urlopen(req, timeout=45) as r:
                res = json.loads(r.read().decode("utf-8"))
            if not res.get("ok") or not res.get("reply"):
                return False

            val = float(((res.get("neuro") or {}).get("axes") or {}).get("valence", 0.2))
            mood_name = "calma" if val >= 0.0 else "tensione"
            out = {
                "reply": str(res["reply"]),
                "model": "kestra-core-local",
                "mood": mood_name,
                "expect_reply": False,
                "tts_mute": True,
                "actions": [],
            }
            self._send(200, json.dumps(out, ensure_ascii=False).encode("utf-8"), "application/json")
            return True
        except Exception:
            return False

    def _proxy(self, method: str) -> None:
        cfg = load_cfg()
        base, token = server_base(cfg), str(cfg.get("server_token", "")).strip()
        n = int(self.headers.get("Content-Length") or 0)
        data = self.rfile.read(n) if n else None
        if method == "POST" and self.path.split("?")[0] == "/api/chat":
            if self._try_local_brain(data, token, cfg):
                return
        if not base or not token:
            return self._send(503, b'{"error":"Kestra Desktop non configurato"}', "application/json")
        req = urllib.request.Request(base + self.path, data=data, method=method, headers={
            "Authorization": f"Bearer {token}", "Content-Type": "application/json", "Accept": "application/json",
            "User-Agent": BROWSER_UA})
        try:
            with urllib.request.urlopen(req, timeout=60, context=ssl_ctx()) as r:
                self._send(r.status, r.read(), r.headers.get("Content-Type", "application/json"))
        except urllib.error.HTTPError as e:
            body = e.read()
            if e.code in (401, 403):
                log(f"server {self.path} -> {e.code}: {body[:160]!r}")
            self._send(e.code, body, "application/json")
        except Exception as e:
            self._send(502, json.dumps({"error": str(e)}).encode(), "application/json")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/", "/os.html"):
            path = "/os/os.html"
        if path.startswith("/api/"):
            return self._proxy("GET")
        if path == "/os/barra/stato" and SHELL is not None and type(self) is Handler:
            return self._send(200, json.dumps(SHELL.bar_state()).encode(), "application/json")
        if path == "/os/barra/apps" and SHELL is not None and type(self) is Handler:
            return self._send(200, json.dumps(SHELL.bar_apps()).encode(), "application/json")
        if path == "/os/webcam.jpg" and type(self) is Handler:
            # la webcam nel debug (kestra_debug.Webcam): solo col debug acceso, se no niente immagini a nessuno
            jpg = SHELL.debug_webcam() if SHELL is not None else None
            if jpg is None:
                return self._send(403 if SHELL is not None else 404, b"debug spento")
            return self._send(200 if jpg else 204, jpg, "image/jpeg")
        if path.startswith("/os/") and self._file(OS_DIR, path[4:]):
            return
        if path.startswith("/icons/") and self._file(ICON_DIR, path[7:], cache="public, max-age=86400"):
            return
        if path.startswith("/web/"):
            if WEB_DIR.exists() and self._file(WEB_DIR, path[5:]):
                return
            base = server_base(load_cfg())  # cartella web/ assente: la sfera arriva dal server
            if base:
                try:
                    with fetch(base + path[4:], 15) as r:
                        return self._send(200, r.read(), r.headers.get("Content-Type", "text/javascript"))
                except Exception:
                    pass
        self._send(404, b"non trovato")

    def do_POST(self):
        if self.path.startswith("/api/"):
            return self._proxy("POST")
        if self.path == "/os/barra/register" and SHELL is not None and type(self) is Handler:
            n = int(self.headers.get("Content-Length") or 0)
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
                SHELL.bar_register(body.get("hwnds") or [], body.get("height"))
            except Exception:
                pass
            return self._send(200, b'{"ok":true}', "application/json")
        if self.path == "/os/barra/azione" and SHELL is not None and type(self) is Handler:
            n = int(self.headers.get("Content-Length") or 0)
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
                out = SHELL.bar_action(body)
            except Exception as e:
                log(f"Azione Barra Start non riuscita: {e}")
                out = {"ok": False}
            return self._send(200, json.dumps(out).encode(), "application/json")
        if self.path == "/os/comando" and SHELL is not None and type(self) is Handler:
            # comando a voce sentito da Kestra Desktop: se è un comando del desktop lo fa subito qui
            n = int(self.headers.get("Content-Length") or 0)
            try:
                body = json.loads(self.rfile.read(n) or b"{}")
                text, woke = body.get("text", ""), body.get("woke", True) is not False
            except Exception:
                text, woke = "", True
            try:
                out = SHELL.command(text, woke)
            except Exception as e:
                log(f"Comando a voce non riuscito: {e}")
                out = None
            return self._send(200, json.dumps(out or {"handled": False}).encode(), "application/json")
        self._send(404, b"non trovato")


APP_INJECT = (b'<link rel="stylesheet" href="/os/calma.css">'
              b"<script>window.KESTRA_CALM=true;window.KESTRA_VISIBLE=true;document.documentElement.classList.add('kx-calm');"
              b"addEventListener('message',function(e){var d=e.data;if(e.source!==parent||!d)return;"
              b"if(d.kestraOS==='status'&&window.jarvisStatus)window.jarvisStatus(String(d.status||'WAITING'));"
              b"if(d.kestraOS==='visible'){window.KESTRA_VISIBLE=!!d.visible;window.dispatchEvent(new CustomEvent('kestra-visible',{detail:!!d.visible}));}});"
              # aggancio del puntatore della mano: dove sono pulsanti e campi dell'app (Kestra OS li chiede ogni secondo)
              b"addEventListener('message',function(e){if(e.source!==parent||!e.data||e.data.kestraOS!=='targets?')return;"
              b"var r=[],q=document.querySelectorAll('button,a[href],[role=button],input,textarea,select,summary');"
              b"for(var i=0;i<q.length&&r.length<300;i++){var b=q[i].getBoundingClientRect();"
              b"if(b.width>4&&b.height>4&&b.bottom>0&&b.right>0&&b.top<innerHeight&&b.left<innerWidth)r.push([b.left,b.top,b.width,b.height])}"
              b"parent.postMessage({kestraOS:'targets',rects:r,vw:innerWidth,vh:innerHeight},'*')});</script>")


class AppHandler(Handler):
    """La web app di Kestra, intera, servita in locale e messa al centro del desktop.

    Perché (Alessio, 24/11/2026: "Kestra deve essere integrata al 100%, il grafo deve essere quello di Kestra, le
    stesse funzioni tutte quante"): invece di rifare pezzi dell'app, il desktop mostra l'app vera. I file arrivano
    dal server (sempre l'ultima versione pubblicata; se il server non risponde, dalla cartella web/ del PC) e le
    chiamate /api passano di qui, dove si aggiunge il token vero. Nella pagina c'è solo un segnaposto."""

    _cache = {}

    def _static(self, path: str):
        now = time.time()
        hit = self._cache.get(path)
        if hit and now - hit[0] < 600:
            return hit[1], hit[2]
        base = server_base(load_cfg())
        if base:
            try:
                with fetch(base + path, 10) as r:
                    body, ctype = r.read(), r.headers.get("Content-Type", "application/octet-stream")
                    self._cache[path] = (now, body, ctype)
                    return body, ctype
            except Exception:
                pass
        p = (WEB_DIR / path.lstrip("/")).resolve()
        if WEB_DIR.exists() and WEB_DIR.resolve() in p.parents and p.is_file():
            ctype = "text/javascript; charset=utf-8" if p.suffix == ".js" else (mimetypes.guess_type(p.name)[0] or "application/octet-stream")
            return p.read_bytes(), ctype
        return None, None

    def do_GET(self):
        path = self.path.split("?")[0]
        if path.startswith("/api/"):
            return self._proxy("GET")
        if path in ("/", "/index.html"):
            path = "/index.html"
        if path in ("/os/calma.css", "/os/viola-app.css") and self._file(OS_DIR, path[4:]):
            return
        body, ctype = self._static(path)
        if body is None:
            return self._send(404, b"non trovato")
        if path == "/index.html":
            # l'app parte già "collegata": il segnaposto basta, il token vero lo mette _proxy
            # + meno luci in movimento (calma.css) e la sfera segue la voce del PC: Kestra OS manda lo stato
            # dell'ascolto (ascolta, pensa, parla) con postMessage e qui diventa window.jarvisStatus dell'app.
            inject = (b"<script>try{if(!localStorage.getItem('jarvis_token'))localStorage.setItem('jarvis_token','"
                      + APP_TOKEN.encode() + b"')}catch(e){}</script>" + APP_INJECT)
            if load_cfg().get("os_tema", "viola") == "viola":  # tema Viola Lab anche sulla Kestra al centro
                inject += b'<link rel="stylesheet" href="/os/viola-app.css">'
            body = body.replace(b"<head>", b"<head>" + inject, 1)
        self._send(200, body, ctype)


class Shell:
    """Stato di Kestra OS e metodi chiamati dalla pagina (window.pywebview.api.*)."""

    def __init__(self):
        self._cfg = load_cfg()
        self._win = None
        self._hwnd = 0
        self._apps_cache = None
        self._vision = None
        self._gestures = Gestures(settings_from(self._cfg.get("os_calib")))
        self._magnet = Magnet()
        self._grab = None          # {"hwnd", "rect", "p0"} finestra presa con il pizzico
        self._zoom = None          # {"hwnd", "rect"}
        self._holo = None          # contorno olografico (kestra_ologramma.py), acceso alla prima mano vista
        self._hover = (0, 0.0)     # (finestra puntata, quando l'ho cercata)
        self._fling = None         # finestra lanciata che sta scivolando
        self._face = {"faces": 0, "owner": False, "score": 0, "enrolled": False}
        self._owner_seen = 0.0
        self._last_push = 0.0
        self._closing = False
        self._apps_lock = threading.Lock()
        self._apps_refreshing = False
        self._bar_proc = None
        self._bar_hwnds = set()
        self._bar_height = 44
        self._hud_state_cache = (0.0, 0.0, "WAITING")  # (mtime, at, state)
        self._stats_cache = (0.0, {})
        self._debug_cache = (0.0, {"active": False, "elapsed": 0})
        self._habits = abitudini.Store(HABITS_FILE)

    # ── chiamate dalla pagina ──
    def log(self, msg):
        """Errori della pagina (window.onerror), così finiscono in kestra_os.log."""
        log(f"pagina JS: {str(msg)[:500]}")

    def info(self):
        return {"pc": socket.gethostname(), "server": bool(server_base(self._cfg)), "cfg": {k: self._cfg.get(k) for k in DEFAULTS},
                "vision": self._vision.status if self._vision else "spenta", "face": self._face, "debug": self.debug_status()}

    def debug_status(self, force=False):
        now = time.time()
        if not force and now - self._debug_cache[0] < 2.0:
            return self._debug_cache[1]
        try:
            import kestra_debug
            res = kestra_debug.daemon_call("status", timeout=0.15) or kestra_debug.status()
        except Exception:
            res = {"active": False, "elapsed": 0}
        self._debug_cache = (now, res)
        return res

    def debug_toggle(self):
        try:
            import kestra_debug
            res = kestra_debug.daemon_call("toggle", timeout=8.0)
            if res:
                self._debug_cache = (time.time(), res)
                return res
            msg = kestra_debug.toggle(log)
            out = {**kestra_debug.status(), "msg": msg}
            self._debug_cache = (time.time(), out)
            return out
        except Exception as e:
            log(f"Debug non riuscito: {e}")
            return {"active": False, "elapsed": 0, "msg": f"Debug non disponibile: {e}"}

    def apps(self, refresh=False):
        with self._apps_lock:  # la pagina e l'avvio possono chiederle insieme: PowerShell una volta sola
            return self._apps_locked(refresh)

    def _apps_locked(self, refresh):
        if self._apps_cache is None and not refresh:
            # Avvio istantaneo dalla cache su disco (evita 3-5 s di PowerShell all'avvio)
            try:
                if APPS_CACHE_FILE.exists():
                    cached = json.loads(APPS_CACHE_FILE.read_text(encoding="utf-8"))
                    folders = cached.get("folders")
                    if isinstance(folders, list) and folders:
                        self._apps_cache = folders
                        age = time.time() - float(cached.get("at", 0))
                        if age > 3600 and not self._apps_refreshing:
                            self._apps_refreshing = True
                            threading.Thread(target=self._refresh_apps_bg, daemon=True, name="apps-refresh").start()
                        return self._apps_cache
            except Exception:
                pass
        if self._apps_cache is None or refresh:
            try:
                raw = catalogo.installed_apps()
                if raw:
                    raw.append({"name": "Kestra app", "id": "kestra:web"})  # la web app di Kestra nel browser
                self._icons(raw)
                self._apps_cache = catalogo.group(raw, catalogo.load_overrides())
                try:
                    APPS_CACHE_FILE.write_text(
                        json.dumps({"at": time.time(), "folders": self._apps_cache}, ensure_ascii=False),
                        encoding="utf-8"
                    )
                except Exception:
                    pass
            except Exception as e:
                log(f"Elenco app non riuscito: {e}")
                if self._apps_cache is None:
                    self._apps_cache = []
        return self._apps_cache

    def _refresh_apps_bg(self):
        try:
            self.apps(refresh=True)
            if self._apps_cache:
                self._js("KOS.folders", self._apps_cache)
        except Exception:
            pass
        finally:
            self._apps_refreshing = False

    def launch(self, app_id, profile=""):
        try:
            if str(app_id).startswith("kestra:"):
                import webbrowser
                webbrowser.open(server_base(self._cfg) + "/")
            app = next(({**a, "folder": f["name"]} for f in (self._apps_cache or []) for a in f.get("apps", [])
                        if a.get("id") == app_id), None)
            if not str(app_id).startswith("kestra:"):
                # si apre e si CONTROLLA che la finestra arrivi (Claude: "dice apro Claude e non succede nulla");
                # se non arriva si apre il sito, o almeno lo si dice
                threading.Thread(target=catalogo.launch_checked, daemon=True, kwargs=dict(
                    app=app or {"id": app_id, "name": ""}, chrome_profile_name=str(self._cfg.get("chrome_profile") or ""),
                    profile_dir=str(profile or ""), log=log, say=lambda s: self._js("KOS.toast", s),
                    choose_profile=bool(self._cfg.get("os_chrome_scegli", True)))).start()
            if app:
                self._habits.add("app", app.get("name", ""), app.get("folder", ""))
            return True
        except Exception as e:
            log(f"Apertura non riuscita {app_id}: {e}")
            return False

    def chrome_profiles(self, app_id):
        """Account di Chrome da scegliere prima di aprirlo dal desktop (vuoto se non è Chrome o c'è un solo account)."""
        try:
            if not catalogo.is_chrome(app_id):
                return []
            ps = catalogo.chrome_profiles()
            return ps if len(ps) >= 2 else []
        except Exception:
            return []

    def move_app(self, key, folder):
        catalogo.save_override(key, folder)
        with self._apps_lock:
            if self._apps_cache:  # si rifanno le cartelle senza rileggere le app (niente PowerShell)
                flat = [a for f in self._apps_cache for a in f["apps"]]
                self._apps_cache = catalogo.group(flat, catalogo.load_overrides())
        return self.apps()

    def windows(self):
        return [{"id": int(h), "title": t[:80]} for h, t in fin.app_windows(self._mine())][:14]

    def bar_windows(self):
        """Finestre per la Barra Start con il loro gruppo (app, account di Chrome e icona dell'account): la barra le
        raggruppa per app invece di mettere un'icona per finestra (Alessio 21/12). Info in cache per finestra."""
        cache = getattr(self, "_win_info", None)
        if cache is None:
            cache = self._win_info = {}
        out, seen = [], set()
        for h, t in fin.app_windows(self._mine())[:40]:
            h = int(h)
            seen.add(h)
            if h not in cache:
                try:
                    cache[h] = fin.window_app_info(h)
                except Exception:
                    cache[h] = {}
            out.append({"id": h, "title": t[:80], **cache[h]})
        for h in [k for k in cache if k not in seen]:
            cache.pop(h, None)
        return out

    def focus_window(self, hwnd):
        fin.focus(int(hwnd))

    def state(self):
        try:
            mt = HUD_STATE.stat().st_mtime
            c_mt, c_at, c_st = self._hud_state_cache
            if mt != c_mt:
                d = json.loads(HUD_STATE.read_text(encoding="utf-8"))
                c_at = float(d.get("at", 0))
                c_st = str(d.get("s", "WAITING")).upper()
                self._hud_state_cache = (mt, c_at, c_st)
            if time.time() - c_at < 90:
                return c_st
        except Exception:
            pass
        return "WAITING"

    def stats(self):
        now = time.time()
        if now - self._stats_cache[0] < 3.0 and self._stats_cache[1]:
            return self._stats_cache[1]
        out = {}
        try:
            import psutil
            out["cpu"] = round(psutil.cpu_percent(interval=None))
            out["ram"] = round(psutil.virtual_memory().percent)
            b = psutil.sensors_battery()
            if b:
                out["bat"], out["plug"] = round(b.percent), bool(b.power_plugged)
        except Exception:
            pass
        self._stats_cache = (now, out)
        return out

    # ── widget del desktop (Viola Lab): scelti da te, riorganizzati da Kestra ──
    def widgets(self):
        layout = abitudini.normalize(self._cfg.get("os_widget"))
        return {"layout": layout, "auto": bool(self._cfg.get("os_widget_auto")), "catalog": abitudini.WIDGETS,
                "tema": self._cfg.get("os_tema", "viola"), "meteo": self._cfg.get("os_meteo", "Klagenfurt")}

    def widgets_save(self, layout):
        layout = abitudini.normalize(layout)
        self._cfg = {**self._cfg, **save_cfg({"os_widget": layout})}
        self._habits.data = abitudini.track_since(self._habits.data, layout, time.time())
        self._habits.save()
        return self.widgets()

    def widget_used(self, wid):
        self._habits.add("widget", str(wid))

    def proposal(self):
        """La proposta di Kestra per lo schermo, o None. Con "Sempre da sola" la applica subito e lo dice."""
        layout = abitudini.normalize(self._cfg.get("os_widget"))
        self._habits.data = abitudini.track_since(self._habits.data, layout, time.time())
        self._habits.save()
        prop = abitudini.suggest(self._habits.data, layout, time.time())
        if prop and self._cfg.get("os_widget_auto"):
            self.widgets_save(abitudini.apply(layout, prop))
            return {**prop, "applied": True}
        return prop

    def proposal_answer(self, prop, answer):
        prop = prop or {}
        if answer == "no":
            self._habits.refuse(str(prop.get("id", "")))
            return self.widgets()
        if answer == "sempre":
            self._cfg = {**self._cfg, **save_cfg({"os_widget_auto": True})}
        return self.widgets_save(abitudini.apply(self._cfg.get("os_widget"), prop))

    def system(self, cmd, arg=None):
        """Comandi di sistema dalla pagina (widget Musica, Sistema): stessi della Barra Start."""
        import kestra_sistema as sis
        arg = arg or {}
        if cmd == "media":
            return sis.media(str(arg.get("cmd", "")))
        if cmd == "audio":
            return sis.audio_state()
        if cmd == "app_volume":
            return sis.set_app(str(arg.get("key", "")), arg.get("vol"), arg.get("muted"))
        if cmd == "settings":
            return sis.open_settings(str(arg.get("page", "all")))
        return {"ok": False}

    # ── Barra Start nativa di Kestra (copre la barra di Windows) ──
    def bar_state(self):
        mine = self._mine()
        return {
            "windows": self.bar_windows(),
            "active": fin.active_window(mine),
            "state": self.state(),
            "stats": self.stats(),
            "fullscreen": bool(fin.has_maximized_window(mine)),
            "hide": bool(self._closing or self._cfg.get("os_taskbar", False)),
            "cfg": {k: self._cfg.get(k) for k in ("os_ascolto", "os_gesti", "os_tema")},
        }

    def bar_apps(self):
        return self._apps_cache if self._apps_cache is not None else []

    def bar_register(self, hwnds, height=None):
        self._bar_hwnds = {int(h) for h in (hwnds or []) if h}
        if height and int(height) >= 32:
            self._bar_height = int(height)
            if not self._cfg.get("os_taskbar", False):
                # La Barra Start va in auto-hide con le app a tutto schermo: le finestre massimizzate usano tutto lo schermo
                fin.reserve_bottom_bar(0)
                self._layout()

    def bar_action(self, body: dict):
        act = str((body or {}).get("action") or "")
        if act == "launch":
            return {"ok": self.launch(body.get("id"), body.get("profile") or "")}
        if act == "desktop":
            self.show_desktop()
            return {"ok": True}
        if act == "settings":
            self.show_desktop()
            self._js("KOS.openSettings", None)
            return {"ok": True}
        if act == "toggle_window":
            fin.toggle_window(int(body.get("id") or 0))
            return {"ok": True}
        if act == "focus_window":  # scelta dall'elenco di un gruppo della barra: si porta davanti (anche se ridotta)
            fin.focus(int(body.get("id") or 0))
            return {"ok": True}
        if act == "drop_focus":  # file trascinato sopra l'icona: la finestra si apre per lasciarlo lì dentro
            fin.raise_for_drop(int(body.get("id") or 0))
            return {"ok": True}
        if act == "close_window":
            fin.close(int(body.get("id") or 0))
            return {"ok": True}
        if act == "personalizza":
            self.show_desktop()
            self._js("KOS.editWidgets", True)
            return {"ok": True}
        if act == "panel":  # finestrella della barra aperta: serve a Kestra per capire cosa usi
            self._habits.add("panel", str(body.get("which") or ""))
            return {"ok": True}
        if act == "set_cfg":  # interruttori rapidi della barra (ascolto, gesti)
            patch = {k: bool(v) for k, v in (body.get("patch") or {}).items() if k in ("os_ascolto", "os_gesti", "os_volto")}
            info = self.set_cfg(patch)
            self._js("KOS.cfg", info)
            return {"ok": True, "cfg": info.get("cfg")}
        if act == "lock":
            fin.lock_pc()
            return {"ok": True}
        if act == "restart":
            import subprocess
            self.restore()
            if os.name == "nt":
                subprocess.Popen(["shutdown", "/r", "/t", "1"], creationflags=0x08000000)
            return {"ok": True}
        if act == "shutdown":
            import subprocess
            self.restore()
            if os.name == "nt":
                subprocess.Popen(["shutdown", "/s", "/t", "1"], creationflags=0x08000000)
            return {"ok": True}
        if act == "quit":
            threading.Thread(target=self.quit_os, daemon=True).start()
            return {"ok": True}
        return {"ok": False}

    def _start_bar(self):
        if os.name != "nt" or self._closing:
            return
        if self._bar_proc and self._bar_proc.poll() is None:
            return
        import subprocess
        pyw = Path(sys.executable).with_name("pythonw.exe")
        exe = str(pyw) if pyw.exists() else sys.executable
        try:
            self._bar_proc = subprocess.Popen(
                [exe, str(DIR / "kestra_barra.py")], cwd=str(DIR),
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)
            )
            log("Barra Start di Kestra avviata.")
        except Exception as e:
            log(f"Barra Start non avviata: {e}")

    def _stop_bar(self):
        self._bar_hwnds = set()
        p, self._bar_proc = self._bar_proc, None
        if p and p.poll() is None:
            try:
                p.terminate()
            except Exception:
                pass

    def _sync_taskbar_mode(self):
        show_win_bar = bool(self._cfg.get("os_taskbar", False))
        if show_win_bar:
            self._stop_bar()
            fin.taskbar(True)
            fin.restore_work_area()
        else:
            fin.taskbar(False)
            fin.reserve_bottom_bar(self._bar_height)
            self._start_bar()
        self._layout()

    def ask(self, text):
        """Domanda scritta dalla barra del desktop: va a Kestra come dal PC (risposta anche nell'HUD)."""
        cfg = self._cfg
        base, token = server_base(cfg), str(cfg.get("server_token", "")).strip()
        if not base or not token:
            return {"reply": "Kestra Desktop non è collegato al server: apri Kestra Desktop e metti indirizzo e token."}
        body = json.dumps({"text": str(text)[:2000], "session": "main", "source": "text", "deviceKind": "pc",
                           "clientId": "desktop-os", "deviceId": pc_id()}).encode()
        req = urllib.request.Request(base + "/api/chat", data=body, method="POST", headers={
            "Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": BROWSER_UA})
        try:
            with urllib.request.urlopen(req, timeout=60, context=ssl_ctx()) as r:
                d = json.loads(r.read().decode("utf-8"))
            return {"reply": d.get("reply") or d.get("text") or "", "visual": d.get("visual")}
        except Exception as e:
            return {"reply": f"Non riesco a raggiungere Kestra: {e}"}

    # ── parole che Kestra sbaglia (Impostazioni › Parole) ──
    def _vocab(self):
        if getattr(self, "_voc", None) is None:
            import kestra_vocabolario
            self._voc = kestra_vocabolario.Vocab(push=lambda pairs: self._server("POST", "/api/vocab/learn", {"pairs": pairs}))
        return self._voc

    def _server(self, method, path, body=None):
        cfg = self._cfg
        base, token = server_base(cfg), str(cfg.get("server_token", "")).strip()
        if not base or not token:
            return None
        req = urllib.request.Request(base + path, data=json.dumps(body).encode() if body is not None else None, method=method,
                                     headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": BROWSER_UA})
        try:
            with urllib.request.urlopen(req, timeout=8, context=ssl_ctx()) as r:
                return json.loads(r.read().decode("utf-8") or "{}")
        except Exception as e:
            log(f"Server non raggiunto ({path}): {e}")
            return None

    def vocab_list(self):
        return self._vocab().items()

    def vocab_add(self, wrong, right):
        added = self._vocab().add([(str(wrong or ""), str(right or ""))])
        return {"ok": bool(added), "items": self._vocab().items()}

    def debug_webcam(self):
        """Ultimo fotogramma della webcam per la registrazione del debug (JPEG). None = debug spento (non si dà),
        b"" = webcam in avvio o assente. Se la visione è spenta la accende finché il debug la chiede."""
        if not self.debug_status().get("active"):
            return None
        self._debug_cam_at = time.time()
        v = self._vision
        if not v or not v.is_alive():
            # su un PC senza webcam (Ghideon) non riprovo ogni secondo: una volta al minuto basta
            gap = 60.0 if (v and v.status == "nessuna webcam") else 10.0
            if time.time() - getattr(self, "_debug_cam_try", 0.0) < gap:
                return b""
            self._debug_cam_try = time.time()
            try:
                import kestra_visione
                if kestra_visione.missing_dependencies():
                    return b""
            except Exception:
                return b""
            self._start_vision()
            if self._vision and not (bool(self._cfg.get("os_gesti", True)) or bool(self._cfg.get("os_volto", True))):
                self._vision.want_hands = self._vision.want_face = False
                self._vision_for_debug = True
                threading.Thread(target=self._debug_cam_watch, daemon=True).start()
            return b""
        f = v.last_frame
        if f is None:
            return b""
        try:
            import base64
            return base64.b64decode(v.jpeg(f, 480, 60) or "")
        except Exception:
            return b""

    def _debug_cam_watch(self):
        """Webcam accesa solo per il debug (mani e volto spenti): la spengo 15 s dopo l'ultima foto chiesta."""
        while getattr(self, "_vision_for_debug", False):
            time.sleep(3)
            v = self._vision
            if not v or getattr(self, "_calib_on", False) or v.want_hands or v.want_face:
                break
            if time.time() - getattr(self, "_debug_cam_at", 0.0) > 15:
                v.stop()
                self._vision = None
                break
        self._vision_for_debug = False

    def vocab_del(self, wrong):
        self._vocab().remove(str(wrong or ""))
        threading.Thread(target=self._server, args=("POST", "/api/vocab/forget", {"wrong": str(wrong or "")}), daemon=True).start()
        return self._vocab().items()

    def set_cfg(self, patch):
        self._cfg = {**self._cfg, **save_cfg(patch or {})}
        self._sync_taskbar_mode()
        want_hands = bool(self._cfg.get("os_gesti", True))
        want_face = bool(self._cfg.get("os_volto", True))
        want = want_hands or want_face
        if want and not (self._vision and self._vision.is_alive()):
            self._start_vision()
        elif want and self._vision:
            self._vision.want_hands = want_hands
            self._vision.want_face = want_face
        elif not want and self._vision:
            self._vision.stop()
            self._vision = None
        return self.info()

    # ── aggancio del puntatore ──
    def set_targets(self, rects):
        """La pagina manda dove sono icone, cartelle e pulsanti (anche dentro l'app di Kestra), in frazioni dello schermo."""
        self._magnet.set_targets(rects)

    def _snap(self, px: int, py: int, sw: int, sh: int) -> tuple:
        x, y, h = fin.snap_window(px, py, self._mine())
        if h:  # sopra una finestra di Windows
            self._magnet.cur = None
            return x, y
        mx, my = self._magnet((px / sw, py / sh))  # sopra il desktop di Kestra
        return int(mx * sw), int(my * sh)

    # ── comandi a voce del desktop ──
    def command(self, text, woke=True):
        """woke=False: frase detta senza "Kestra". Si fanno subito i comandi chiari del desktop (apri, cartelle,
        finestre, calibra visione); "mi vedi?" e simili solo col nome, perché sono frasi da conversazione."""
        apps = [a for f in (self._apps_cache or []) for a in f["apps"]]
        folders = [f["name"] for f in (self._apps_cache or [])]
        wins = self.windows()
        c = comandi.parse(text, apps, folders, wins)
        if not c:
            m = re.match(r"^(?:apri|avvia|lancia)\s+(.{2,30})$", comandi.norm(comandi.clauses(text)[0] if comandi.clauses(text) else text))
            if m and not comandi.KESTRA_OWN_RE.search(m.group(1)):
                # non è un'app: forse è un file con proprio quel nome ("apri tesi")
                f = kestra_file.strict_open(m.group(1), log)
                if f:
                    log(f"Comando a voce: {text!r} -> file")
                    return {"handled": True, **f}
                # non so cos'è: si può insegnare a voce o dalle impostazioni
                self._js("KOS.toast", f"Non trovo «{m.group(1)}». Dimmi «quando dico {m.group(1)} intendo …» "
                                      "oppure aggiungilo in Impostazioni › Parole.")
            return None
        if not woke and c.get("do") == "see":
            return None
        if c["do"] == "close_bare" and not getattr(self, "_calib_on", False):
            return None  # "chiudi" da solo chiude solo la calibrazione aperta, mai una finestra a caso
        log(f"Comando a voce: {text!r} -> {c.get('do')}")
        do, mine = c["do"], self._mine()
        if do == "launch":
            ok = self.launch(c["app"].get("id"))
            return {"handled": True, "reply": f"Apro {c['app']['name']}." if ok else f"Non riesco ad aprire {c['app']['name']}."}
        if do in ("file_open", "file_find"):
            return {"handled": True, **kestra_file.do(c, log)}
        if do == "folder":
            self._js("KOS.openFolderByName", c["name"])
            return {"handled": True, "reply": f"Ecco la cartella {c['name']}."}
        if do in ("calib_close", "close_bare"):
            self._js("KOS.closeLayers", None)
            self.calib_close()
            return {"handled": True, "reply": "Calibrazione chiusa."}
        if do == "close_folder":
            self._js("KOS.closeLayers", None)
            return {"handled": True, "reply": "Chiusa."}
        if do == "focus":
            fin.focus(int(c["win"]["id"]))
            return {"handled": True, "reply": "Eccola."}
        if do == "close":
            h = int(c["win"]["id"]) if c.get("win") else fin.foreground(mine)
            if not h:
                return {"handled": True, "reply": "Non vedo finestre da chiudere."}
            fin.close(h)
            return {"handled": True, "reply": "Chiusa."}
        if do in ("minimize", "maximize"):
            h = fin.foreground(mine)
            if not h:
                return {"handled": True, "reply": "Non vedo finestre aperte."}
            (fin.minimize if do == "minimize" else fin.toggle_max)(h)
            return {"handled": True, "reply": "Fatto."}
        if do == "desktop":
            self.show_desktop()
            return {"handled": True, "reply": "Ecco il desktop."}
        if do == "cycle":
            fin.cycle(c["dir"], mine)
            return {"handled": True, "reply": "Ecco."}
        if do == "calib":
            r = self.calib_open()
            return {"handled": True, "reply": "Ecco la calibrazione: muovi la mano davanti alla webcam." if r.get("ok")
                    else f"Non posso calibrare: {r.get('why')}."}
        if do == "see":
            return {"handled": True, "reply": self.see()}
        if do == "click":
            pos = fin.cursor_pos() or getattr(self, "_last_cursor", None)
            if not pos:
                return {"handled": True, "reply": "Non vedo dove sta il cursore."}
            fin.click(*pos, double=bool(c.get("double")))
            return {"handled": True, "reply": ""}  # niente voce: si vede subito
        return None

    # ── file: la barra Cerca trova anche i file (indice di Windows, come Esplora file) ──
    def files(self, q):
        q = str(q or "").strip()
        if len(q) < 2:
            return []
        try:
            return kestra_file.search_items(q, limit=6)
        except Exception as e:
            log(f"Ricerca file non riuscita: {e}")
            return []

    def open_file(self, path, reveal=False):
        p = Path(str(path or ""))
        if not p.is_file():
            return False
        try:
            (kestra_file.reveal if reveal else kestra_file.open_file)(str(p))
            return True
        except Exception as e:
            log(f"File non aperto: {e}")
            return False

    def explorer_search(self, q):
        try:
            kestra_file.open_explorer_search(str(q or "").strip())
            return True
        except Exception as e:
            log(f"Ricerca in Esplora file non riuscita: {e}")
            return False

    def see(self):
        """'Mi vedi?': sì o no, se è il Capo, e com'è adesso (la foto va al modello solo perché lo chiede lui)."""
        v = self._vision
        if v and v.is_alive() and v.status == "occhio non raggiungibile":
            return "No, Capo: l'occhio XIAO non mi risponde. È acceso e sulla stessa rete Wi-Fi del PC?"
        if not v or not v.is_alive() or v.status != "accesa":
            return "No, Capo: su questo PC non ho una webcam accesa, quindi non ti vedo."
        img = v.snapshot()
        if not img:
            return "La webcam è accesa ma non mi arriva ancora l'immagine, riprova tra un attimo."
        f = self._face
        if not f.get("faces"):
            return "La webcam è accesa ma adesso davanti non vedo nessuno."
        who = ("Ti riconosco, sei tu, Capo." if f.get("owner")
               else "Vedo una persona, ma non la riconosco come te." if f.get("enrolled")
               else "Ti vedo. Se registri il volto nelle impostazioni ti riconosco anche.")
        ask = ("[Kestra OS, webcam del PC] Il Capo chiede se lo vedi. Questa è la foto di adesso dalla webcam. "
               "Descrivi in una o due frasi come appare (capelli, vestiti, espressione, cosa ha intorno), parlandogli "
               "in seconda persona, con naturalezza. Niente giudizi sul fisico.")
        out = self._chat(ask, image=img)
        return f"{who} {out}".strip() if out else who

    def _chat(self, text, image=None):
        cfg = self._cfg
        base, token = server_base(cfg), str(cfg.get("server_token", "")).strip()
        if not base or not token:
            return ""
        body = {"text": text, "session": "main", "source": "text", "deviceKind": "pc", "clientId": "desktop-os", "deviceId": pc_id()}
        if image:
            body["image"] = "data:image/jpeg;base64," + image
        req = urllib.request.Request(base + "/api/chat", data=json.dumps(body).encode(), method="POST", headers={
            "Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": BROWSER_UA})
        try:
            with urllib.request.urlopen(req, timeout=50, context=ssl_ctx()) as r:
                d = json.loads(r.read().decode("utf-8"))
            return d.get("reply") or d.get("text") or ""
        except Exception as e:
            log(f"Domanda a Kestra non riuscita: {e}")
            return ""

    # ── calibra visione ──
    def calib_open(self):
        if not self._vision or not self._vision.is_alive():
            self._start_vision()
        v = self._vision
        for _ in range(30):  # la webcam ci mette un attimo ad accendersi
            if not v or v.status != "spenta":
                break
            time.sleep(0.1)
        if not v or v.status != "accesa":
            return {"ok": False, "why": "su questo PC non c'è una webcam" if v and v.status == "nessuna webcam"
                    else (v.status if v else "mancano i pacchetti della visione")}
        # In calibrazione le mani servono sempre, anche se i gesti sono spenti nelle impostazioni.
        v.want_hands = True
        self._calib_stats = {"t": time.time(), "frames": 0, "seen": 0}
        v.preview = self._on_preview
        self._calib_on = True
        self._js("KOS.calibOpen", {"calib": self._cfg.get("os_calib") or {}})
        return {"ok": True}

    def calib_close(self):
        self._calib_on = False
        if self._vision:
            self._vision.preview = None
            self._vision.want_hands = bool(self._cfg.get("os_gesti", True))

    def calib_save(self, calib):
        calib = calib if isinstance(calib, dict) else {}
        self._cfg = {**self._cfg, **save_cfg({"os_calib": calib})}
        self._gestures.configure(settings_from(calib))
        return True

    def _on_preview(self, jpeg, hands):
        import kestra_gesti as kg
        data = [{"lm": [[round(p[0], 4), round(p[1], 4)] for p in h["lm"]], "side": h.get("side"),
                 "pinch": round(kg.pinch_ratio(h["lm"]), 3)} for h in hands if len(h.get("lm") or []) >= 21]
        v = self._vision
        status = getattr(v, "hands_status", "ok") if v else "ok"
        light = getattr(v, "light", None) if v else None
        self._calib_note(bool(data), status, light)
        self._js("KOS.calib", {"img": jpeg, "hands": data, "status": status, "light": light})

    def _calib_note(self, seen: bool, status: str, light) -> None:
        """Durante la calibrazione, ogni 5 s una riga in kestra_os.log (finisce anche nel debug): quante volte ha visto
        la mano, la luce e lo stato di MediaPipe. Così si capisce se non la vede per la luce o perché non è partito."""
        st = getattr(self, "_calib_stats", None) or {"t": time.time(), "frames": 0, "seen": 0}
        st["frames"] += 1
        st["seen"] += int(seen)
        self._calib_stats = st
        if time.time() - st["t"] < 5.0:
            return
        log(f"Calibrazione: mano vista in {st['seen']}/{st['frames']} fotogrammi, luce {light}, mani: {status}.")
        self._calib_stats = {"t": time.time(), "frames": 0, "seen": 0}

    def enroll_face(self):
        if not self._vision or not self._vision.is_alive():
            self._start_vision()
        if not self._vision:
            return False
        self._vision.enroll(5)
        return True

    def show_desktop(self):
        fin.show_desktop_mode(self._mine())

    def quit_os(self):
        self._closing = True
        self.restore()
        try:
            self._win.destroy()
        except Exception:
            pass
        os._exit(0)

    # ── interno ──
    def _mine(self):
        mine = {self._hwnd} if self._hwnd else set()
        if self._holo and self._holo.hwnd:
            mine.add(self._holo.hwnd)
        mine.update(self._bar_hwnds)
        return mine

    def _over_mine(self, x, y) -> bool:
        """Il punto è sopra la finestra di Kestra OS (non sopra un'altra app)."""
        if not self._hwnd:
            return False
        try:
            import ctypes
            from ctypes import wintypes
            u = ctypes.windll.user32
            u.WindowFromPoint.argtypes = [wintypes.POINT]
            u.WindowFromPoint.restype = wintypes.HWND
            h = u.WindowFromPoint(wintypes.POINT(int(x), int(y)))
            return bool(h) and int(u.GetAncestor(h, 2) or 0) == int(self._hwnd)
        except Exception:
            return False

    # ── ologramma e fisica delle finestre ──
    def _hologram(self):
        if self._holo is None and self._cfg.get("os_ologramma", True):
            try:
                from kestra_ologramma import Hologram
                self._holo = Hologram()
            except Exception as e:
                log(f"Ologramma non disponibile: {e}")
                self._holo = False
        return self._holo or None

    def _holo_frame(self, rect, mode):
        h = self._hologram()
        if h:
            h.frame(rect, mode)

    def _release(self, g, e, sw, sh):
        """Finestra lasciata: si posa, scivola, vola fuori (si riduce) o si aggancia a metà/tutto schermo."""
        import kestra_fisica as fis
        hwnd = g.get("hwnd")
        if not hwnd:
            self._holo_frame(None, None)
            return
        hand = getattr(self, "_last_cursor", None) or (sw / 2, sh / 2)
        act = fis.release_action(e.get("vx", 0.0), e.get("vy", 0.0), (hand[0] / sw, hand[1] / sh)) \
            if self._cfg.get("os_lancio", True) else "drop"
        if act == "drop":
            self._holo_frame(None, None)
            return
        if act == "max":
            fin.toggle_max(hwnd) if not fin.is_max(hwnd) else None
            self._holo_frame(None, None)
            return
        if act in ("snap_left", "snap_right"):
            fin.move(hwnd, *fis.snap_rect(act, (sw, sh)))
            self._holo_frame(None, None)
            return
        rect0 = fin.rect(hwnd)
        f = fis.Fling(rect0, e["vx"], e["vy"], (sw, sh), out=(act == "out"))
        self._fling = f

        def run():
            last = time.time()
            while self._fling is f:
                time.sleep(1 / 60)
                now = time.time()
                x, y, done = f.step(now - last)
                last = now
                fin.move(hwnd, x, y, f.w, f.h)
                self._holo_frame((x, y, f.w, f.h), "fling")
                if done:
                    break
            if f.out and self._fling is f:
                # buttata via (Alessio 25/11: "quando la prendo e la trascino via velocemente in un lato la voglio
                # chiudere"): si chiude come con la X (l'app può chiedere di salvare) e torna dov'era se resta aperta
                fin.move(hwnd, *rect0)
                if self._cfg.get("os_lancio_fuori", "chiudi") == "riduci":
                    fin.minimize(hwnd)
                else:
                    fin.close(hwnd)
            if self._fling is f:
                self._fling = None
            self._holo_frame(None, None)
        threading.Thread(target=run, daemon=True).start()

    def _flick_close(self, px, py):
        """Scatto veloce di lato a mano aperta = pulizia (debug PC 26/11 sera): chiude la cartella o la finestra che
        c'era sotto la mano quando è partita. Con "os_scatto": "riduci" la riduce soltanto."""
        if self._grab or self._zoom:
            return
        if self._over_mine(px, py):
            self._js("KOS.closeLayers", None)  # cartella, pannello o finestrella di Kestra OS
            log("Scatto della mano: chiusa la cartella di Kestra OS.")
            return
        h = fin.window_at(px, py, self._mine())
        if not h:
            return
        name = fin.title(h)[:60]
        self._holo_frame(fin.rect(h), "fling")
        if self._cfg.get("os_scatto", "chiudi") == "riduci":
            fin.minimize(h)
        else:
            fin.close(h)
        log(f"Scatto della mano: chiusa \"{name}\".")
        threading.Timer(0.35, lambda: self._holo_frame(None, None)).start()

    def _crumple(self, z):
        """Due mani strette sulla finestra: si accartoccia (contorno che si chiude) e si riduce, o si chiude."""
        import kestra_fisica as fis
        hwnd = z.get("hwnd")
        if not hwnd:
            return
        h = self._hologram()
        if h:
            h.crumple(fis.crumple_frames(fin.rect(hwnd)))
        if self._cfg.get("os_accartoccia") == "chiudi":
            fin.close(hwnd)
        else:
            fin.minimize_to(hwnd, z["rect"])
        self._js("KOS.toast", "Accartocciata")

    def _icons(self, raw):
        """Icone vere dei programmi classici (dai collegamenti del menu Start), una volta sola, in os_icone/."""
        if os.name != "nt":
            return
        import hashlib
        ICON_DIR.mkdir(exist_ok=True)
        links = {a["name"].lower(): a["path"] for a in catalogo._start_menu_links()}
        todo = []
        for a in raw:
            p = links.get(a["name"].lower()) or (a.get("path") or "")
            if not p:
                continue
            h = hashlib.md5(p.encode("utf-8", "ignore")).hexdigest()[:16] + ".png"
            a["icon"] = "/icons/" + h
            if not (ICON_DIR / h).exists():
                todo.append((p, str(ICON_DIR / h)))
        if not todo:
            return
        lst = DIR / "os_icone" / "_lista.txt"
        lst.write_text("\n".join(f"{p}|{o}" for p, o in todo), encoding="utf-8")
        ps = ("Add-Type -AssemblyName System.Drawing; Get-Content -Encoding UTF8 '" + str(lst) + "' | ForEach-Object { "
              "$p,$o = $_ -split '\\|',2; try { $i=[System.Drawing.Icon]::ExtractAssociatedIcon($p); "
              "$i.ToBitmap().Save($o,[System.Drawing.Imaging.ImageFormat]::Png) } catch {} }")
        import subprocess
        try:
            subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], timeout=90,
                           capture_output=True, creationflags=0x08000000)
        except Exception as e:
            log(f"Icone non estratte: {e}")
        for a in raw:
            if a.get("icon") and not (ICON_DIR / a["icon"][7:]).exists():
                a.pop("icon")

    def _layout(self):
        """Tutto lo schermo sopra la Barra Start di Kestra (o sopra la barra di Windows se riattivata)."""
        if not self._hwnd or os.name != "nt":
            return
        import ctypes
        sw, sh = fin.screen()
        if self._cfg.get("os_taskbar", False):
            x, y, r, b = fin.get_work_area()
            w, h = r - x, b - y
        else:
            x, y, w, h = 0, 0, sw, sh
        ctypes.windll.user32.SetWindowPos(self._hwnd, 0, x, y, w, h, 0x4 | 0x10)

    def _keeper(self):
        last_win, last_state, last_theme = 0.0, None, 0.0
        last_wins_sig, last_visible, last_active = None, True, None
        while not self._closing:
            try:
                now = time.time()
                fin.keep_bottom(self._hwnd)
                if not self._cfg.get("os_taskbar", False):
                    fin.ensure_taskbar_hidden()
                    # Riavvia la Barra Start se fosse uscita inaspettatamente
                    if self._bar_proc and self._bar_proc.poll() is not None:
                        self._start_bar()
                # Contorno e barra titolo stile Kestra solo quando cambia la finestra attiva o ogni 2,5 s (meno chiamate Win32/DWM)
                mine = self._mine()
                act = fin.active_window(mine)
                if act != last_active or now - last_theme > 2.5:
                    last_active = act
                    last_theme = now
                    fin.theme_all_windows(mine, act)
                # stato della voce (ascolta, pensa, parla) solo quando cambia
                st = self.state()
                if st != last_state:
                    last_state = st
                    self._js("KOS.state", st)
                if now - last_win > 2.0:  # finestre aperte: invia alla pagina SOLO se cambiano
                    last_win = now
                    wins = self.windows()
                    sig = tuple((w["id"], w["title"]) for w in wins)
                    if sig != last_wins_sig:
                        last_wins_sig = sig
                        self._js("KOS.windows", wins)
                    # Pausa 0% GPU/CPU della sfera 3D e dello sguardo webcam quando una finestra massimizzata copre il desktop
                    visible = not fin.has_maximized_window(mine)
                    if visible != last_visible:
                        last_visible = visible
                        self._js("KOS.visible", visible)
                        if self._vision and hasattr(self._vision, "set_desktop_visible"):
                            self._vision.set_desktop_visible(visible)
                self._face_rules()
            except Exception:
                pass
            time.sleep(0.65)

    def _js(self, fn: str, data) -> None:
        if self._win is None:
            return
        try:
            self._win.evaluate_js(f"window.{fn.split('.')[0]}&&{fn}({json.dumps(data)})")
        except Exception:
            pass

    def _start_vision(self):
        try:
            import kestra_visione
        except Exception as e:
            log(f"Visione non disponibile: {e}")
            return
        miss = kestra_visione.missing_dependencies()
        if miss:
            log(f"Webcam spenta: mancano {miss} (avvia Installa_Kestra_OS.bat).")
            self._js("KOS.toast", f"Per mani e volto manca {', '.join(miss)}: avvia Installa_Kestra_OS.bat")
            return
        self._vision = kestra_visione.Vision(
            self._on_hands, self._on_face, log=log, camera=kestra_occhio.source_from(self._cfg),
            want_hands=bool(self._cfg.get("os_gesti", True)), want_face=bool(self._cfg.get("os_volto", True)),
            occhio=str(self._cfg.get("os_occhio") or kestra_occhio.OCCHIO_URL),
        )
        self._vision.on_gaze = self._on_gaze
        self._vision.start()

    def _on_gaze(self, g):
        """Dove sei davanti alla webcam: lo passo all'app, così gli occhi di Kestra ti seguono. Mando solo i
        cambi veri (o un segno di vita ogni 2 s), per non tenere occupata la pagina."""
        last, at = getattr(self, "_gaze_last", None), getattr(self, "_gaze_at", 0.0)
        now = time.time()
        moved = (g is None) != (last is None) or (g and last and (abs(g["x"] - last["x"]) > 0.015 or abs(g["y"] - last["y"]) > 0.015))
        if moved or now - at > 2:
            self._gaze_last, self._gaze_at = g, now
            self._js("KOS.gaze", g)

    # ── ascolto: Kestra sente tutto dal PC ──
    def _ensure_listening(self):
        """Accende l'ascolto del microfono di Kestra Desktop e il suo demone (chi ascolta davvero è kestra_ascolto).

        Così da Kestra OS si parla con la stessa Kestra di sempre: "Kestra…" al microfono del PC, stesse funzioni,
        stessi ricordi. Se mancano i pacchetti dell'ascolto lo dice nella pagina."""
        if not self._cfg.get("os_ascolto", True):
            return
        try:
            import kestra_ascolto
            miss = kestra_ascolto.missing_dependencies()
        except Exception as e:
            miss = str(e)
        if miss:
            log(f"Ascolto non acceso: mancano {miss}.")
            time.sleep(4)
            self._js("KOS.toast", f"Per l'ascolto manca {miss}: riavvia Installa_Kestra_OS.bat")
            return
        try:
            data = json.loads(LOCAL_CFG.read_text(encoding="utf-8")) if LOCAL_CFG.exists() else {}
            if not data.get("listen"):
                data["listen"] = True  # letto dal demone di Kestra Desktop a ogni giro
                LOCAL_CFG.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
                log("Ascolto dal microfono acceso (config listen).")
        except Exception as e:
            log(f"Config ascolto non salvata: {e}")
        try:
            with socket.create_connection(("127.0.0.1", 47621), timeout=0.4):
                return  # demone di Kestra Desktop già acceso
        except OSError:
            pass
        import subprocess
        pyw = Path(sys.executable).with_name("pythonw.exe")
        exe = str(pyw) if pyw.exists() else sys.executable
        try:
            subprocess.Popen([exe, str(DIR / "jarvis_desktop.py"), "--bg"], cwd=str(DIR),
                             creationflags=getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0))
            log("Demone di Kestra Desktop avviato (ascolto, HUD, comandi).")
        except Exception as e:
            log(f"Demone non avviato: {e}")

    # ── volto ──
    def _on_face(self, info):
        was = self._face.get("owner")
        self._face = info
        if info.get("owner"):
            if not was and time.time() - self._owner_seen > 600:
                self._js("KOS.toast", "Ciao Capo, ti vedo.")
            self._owner_seen = time.time()
        if info.get("enrolled_now"):
            self._js("KOS.toast", "Volto registrato: ora ti riconosco.")
        self._js("KOS.face", info)

    def _face_rules(self):
        f = self._face
        if not self._cfg.get("os_blocca_assente") or not f.get("enrolled"):
            return
        away = time.time() - self._owner_seen
        if f.get("faces") and not f.get("owner") and away > 60:
            log("Volto sconosciuto e Capo assente da più di un minuto: blocco il PC.")
            self._owner_seen = time.time()  # non blocca di nuovo subito dopo lo sblocco
            fin.lock_pc()

    def _gestures_allowed(self) -> bool:
        if not self._cfg.get("os_gesti", True):
            return False
        if (DIR / "kestra_dorme.flag").exists() and not self._cfg.get("os_sonno_mani", True):
            return False  # Kestra dorme e le mani nel sonno sono spente nelle impostazioni (kestra_ascolto.set_sleep)
        if self._cfg.get("os_solo_capo", True) and self._face.get("enrolled"):
            if time.time() - self._owner_seen >= 15:
                return False
        # mani solo guardando lo schermo (debug PC 26/11 sera); "os_mani_sguardo": false lo spegne
        v = getattr(self, "_vision", None)
        if self._cfg.get("os_mani_sguardo", True) and v is not None and hasattr(v, "looking") and not v.looking():
            if not getattr(self, "_look_logged", False):
                self._look_logged = True
                log("Mani in pausa: non stai guardando lo schermo.")
            return False
        self._look_logged = False
        return True

    # ── mani ──
    def _on_hands(self, hands):
        if not self._gestures_allowed():
            hands = []
        events = self._gestures.feed(hands)
        sw, sh = fin.screen()
        if not any(e["type"] == "cursor" for e in events) and not self._grab and not self._fling:
            if self._hover[0]:
                self._hover = (0, 0.0)
                self._holo_frame(None, None)
        for e in events:
            t = e["type"]
            px, py = int(e.get("x", 0) * sw), int(e.get("y", 0) * sh)
            if t == "cursor":
                if e.get("held") and getattr(self, "_last_cursor", None):
                    continue  # mentre premi il puntatore resta dov'era (anche agganciato a un'icona)
                if not self._grab:
                    px, py = self._snap(px, py, sw, sh)  # aggancio a icone, pulsanti e barre del titolo
                self._last_cursor = (px, py)
                # la freccia del mouse va dove è la mano; mentre premi resta ferma
                fin.set_cursor(px, py)
                if time.time() - self._last_push > 0.04:
                    self._last_push = time.time()
                    self._js("KOS.hand", {"x": px / sw, "y": py / sh, "pinch": e["pinch"], "shape": e["shape"],
                                          "grab": bool(self._grab or self._zoom), "snap": bool(self._magnet.cur)})
                # puntare = solo il contorno olografico sulla finestra, mai un clic
                if not self._grab and not self._zoom and time.time() - self._hover[1] > 0.1:
                    h = fin.window_at(px, py, self._mine())
                    self._hover = (h, time.time())
                    self._holo_frame(fin.rect(h) if h else None, "hover")
            elif t == "press":
                hl = self._hologram()
                if hl:
                    rx, ry = getattr(self, "_last_cursor", None) or (px, py)
                    hl.ring(rx, ry, e.get("progress", 0.0), e.get("stage", 0))
            elif t in ("press_end", "press_cancel"):
                hl = self._hologram()
                if hl:
                    hl.ring_off()
            elif t == "click":
                # premi e tieni = clic (1,2 s = doppio clic, apre), dove era il puntatore quando hai piegato il dito
                fin.click(*(getattr(self, "_last_cursor", None) or (px, py)), double=bool(e.get("double")))
            elif t == "scroll":
                fin.scroll(e["notches"])
            elif t == "grab_start":
                # pugno da mano aperta = prendi la finestra sotto il puntatore (non clicca, non apre niente)
                self._fling = None
                gx, gy = getattr(self, "_last_cursor", None) or (px, py)
                h = fin.window_at(gx, gy, self._mine())
                if not h and self._over_mine(gx, gy):
                    # dentro Kestra OS (le schede dell'app, le icone): si trascinano davvero, come col mouse
                    # (debug 25/11 sera: "non posso muovere i singoli componenti")
                    fin.mouse_down()
                    self._grab = {"hwnd": 0, "drag": True, "rect": None, "p0": (gx, gy)}
                    continue
                if h and fin.is_max(h):  # a tutto schermo: torna normale sotto la mano, come trascinando il titolo
                    fin.toggle_max(h)
                    time.sleep(0.05)
                    x, y, w, hh = fin.rect(h)
                    fin.move(h, gx - w / 2, gy - 20, w, hh)
                self._grab = {"hwnd": h, "rect": fin.rect(h) if h else None, "p0": (px, py)}
                if h:
                    self._holo_frame(self._grab["rect"], "grab")
            elif t == "grab_move" and self._grab and self._grab.get("drag"):
                pass  # il tasto del mouse è giù e il cursore segue la mano: Kestra OS vede un trascinamento vero
            elif t == "grab_move" and self._grab:
                g = self._grab
                if g["hwnd"]:
                    x, y, w, h = g["rect"]
                    nx, ny = x + px - g["p0"][0], y + py - g["p0"][1]
                    fin.move(g["hwnd"], nx, ny, w, h)
                    self._holo_frame((nx, ny, w, h), "grab")
            elif t == "grab_end":
                g, self._grab = self._grab, None
                if g and g.get("drag"):
                    fin.mouse_up()
                elif g:
                    self._release(g, e, sw, sh)
            elif t == "zoom_start":
                self._grab = None
                h = fin.window_at(px, py, self._mine())
                self._zoom = {"hwnd": h, "rect": fin.rect(h), "scale": 1.0,
                              "video": __import__("kestra_fisica").is_video(fin.title(h))} if h else {"hwnd": 0}
            elif t == "zoom" and self._zoom:
                s = max(0.3, min(3.5, e["scale"]))
                self._zoom["scale"] = s
                if self._zoom["hwnd"]:
                    x, y, w, h = self._zoom["rect"]
                    cx, cy = x + w / 2, y + h / 2
                    # un video tiene sempre le proporzioni; le altre finestre pure (come prima)
                    k = min(s, sw / w, sh / h) if self._zoom.get("video") else s
                    nw, nh = min(sw, w * k), min(sh, h * k)
                    fin.move(self._zoom["hwnd"], cx - nw / 2, cy - nh / 2, nw, nh)
                    self._holo_frame((cx - nw / 2, cy - nh / 2, nw, nh), "grab")
            elif t == "zoom_end":
                z, self._zoom = self._zoom, None
                import kestra_fisica as fis
                if z and z.get("hwnd") and z.get("scale", 1.0) < fis.CRUMPLE_SCALE and self._cfg.get("os_accartoccia") != "no":
                    self._crumple(z)
                elif z and z.get("hwnd") and z.get("video") and z.get("scale", 1.0) > 1.8:
                    fin.toggle_max(z["hwnd"]) if not fin.is_max(z["hwnd"]) else None  # video allargato tanto: tutto schermo
                self._holo_frame(None, None)
            elif t == "palm":
                # Non accende più la sessione di lavoro (Alessio, 24/11/2026: "parte random, non deve più succedere"):
                # una mano aperta davanti alla webcam capita di continuo. La sessione si apre solo col tasto o a voce.
                pass
            elif t == "swipe":
                fin.cycle(1 if e["dir"] == "right" else -1, self._mine())
            elif t == "flick":
                self._flick_close(px, py)

    # ── avvio e uscita ──
    def restore(self):
        self._stop_bar()
        fin.restore_kestra_windows()
        fin.desktop_icons(True)
        fin.taskbar(True)
        fin.restore_work_area()
        if self._vision:
            self._vision.stop()

    def on_shown(self):
        try:
            self._on_shown()
        except Exception:
            import traceback
            log("Errore all'avvio: " + traceback.format_exc()[-1500:])

    def on_loaded(self):
        log("Pagina caricata nella finestra.")

    def _on_shown(self):
        try:
            self._hwnd = int(self._win.native.Handle.ToInt64())
        except Exception:
            import ctypes
            self._hwnd = ctypes.windll.user32.FindWindowW(None, TITLE) if os.name == "nt" else 0
        fin.as_desktop_window(self._hwnd)
        fin.strip_win11_border(self._hwnd)
        threading.Thread(target=self._ensure_listening, daemon=True).start()
        fin.desktop_icons(False)
        try:
            import kestra_barra
            self._bar_height = kestra_barra.bar_height_px()
        except Exception:
            pass
        self._sync_taskbar_mode()
        threading.Thread(target=self._keeper, daemon=True).start()
        threading.Thread(target=self.apps, daemon=True).start()
        if self._cfg.get("os_gesti") or self._cfg.get("os_volto"):
            self._start_vision()
        try:
            import keyboard  # facoltativo: uscita di sicurezza da qualsiasi finestra
            keyboard.add_hotkey("ctrl+alt+end", self.quit_os)
        except Exception:
            pass


def main() -> None:
    if "--ripristina" in sys.argv:  # Disinstalla_Kestra_OS.bat: rimette icone, barra e area utile di Windows
        fin.desktop_icons(True)
        fin.taskbar(True)
        fin.restore_work_area()
        return
    lock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        lock.bind(("127.0.0.1", PORT))
    except OSError:
        print("Kestra OS è già acceso su questo PC.")
        return
    lock.close()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    app_server = ThreadingHTTPServer(("127.0.0.1", APP_PORT), AppHandler)
    threading.Thread(target=app_server.serve_forever, daemon=True).start()
    if "--server" in sys.argv:  # solo la pagina, per provarla nel browser
        print(f"http://127.0.0.1:{PORT}/")
        server.serve_forever()
        return
    if sys.stdout is None or sys.stderr is None:  # pythonw: niente console, gli errori vanno nel registro
        f = open(LOG, "a", encoding="utf-8", buffering=1)
        f._kestra_log = True
        sys.stdout = sys.stdout or f
        sys.stderr = sys.stderr or f
    log(f"Avvio: Python {sys.version.split()[0]}")
    fin.dpi_aware()
    try:
        import webview
    except Exception:
        log("Manca pywebview: avvia Installa_Kestra_OS.bat.")
        sys.exit(2)
    global SHELL
    shell = Shell()
    SHELL = shell
    import atexit
    atexit.register(shell.restore)
    shell._win = webview.create_window(TITLE, f"http://127.0.0.1:{PORT}/", js_api=shell, frameless=True,
                                      easy_drag=False, resizable=False, x=0, y=0, width=1280, height=720,
                                      background_color="#05020a")
    shell._win.events.shown += shell.on_shown
    shell._win.events.loaded += shell.on_loaded
    shell._win.events.closed += shell.restore
    log(f"Kestra OS acceso (pywebview {getattr(webview, '__version__', '?')}).")
    # Cartella dati di WebView2 SOLO di Kestra OS. Con quella predefinita (una per pythonw.exe) l'HUD di Kestra,
    # già acceso con altre opzioni (autoplay), la tiene occupata e WebView2 non parte: errore 0x8007139F e
    # finestra nera (provato sui PC di Alessio il 24/11/2026).
    webview.start(private_mode=False, storage_path=str(DIR / "os_webview"))
    shell.restore()


if __name__ == "__main__":
    main()
