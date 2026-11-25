#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Modalità debug di Kestra sul PC (Alessio, 25/11/2026): "avvia debug" → registra lo schermo e trascrive tutto,
così mi mandi il file e si vedono i problemi veri.

- Si accende e si spegne solo quando lo chiedi: a voce ("Kestra, avvia debug" / "ferma debug") o col tasto
  Ctrl+Alt+D (config "debug_hotkey"). Si ferma da sola dopo 15 minuti.
- Schermo: una foto al secondo (JPEG ridotto). Testo: ogni frase sentita dal microfono (anche quelle senza
  "Kestra"), le risposte, i comandi e gli errori di Kestra Desktop, Kestra OS e HUD (le loro righe di log da
  quando è partito il debug).
- Alla fine fa un file zip in desktop/debug/ (quello da mandare) e la stessa cosa in una cartella, con guarda.html
  (apri e scorri: schermo + testo allo stesso secondo), e apre la cartella. Resta sul PC: lo mandi tu se vuoi.
"""

import html
import io
import json
import os
import socket
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path

DIR = Path(__file__).resolve().parent
OUT_DIR = DIR / "debug"
LOGS = ["jarvis_bg.log", "kestra_os.log", "hud.log", "kestra_hud.log"]
MAX_S = 15 * 60
FPS = 1.0
WIDTH = 1280

_state = {"rec": None}
_lock = threading.Lock()


def active() -> bool:
    r = _state["rec"]
    return bool(r and r.running)


def status() -> dict:
    """Stato corrente del debug locale: {'active': bool, 'elapsed': secondi}."""
    r = _state["rec"]
    if r and r.running:
        return {"active": True, "elapsed": max(0, int(time.time() - r.started))}
    return {"active": False, "elapsed": 0}


def handle_daemon_command(raw: str, log=print, speak=None):
    """Comandi locali ricevuti sul socket del demone (127.0.0.1:47621): debug:status|toggle|start|stop."""
    cmd = str(raw or "").strip().lower()
    if cmd == "debug:status":
        return status()
    if cmd == "debug:start":
        _, msg = start(log)
    elif cmd == "debug:stop":
        _, msg = stop()
    elif cmd == "debug:toggle":
        msg = toggle(log)
    else:
        return None
    if log:
        log(f"Kestra: {msg}")
    if speak:
        try:
            speak(msg)
        except Exception:
            pass
    out = status()
    out["msg"] = msg
    return out


def daemon_call(action: str, port: int = 47621, timeout: float = 4.0):
    """Invia un comando debug:* al demone in background (dove girano microfono e log). None se non raggiungibile."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=min(0.6, timeout)) as s:
            s.settimeout(timeout)
            s.sendall(f"debug:{action}\n".encode("utf-8"))
            chunks = []
            while True:
                data = s.recv(4096)
                if not data:
                    break
                chunks.append(data)
            raw = b"".join(chunks).decode("utf-8", errors="ignore").strip()
            return json.loads(raw) if raw else None
    except Exception:
        return None


def note(line: str) -> None:
    """Riga in più per la trascrizione (es. ogni frase sentita dal microfono). Non fa nulla se il debug è spento."""
    r = _state["rec"]
    if r and r.running:
        r.note(line)


def start(log=print, grab=None):
    with _lock:
        if active():
            return False, "Il debug è già acceso: di' ferma debug quando hai finito."
        rec = Recorder(log=log, grab=grab)
        _state["rec"] = rec
        rec.start()
    return True, "Debug acceso: registro lo schermo e scrivo tutto. Quando hai finito di' ferma debug."


def stop():
    with _lock:
        rec = _state["rec"]
        if not rec or not rec.running:
            return None, "Il debug non è acceso."
        path = rec.stop()
    if not path:
        return None, "Debug fermato, ma non sono riuscito a salvare il file."
    open_folder(path)
    return path, f"Debug salvato: {path.name}, nella cartella debug di Kestra. Mandamelo pure."


