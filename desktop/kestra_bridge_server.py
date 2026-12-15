#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
KESTRA BRIDGE SERVER (locale su PC, solo 127.0.0.1:47622).
Ponte sicuro tra l'estensione Chrome "Kestra Bridge" (sul Chrome reale del Capo)
e il server cloud di Kestra (/api/missioni/...).
- Accetta solo connessioni locali (127.0.0.1);
- Consente solo azioni tipizzate in allowlist (nessuno script arbitrario);
- Inoltra le metriche estratte da TikTok Studio, Meta Business Suite o futuri adattatori
  al Worker Cloudflare usando il token in desktop/config.local.json.
"""

import json
import ssl
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DIR = Path(__file__).resolve().parent
CONFIG_LOCAL = DIR / "config.local.json"
BRIDGE_HOST = "127.0.0.1"
BRIDGE_PORT = 47622
ALLOWED_ACTIONS = frozenset({"read_metrics", "prepare_upload", "publish_video", "read_page_data"})
ALLOWED_VIDEO_EXT = frozenset({".mp4", ".mov", ".webm"})
MAX_MEDIA_BYTES = 150 * 1024 * 1024
# Video da pubblicare, scaricati sul disco del repo (D:, mai C:): Chrome li sceglie come dalla finestra "Apri".
MEDIA_DIR = DIR / "media_cache"
MEDIA_KEEP_S = 3 * 24 * 3600


def download_video(url, media_dir=None, opener=None):
    """Scarica il video in media_cache e ritorna il percorso, o None. Cancella i video più vecchi di 3 giorni."""
    import re
    folder = Path(media_dir or MEDIA_DIR)
    try:
        folder.mkdir(parents=True, exist_ok=True)
        now = time.time()
        for old in folder.glob("*"):
            try:
                if old.is_file() and now - old.stat().st_mtime > MEDIA_KEEP_S:
                    old.unlink()
            except Exception:
                pass
        name = re.sub(r"[^A-Za-z0-9._-]+", "_", url.split("?")[0].rsplit("/", 1)[-1])[-80:] or "monomythos.mp4"
        if Path(name).suffix.lower() not in ALLOWED_VIDEO_EXT:
            name += ".mp4"
        dest = folder / name
        if dest.is_file() and dest.stat().st_size > 0:
            return dest
        if opener is not None:
            data = opener(url)
        else:
            req = urllib.request.Request(url, headers={"User-Agent": "KestraBridge/1.0"})
            with urllib.request.urlopen(req, timeout=60, context=ssl.create_default_context()) as r:
                data = r.read(MAX_MEDIA_BYTES + 1)
        if not data or len(data) > MAX_MEDIA_BYTES:
            return None
        tmp = dest.with_suffix(dest.suffix + ".part")
        tmp.write_bytes(data)
        tmp.replace(dest)
        return dest
    except Exception:
        return None


def load_cloud_config():
    """Legge server_url e token da config.local.json (mai dal repo)."""
    if not CONFIG_LOCAL.exists():
        return {"server_url": "", "token": ""}
    try:
        data = json.loads(CONFIG_LOCAL.read_text(encoding="utf-8"))
        return {
            "server_url": str(data.get("server_url") or data.get("url") or "").rstrip("/"),
            "token": str(data.get("server_token") or data.get("token") or "").strip(),
        }
    except Exception:
        return {"server_url": "", "token": ""}


class BridgeState:
    """Stato in memoria del bridge locale: coda compiti tipizzati e ultimi esiti."""

    def __init__(self, forward_fn=None, media_dir=None, opener=None):
        self._lock = threading.Lock()
        self.media_dir = media_dir  # dove scaricare i video (None = media_cache accanto a questo file)
        self.opener = opener        # solo per i test: scarica senza rete
        self.debug_dir = None       # storico delle pubblicazioni (None = desktop/debug/pubblicazioni)
        self.tasks = []
        self.results = []
        self.media = {}  # task_id -> { path, url, name }
        self.last_metrics_at = 0.0
        # Ultima volta che l'estensione Chrome ha chiesto i compiti (ogni minuto): dice se Chrome è aperto con il Bridge.
        self.last_poll_at = 0.0
        self.last_metrics_count = 0
        self.forward_fn = forward_fn or forward_to_cloud

    def enqueue_task(self, task):
        if not isinstance(task, dict):
            return {"ok": False, "error": "compito non valido"}
        action = str(task.get("action") or "").strip()
        if action not in ALLOWED_ACTIONS:
            return {"ok": False, "error": f"azione non permessa: {action}"}
        payload = task.get("payload") if isinstance(task.get("payload"), dict) else {}
        if action == "publish_video" and payload.get("confirmed") is not True:
            return {"ok": False, "needsConfirmation": True, "error": "Serve conferma esplicita del Capo (confirmed: true) prima di pubblicare."}
        item = {
            "id": str(task.get("id") or f"t-{int(time.time() * 1000)}-{len(self.tasks)}"),
            "action": action,
            "missionId": str(task.get("missionId") or "monomythos").strip()[:60],
            "adapter": str(task.get("adapter") or "").strip()[:40],
            "payload": payload,
            "createdAt": time.time(),
            "status": "pending",
        }
        with self._lock:
            self.tasks.append(item)
            self.tasks = self.tasks[-30:]
        return {"ok": True, "task": item}

    def enqueue_publish(self, body):
        """Accoda pubblicazione reale su TikTok Studio / Meta Suite dopo conferma esplicita del Capo."""
        if not isinstance(body, dict):
            return {"ok": False, "error": "richiesta non valida"}
        if body.get("confirmed") is not True:
            return {"ok": False, "needsConfirmation": True, "error": "Serve conferma esplicita del Capo (confirmed: true) prima di pubblicare."}
        vpath = str(body.get("videoPath") or "").strip()
        vurl = str(body.get("videoUrl") or "").strip()
        if not vpath and not vurl:
            return {"ok": False, "error": "serve videoPath o videoUrl"}
        if vpath:
            p = Path(vpath)
            if not p.is_file() or p.suffix.lower() not in ALLOWED_VIDEO_EXT:
                return {"ok": False, "error": "file video non trovato o estensione non supportata"}
        if vurl and not vurl.startswith("https://"):
            return {"ok": False, "error": "videoUrl deve iniziare con https://"}
        if vurl and not vpath:
            # Meglio un file vero sul disco: Chrome lo sceglie come una persona (il file "finto" mandava in errore TikTok).
            local = download_video(vurl, self.media_dir, self.opener)
            if local:
                vpath = str(local)

        plats = body.get("piattaforme") or ["tiktok"]
        if isinstance(plats, str):
            plats = [plats]
        adapter_map = {"tiktok": "tiktok_studio", "instagram": "meta_suite"}
        created = []
        for plat in plats:
            ad = adapter_map.get(str(plat).lower().strip())
            if not ad:
                continue
            # Contatore: due pubblicazioni nello stesso millisecondo non devono avere lo stesso id.
            self._seq = getattr(self, "_seq", 0) + 1
            tid = f"pub-{ad}-{int(time.time() * 1000)}-{self._seq}"
            res = self.enqueue_task({
                "id": tid,
                "action": "publish_video",
                "missionId": str(body.get("missionId") or "monomythos"),
                "adapter": ad,
                "payload": {
                    "confirmed": True,
                    # Prova: l'estensione prepara tutto ma NON preme Pubblica (solo da chiamata locale esplicita).
                    "dryRun": body.get("dryRun") is True,
                    "descrizione": str(body.get("descrizione") or body.get("caption") or "").strip()[:2000],
                    "fileName": Path(vpath).name if vpath else "monomythos.mp4",
                    "filePath": str(Path(vpath).resolve()) if vpath else "",
                },
            })
            if res.get("ok"):
                self._storico(tid, f"COMPITO: {plat}{' (PROVA, senza pubblicare)' if body.get('dryRun') is True else ''} | video {vpath or vurl} | descrizione: {str(body.get('descrizione') or '')[:80]}")
                with self._lock:
                    self.media[tid] = {"path": vpath, "url": vurl, "name": Path(vpath).name if vpath else "monomythos.mp4"}
                created.append(res["task"])
        if not created:
            return {"ok": False, "error": "nessuna piattaforma valida (usa tiktok o instagram)"}
        return {"ok": True, "tasks": created}

    def read_media_bytes(self, task_id):
        with self._lock:
            info = self.media.get(task_id)
        if not info:
            return None, "media non trovato"
        if info.get("path"):
            p = Path(info["path"])
            if not p.is_file() or p.stat().st_size > MAX_MEDIA_BYTES:
                return None, "file video non disponibile o troppo grande"
            return p.read_bytes(), None
        if info.get("url"):
            try:
                req = urllib.request.Request(info["url"], headers={"User-Agent": "KestraBridge/1.0"})
                ctx = ssl.create_default_context()
                with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
                    data = r.read(MAX_MEDIA_BYTES + 1)
                if len(data) > MAX_MEDIA_BYTES:
                    return None, "video remoto troppo grande"
                return data, None
            except Exception as e:
                return None, str(e)[:160]
        return None, "sorgente media mancante"

    def extension_alive(self, max_age=180):
        """L'estensione Chrome ha chiesto i compiti negli ultimi 3 minuti (Chrome aperto, Bridge attivo)."""
        return time.time() - self.last_poll_at <= max_age

    def task_result(self, task_id):
        with self._lock:
            for t in self.tasks:
                if t.get("id") == task_id:
                    return {"status": t.get("status"), "result": t.get("result"), "steps": list(t.get("steps") or [])}
        return None

    def claim_pending_tasks(self):
        with self._lock:
            self.last_poll_at = time.time()
            pending = [t for t in self.tasks if t.get("status") == "pending"]
            for t in pending:
                if t.get("action") == "publish_video":
                    t["status"] = "running"
            return pending

    def pending_tasks(self):
        with self._lock:
            return [t for t in self.tasks if t.get("status") == "pending"]

    def record_result(self, task_id, raw_res):
        """Il primo esito vince: la pagina lo manda da sé e il service worker lo ripete (a volte come "nessuna risposta")."""
        res = normalize_result(raw_res)
        write_storico = False
        with self._lock:
            for t in self.tasks:
                if t.get("id") == task_id:
                    if t.get("status") in ("done", "failed"):
                        return {"ok": True, "result": t.get("result"), "duplicate": True}
                    t["status"] = "done" if res["ok"] else "failed"
                    t["result"] = res
                    write_storico = True
                    break
            self.results.append({"taskId": task_id, "at": time.time(), **res})
            self.results = self.results[-50:]
        if write_storico:
            self._storico(task_id, f"ESITO: {'ok' if res['ok'] else 'NON riuscito'} | {res.get('effect', '')} | {res.get('evidence', '')}")
        return {"ok": True, "result": res}

    def record_step(self, task_id, step, image_b64=None, page_text=None):
        """Un passo della pubblicazione detto dall'estensione: se si ferma, si sa dove. Va anche nello storico su disco."""
        step = str(step or "").strip()[:160]
        with self._lock:
            for t in self.tasks:
                if t.get("id") == task_id:
                    t["step"] = step
                    t["stepAt"] = time.time()
                    t.setdefault("steps", []).append({"at": time.time(), "text": step})
                    t["steps"] = t["steps"][-30:]
                    n = len(t["steps"])
                    break
            else:
                return {"ok": False, "error": "compito sconosciuto"}
        self._storico(task_id, step, n, image_b64, page_text)
        return {"ok": True}

    def _storico_dir(self, task_id):
        safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in str(task_id))[:80]
        return Path(self.debug_dir or (DIR / "debug" / "pubblicazioni")) / time.strftime("%Y-%m-%d") / safe

    def _storico(self, task_id, text, n=0, image_b64=None, page_text=None):
        """Storico di ogni pubblicazione (desktop/debug/pubblicazioni/<giorno>/<compito>/): passi, screenshot, testo pagina."""
        import base64
        try:
            d = self._storico_dir(task_id)
            d.mkdir(parents=True, exist_ok=True)
            line = f"{time.strftime('%H:%M:%S')}  {n:02d}  {text}"
            if image_b64:
                name = f"{n:02d}.jpg"
                (d / name).write_bytes(base64.b64decode(str(image_b64).split(",")[-1])[:8 * 1024 * 1024])
                line += f"  [{name}]"
            if page_text:
                name = f"{n:02d}_pagina.txt"
                (d / name).write_text(str(page_text)[:20000], encoding="utf-8")
                line += f"  [{name}]"
            with open(d / "storico.txt", "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except Exception:
            pass  # lo storico non deve mai fermare la pubblicazione

    def last_step(self, task_id):
        with self._lock:
            for t in self.tasks:
                if t.get("id") == task_id:
                    return t.get("step") or ""
        return ""

    def recent(self):
        """Ultimi compiti (senza didascalia) e ultimi esiti: per controllare da fuori che cosa è successo."""
        with self._lock:
            tasks = [{"id": t.get("id"), "adapter": t.get("adapter"), "status": t.get("status"), "step": t.get("step", ""),
                      "steps": [x.get("text") for x in (t.get("steps") or [])],
                      "dryRun": bool((t.get("payload") or {}).get("dryRun")), "result": t.get("result")} for t in self.tasks[-10:]]
            return {"ok": True, "tasks": tasks, "results": self.results[-10:]}

    def ingest_metrics(self, mission_id, samples, auto_adapt=False):
        mid = str(mission_id or "monomythos").strip()[:60]
        arr = samples if isinstance(samples, list) else ([samples] if isinstance(samples, dict) else [])
        if not arr:
            return {"ok": False, "error": "nessuna metrica fornita"}
        with self._lock:
            self.last_metrics_at = time.time()
            self.last_metrics_count = len(arr)
        out = self.forward_fn(mid, arr, auto_adapt=bool(auto_adapt))
        return out


def normalize_result(raw):
    """Contratto unico Strato 2: { ok, effect, evidence, retryable }."""
    if not isinstance(raw, dict):
        return {"ok": False, "effect": "", "evidence": "risposta non valida", "retryable": True}
    ok = bool(raw.get("ok"))
    return {
        "ok": ok,
        "effect": str(raw.get("effect") or "").strip()[:240],
        "evidence": str(raw.get("evidence") or raw.get("error") or "").strip()[:320],
        "retryable": bool(raw.get("retryable")) if "retryable" in raw else (not ok),
    }


def _http_post_json(url, token, payload, timeout=20):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "Authorization": f"Bearer {token}",
            "User-Agent": "KestraBridge/1.0",
        },
    )
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return json.loads(resp.read().decode("utf-8"))


