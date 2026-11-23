#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
HUD di Kestra sul PC: una finestra trasparente, senza bordi e sempre sopra le altre, sul lato destro dello schermo.

- A riposo è solo il logo di Kestra (92x92 px, lo stesso logo animato del telefono): il resto dello schermo resta libero e cliccabile.
- Quando chiedi qualcosa dal PC (a voce o scrivendo) compare una finestrella con la risposta, le fonti,
  le immagini e i grafici; sparisce da sola dopo qualche secondo.
- "Metti musica…" parte nel mini-lettore dell'HUD, in sottofondo.
- Clic sul logo (o Ctrl+Spazio, se c'è il pacchetto "keyboard") per scriverle.

La pagina è web/hud.html sul server: si aggiorna con il sito, senza reinstallare niente.
Richiede "pywebview" (Installa_HUD.bat). Il token passa nel frammento #t= dell'indirizzo: non viaggia in rete.
"""

import json
import os
import socket
import sys
import webbrowser
from pathlib import Path

DIR = Path(__file__).resolve().parent
HUD_PORT = 47833  # un solo HUD per PC
MARGIN = 16


def _work_area() -> tuple:
    """Restituisce (left, top, right, bottom) dell'area utile dello schermo (senza barra delle applicazioni)."""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            try:
                ctypes.windll.shcore.SetProcessDpiAwareness(1)
            except Exception:
                try:
                    ctypes.windll.user32.SetProcessDPIAware()
                except Exception:
                    pass
            rect = wintypes.RECT()
            if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0):
                return rect.left, rect.top, rect.right, rect.bottom
        except Exception:
            pass
    return 0, 0, 1920, 1040


def _dpi_scale() -> float:
    if os.name == "nt":
        try:
            import ctypes
            dpi = ctypes.windll.user32.GetDpiForSystem()
            if dpi >= 96:
                return dpi / 96.0
        except Exception:
            pass
    return 1.0


def load_cfg() -> dict:
    for name in ("config.local.json", "config.json"):
        p = DIR / name
        if p.exists():
            try:
                cfg = json.loads(p.read_text(encoding="utf-8"))
                if cfg.get("server_url") and cfg.get("server_token"):
                    return cfg
            except Exception:
                pass
    return {}


def hud_url(cfg: dict) -> str:
    base = cfg.get("server_url", "").strip().rstrip("/")
    if not base.startswith(("http://", "https://")):
        base = "https://" + base
    # d = questo PC: con più PC ognuno riceve solo le sue finestrelle e la sua musica.
    import socket
    dev = f"desktop-{socket.gethostname().lower()}"[:60]
    return f"{base}/hud#t={cfg.get('server_token', '').strip()}&d={dev}"


class Api:
    """Funzioni che la pagina dell'HUD può chiamare (window.pywebview.api)."""

    def __init__(self, logical_w=1920, logical_h=1032):
        # Prefisso _ obbligatorio in pywebview 6+: evita che pywebview serializzi win.native su un thread secondario.
        # Tutte le coordinate passate a pywebview (resize/move) sono in pixel LOGICI CSS: pywebview moltiplica da solo per DPI.
        self._win = None
        self._logical_w = logical_w
        self._logical_h = logical_h

    def fit(self, w, h):
        if not self._win:
            return
        w = max(96, min(int(w), min(460, self._logical_w - MARGIN * 2)))
        h = max(96, min(int(h), min(860, self._logical_h - MARGIN * 2)))
        x = max(MARGIN, self._logical_w - w - MARGIN)
        y = max(MARGIN, self._logical_h - h - MARGIN)
        try:
            self._win.resize(w, h)
            self._win.move(x, y)
        except Exception:
            pass

    def open(self, url):
        if str(url).startswith("https://"):
            webbrowser.open(url)


def main() -> None:
    lock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        lock.bind(("127.0.0.1", HUD_PORT))
        lock.listen(1)
    except OSError:
        print("HUD: ce n'è già uno acceso su questo PC.", flush=True)
        return
    cfg = load_cfg()
    if not cfg:
        print("HUD: manca la configurazione (indirizzo del server e token) in config.local.json.", flush=True)
        sys.exit(2)
    # La musica deve poter partire senza un clic sulla pagina.
    os.environ.setdefault("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--autoplay-policy=no-user-gesture-required")
    _, _, work_right, work_bottom = _work_area()
    scale = _dpi_scale()
    # pywebview 6.x converte lui i pixel logici in fisici: dividiamo per scale così resta SEMPRE dentro lo schermo.
    logical_w = max(640, int(work_right / scale))
    logical_h = max(480, int(work_bottom / scale))
    init_s = 96
    import webview

    api = Api(logical_w=logical_w, logical_h=logical_h)
    # Su Windows WinForms transparent=True lascia lo sfondo bianco/grigio dietro WebView2 perché non imposta TransparencyKey.
    # Usiamo il colore chiave #010203 (identico a html,body in web/hud.css) + Form.TransparencyKey: trasparenza reale al 100%.
    win = webview.create_window(
        "Kestra HUD", hud_url(cfg), js_api=api,
        width=init_s, height=init_s, min_size=(60, 60),
        x=max(MARGIN, logical_w - init_s - MARGIN),
        y=max(MARGIN, logical_h - init_s - MARGIN),
        frameless=True, easy_drag=True, on_top=True, transparent=False, resizable=False,
        background_color="#010203",
    )
    api._win = win

    def _apply_colorkey():
        if os.name != "nt":
            return
        try:
            import clr
            clr.AddReference("System.Drawing")
            clr.AddReference("System.Windows.Forms")
            from System.Drawing import Color
            from System import Action
            import System.Windows.Forms as WinForms

            def _set():
                key = Color.FromArgb(1, 2, 3)
                win.native.BackColor = key
                win.native.TransparencyKey = key
                try:
                    wa = WinForms.Screen.FromControl(win.native).WorkingArea
                    sc = getattr(win.native, "_scale", 1.0) or 1.0
                    api._logical_w = max(640, int(wa.Right / sc))
                    api._logical_h = max(480, int(wa.Bottom / sc))
                except Exception:
                    pass
                api.fit(init_s, init_s)

            if getattr(win, "native", None) is not None:
                if win.native.InvokeRequired:
                    win.native.Invoke(Action(_set))
                else:
                    _set()
        except Exception:
            api.fit(init_s, init_s)

    win.events.shown += _apply_colorkey
    win.events.loaded += lambda: api.fit(init_s, init_s)

    def hotkey():
        try:
            import keyboard  # facoltativo
            keyboard.add_hotkey("ctrl+space", lambda: win.evaluate_js("window.hud && window.hud.ask()"))
        except Exception:
            pass

    webview.start(hotkey, private_mode=False)


if __name__ == "__main__":
    if "--check" in sys.argv:
        print(hud_url({"server_url": "esempio.workers.dev", "server_token": "x"}))
    else:
        main()