def toggle(log=print):
    return stop()[1] if active() else start(log)[1]


def open_folder(path: Path) -> None:
    try:
        if sys.platform == "win32":
            subprocess.Popen(["explorer", "/select,", str(path)])
    except Exception:
        pass


def _grab_screen():
    """JPEG dello schermo (tutti i monitor), largo al massimo WIDTH. None se Pillow manca."""
    from PIL import ImageGrab
    try:
        img = ImageGrab.grab(all_screens=True)
    except TypeError:
        img = ImageGrab.grab()
    w, h = img.size
    if w > WIDTH:
        img = img.resize((WIDTH, int(h * WIDTH / w)))
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "JPEG", quality=55)
    return buf.getvalue()


class Recorder:
    def __init__(self, log=print, grab=None, out_dir: Path = None, base: Path = None, max_s: float = MAX_S, fps: float = FPS):
        self.log = log
        self.grab = grab or _grab_screen
        self.out_dir = out_dir or OUT_DIR
        self.base = base or DIR
        self.max_s, self.fps = max_s, fps
        self.running = False
        self.started = 0.0
        self.frames = []  # [(t, jpeg bytes)]
        self.notes = []   # [(t, testo)]
        self.offsets = {}
        self.thread = None
        self.screen_error = ""
        self._stop = threading.Event()

    def start(self):
        self.started = time.time()
        for name in LOGS:
            p = self.base / name
            try:
                self.offsets[name] = p.stat().st_size
            except OSError:
                self.offsets[name] = 0
        self.running = True
        self.note("Debug acceso.")
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()

    def note(self, line: str):
        self.notes.append((time.time(), str(line)[:2000]))

    def _run(self):
        step = 1.0 / max(0.1, self.fps)
        while not self._stop.is_set():
            t = time.time()
            if t - self.started > self.max_s:
                self.note("Debug fermato da solo dopo 15 minuti.")
                threading.Thread(target=stop, daemon=True).start()
                return
            try:
                jpg = self.grab()
                if jpg:
                    self.frames.append((t, jpg))
            except Exception as e:
                if not self.screen_error:
                    self.screen_error = str(e)[:200]
                    self.note(f"Schermo non registrato: {self.screen_error} (serve Pillow: pip install pillow)")
            self._stop.wait(max(0.05, step - (time.time() - t)))

    def _log_lines(self):
        """Righe scritte nei log di Kestra da quando è partito il debug: [(file, riga)]."""
        out = []
        for name, off in self.offsets.items():
            p = self.base / name
            try:
                with open(p, "rb") as f:
                    f.seek(off if p.stat().st_size >= off else 0)
                    text = f.read(4_000_000).decode("utf-8", errors="ignore")
            except OSError:
                continue
            out += [(name, ln) for ln in text.splitlines() if ln.strip()]
        return out

    def stop(self):
        self.running = False
        self._stop.set()
        if self.thread and self.thread is not threading.current_thread():
            self.thread.join(3)
        self.note("Debug spento.")
        try:
            return self._save()
        except Exception as e:
            self.log(f"Debug non salvato: {e}")
            return None

    def _save(self) -> Path:
        self.out_dir.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y-%m-%d_%H-%M-%S", time.localtime(self.started))
        path = self.out_dir / f"debug-{stamp}.zip"
        logs = self._log_lines()
        t0 = self.started
        frames = [{"t": round(t - t0, 1), "f": f"schermo/{i:05d}.jpg"} for i, (t, _) in enumerate(self.frames)]
        notes = [{"t": round(t - t0, 1), "s": s} for t, s in self.notes]
        info = {"inizio": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(t0)), "durata_s": round(time.time() - t0),
                "pc": os.environ.get("COMPUTERNAME", ""), "schermate": len(frames), "errore_schermo": self.screen_error}
        trascrizione = [f"Debug Kestra - {info['inizio']} - {info['durata_s']} s - {len(frames)} schermate", ""]
        trascrizione += [f"[+{n['t']:7.1f}s] {n['s']}" for n in notes]
        trascrizione += ["", "---- log di Kestra da quando è partito il debug ----"]
        trascrizione += [f"{name}: {ln}" for name, ln in logs]
        # Anche come cartella, così guarda.html si apre subito senza estrarre lo zip; lo zip è quello da mandare.
        folder = self.out_dir / f"debug-{stamp}"
        (folder / "schermo").mkdir(parents=True, exist_ok=True)
        files = {"trascrizione.txt": "\n".join(trascrizione), "info.json": json.dumps(info, ensure_ascii=False, indent=1),
                 "guarda.html": viewer_html(info, frames, notes, logs)}
        with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
            for i, (_, jpg) in enumerate(self.frames):
                name = f"schermo/{i:05d}.jpg"
                z.writestr(name, jpg, compress_type=zipfile.ZIP_STORED)
                (folder / name).write_bytes(jpg)
            for name, text in files.items():
                z.writestr(name, text)
                (folder / name).write_text(text, encoding="utf-8")
        return path


