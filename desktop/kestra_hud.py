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
MARGIN = 10
TOP = 70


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

    def __init__(self):
        # Prefisso _ obbligatorio in pywebview 6+: evita che pywebview serializzi win.native su un thread secondario (errore COM WebView2).
        self._win = None
        self._screen_w = 1920

    def fit(self, w, h):
        if not self._win:
            return
        w, h = max(60, min(int(w), 460)), max(60, min(int(h), 1000))
        try:
            self._win.resize(w, h)
            self._win.move(self._screen_w - w - MARGIN, TOP)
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
    import webview

    api = Api()
    try:
        api._screen_w = webview.screens[0].width
    except Exception:
        pass
    # Su Windows WebView2 transparent=True genera spesso un riquadro bianco fisso: usiamo lo sfondo scuro Kestra (#050a08).
    win = webview.create_window(
        "Kestra HUD", hud_url(cfg), js_api=api,
        width=92, height=92, x=api._screen_w - 92 - MARGIN, y=TOP,
        frameless=True, on_top=True, transparent=False, resizable=False, background_color="#050a08",
    )
    api._win = win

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