def forward_to_cloud(mission_id, samples, auto_adapt=False):
    """Inoltra le metriche al Worker Cloudflare (crea la missione pilota se mancante)."""
    cfg = load_cloud_config()
    if not cfg["server_url"] or not cfg["token"]:
        return {"ok": False, "error": "config.local.json mancante o senza server_url/token"}
    base = cfg["server_url"]
    token = cfg["token"]
    try:
        res = _http_post_json(f"{base}/api/missioni/{mission_id}/metriche", token, {"samples": samples})
    except urllib.error.HTTPError as e:
        if e.code == 404 and mission_id == "monomythos":
            # Inizializza automaticamente la missione pilota Monomythos al primo invio.
            _http_post_json(f"{base}/api/missioni", token, {"pilota": "monomythos"})
            res = _http_post_json(f"{base}/api/missioni/{mission_id}/metriche", token, {"samples": samples})
        else:
            return {"ok": False, "error": f"HTTP {e.code} dal server Kestra"}
    except Exception as e:
        return {"ok": False, "error": str(e)[:200]}

    adapt_out = None
    if auto_adapt and res.get("ok"):
        try:
            adapt_out = _http_post_json(f"{base}/api/missioni/{mission_id}/adatta", token, {})
        except Exception as e:
            adapt_out = {"ok": False, "error": str(e)[:160]}
    return {"ok": True, "cloud": res, "adapt": adapt_out}