def viewer_html(info, frames, notes, logs) -> str:
    """Pagina che scorre le schermate con le frasi dello stesso momento (si apre dallo zip estratto)."""
    data = json.dumps({"info": info, "frames": frames, "notes": notes}, ensure_ascii=False).replace("</", "<\\/")
    log_txt = html.escape("\n".join(f"{n}: {l}" for n, l in logs))
    return """<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>Debug Kestra</title><style>
body{margin:0;background:#0b0f14;color:#d8e6f0;font:14px system-ui,sans-serif;display:flex;height:100vh}
#v{flex:1;display:flex;flex-direction:column;min-width:0}#v img{flex:1;min-height:0;object-fit:contain;background:#000}
#bar{display:flex;gap:8px;align-items:center;padding:8px}#bar input{flex:1}button{background:#123;color:#9ef;border:1px solid #2a5;padding:4px 10px}
#side{width:34%;overflow:auto;border-left:1px solid #234;padding:8px}#side p{margin:2px 0;padding:3px 5px;border-radius:4px;cursor:pointer}
#side p.on{background:#16324a}pre{white-space:pre-wrap;font-size:12px;color:#9ab}</style></head><body>
<div id="v"><img id="img" alt=""><div id="bar"><button id="play">▶</button><input id="s" type="range" min="0" value="0"><span id="t"></span></div></div>
<div id="side"><h3>Cosa è successo</h3><div id="n"></div><h3>Log</h3><pre>""" + log_txt + """</pre></div>
<script>const D=""" + data + """;const F=D.frames,img=document.getElementById('img'),s=document.getElementById('s'),t=document.getElementById('t'),n=document.getElementById('n');
s.max=Math.max(0,F.length-1);D.notes.forEach(x=>{const p=document.createElement('p');p.textContent='+'+x.t+'s  '+x.s;p.dataset.t=x.t;
p.onclick=()=>{let i=F.findIndex(f=>f.t>=x.t);show(i<0?F.length-1:i)};n.appendChild(p)});
function show(i){s.value=i;const f=F[i];if(!f){t.textContent='nessuna schermata';return}img.src=f.f;t.textContent='+'+f.t+'s';
[...n.children].forEach(p=>p.classList.toggle('on',Math.abs(p.dataset.t-f.t)<=1.5))}
s.oninput=()=>show(+s.value);let timer=0;document.getElementById('play').onclick=e=>{if(timer){clearInterval(timer);timer=0;e.target.textContent='▶';return}
e.target.textContent='⏸';timer=setInterval(()=>{if(+s.value>=F.length-1){clearInterval(timer);timer=0;return}show(+s.value+1)},500)};show(0);</script></body></html>"""