def make_handler(state: BridgeState):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            return  # silenzioso nel demone

        def _cors(self):
            origin = self.headers.get("Origin", "")
            if origin.startswith("chrome-extension://") or origin.startswith("http://127.0.0.1"):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _send(self, code, payload):
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.end_headers()
            self.wfile.write(raw)

        def _read_json(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 12 * 1024 * 1024:
                return {}
            try:
                return json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                return {}

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

        def do_GET(self):
            if self.path == "/health":
                self._send(200, {
                    "ok": True,
                    "service": "kestra-bridge",
                    "pendingTasks": len(state.pending_tasks()),
                    "lastMetricsAt": state.last_metrics_at,
                    "lastMetricsCount": state.last_metrics_count,
                })
                return
            if self.path == "/tasks":
                self._send(200, {"ok": True, "tasks": state.claim_pending_tasks()})
                return
            if self.path == "/recent":
                self._send(200, state.recent())
                return
            if self.path.startswith("/media/"):
                tid = self.path[len("/media/"):].split("?")[0]
                data, err = state.read_media_bytes(tid)
                if err or data is None:
                    self._send(404, {"ok": False, "error": err or "non trovato"})
                    return
                self.send_response(200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(len(data)))
                self._cors()
                self.end_headers()
                self.wfile.write(data)
                return
            self._send(404, {"ok": False, "error": "non trovato"})

        def do_POST(self):
            body = self._read_json()
            if self.path == "/tasks":
                out = state.enqueue_task(body)
                self._send(200 if out.get("ok") else (409 if out.get("needsConfirmation") else 400), out)
                return
            if self.path == "/publish":
                out = state.enqueue_publish(body)
                self._send(200 if out.get("ok") else (409 if out.get("needsConfirmation") else 400), out)
                return
            if self.path == "/metrics":
                out = state.ingest_metrics(
                    body.get("missionId") or "monomythos",
                    body.get("samples") or body.get("metriche") or [],
                    auto_adapt=bool(body.get("autoAdapt")),
                )
                self._send(200 if out.get("ok") else 400, out)
                return
            if self.path == "/task-step":
                out = state.record_step(str(body.get("taskId") or ""), body.get("step") or body.get("text"),
                                        body.get("image"), body.get("pageText"))
                self._send(200 if out.get("ok") else 404, out)
                return
            if self.path == "/task-result":
                out = state.record_result(str(body.get("taskId") or ""), body.get("result") or body)
                self._send(200, out)
                return
            self._send(404, {"ok": False, "error": "non trovato"})

    return Handler


STATE = None


def start_bridge_thread(state=None, port=BRIDGE_PORT):
    """Avvia il server bridge in un thread daemon su 127.0.0.1."""
    global STATE
    st = state or BridgeState()
    STATE = st
    srv = ThreadingHTTPServer((BRIDGE_HOST, port), make_handler(st))
    t = threading.Thread(target=srv.serve_forever, daemon=True, name="kestra-bridge")
    t.start()
    return srv, st


def publish_post_and_wait(state, video_url, caption, platform, timeout=15 * 60, poll=3.0, sleep_fn=time.sleep, clock=time.time):
    """
    Pubblica un post di Centro social dal browser del PC (TikTok Studio o Meta Business Suite) e aspetta l'esito vero.
    Ritorna { ok, note, clicked }: clicked = Pubblica è stato premuto (mai ritentare dopo, per non pubblicare due volte).
    """
    if state is None:
        return {"ok": False, "note": "Kestra Bridge non avviato sul PC", "clicked": False}
    if not state.extension_alive():
        return {"ok": False, "note": "Chrome con l'estensione Kestra Bridge non è aperto", "clicked": False}
    out = state.enqueue_publish({"confirmed": True, "videoUrl": video_url, "descrizione": caption, "piattaforme": [platform]})
    if not out.get("ok"):
        return {"ok": False, "note": out.get("error") or "pubblicazione non accodata", "clicked": False}
    tid = out["tasks"][0]["id"]
    end = clock() + timeout
    while clock() < end:
        r = state.task_result(tid)
        if r and r.get("status") in ("done", "failed"):
            res = r.get("result") or {}
            clicked = bool(res.get("ok")) or "cliccat" in str(res.get("evidence", "")).lower()
            return {"ok": bool(res.get("ok")), "note": (res.get("evidence") or res.get("effect") or "")[:200], "clicked": clicked}
        sleep_fn(poll)
    step = state.last_step(tid)
    note = f"l'estensione non ha risposto in tempo (ultimo passo: {step})" if step else "l'estensione non ha risposto in tempo (non ha mai preso il compito: Chrome chiuso o estensione vecchia?)"
    # Fermata dopo aver premuto Pubblica/Condividi: conta come clic (mai rimandarlo, sarebbe un doppione).
    return {"ok": False, "note": note[:200], "clicked": step.startswith("Premo")}


if __name__ == "__main__":
    srv, _ = start_bridge_thread()
    print(f"Kestra Bridge attivo su http://{BRIDGE_HOST}:{BRIDGE_PORT}")
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        srv.shutdown()
