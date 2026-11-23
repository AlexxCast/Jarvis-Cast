#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
HUD di Kestra sul PC: una finestra 100% trasparente, senza bordi né cornice Windows 11, sempre sopra le altre
e liberamente trascinabile ovunque sullo schermo (anche tra più monitor, con posizione salvata in config.local.json).

- A riposo è solo il nucleo FUI animato di Kestra (102x102 CSS px): tutto lo spazio attorno è trasparente e cliccabile.
- Trascinando il nucleo (o l'intestazione di una scheda / mini-player) si sposta liberamente su tutto lo schermo;
  se posizionato nella metà sinistra dello schermo, schede e barra di scrittura si aprono automaticamente verso destra.
- Un clic rapido sul nucleo (o Ctrl+Spazio) apre la barra per scriverle.
"""

import json
import math
import os
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path

DIR = Path(__file__).resolve().parent
LOCAL_CFG = DIR / "config.local.json"
HUD_PORT = 47833  # un solo HUD per PC
MARGIN = 14
INIT_CSS_SIZE = 102


def _work_area() -> tuple:
    """Restituisce (left, top, right, bottom) dell'area utile dello schermo principale in pixel fisici."""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            try:
                ctypes.windll.shcore.SetProcessDpiAwareness(2)  # Per-Monitor DPI Aware
            except Exception:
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


def _strip_win11_border(hwnd: int) -> None:
    """Rimuove gli angoli arrotondati e il bordo grigio automatico DWM di Windows 11 sulle finestre frameless."""
    if os.name != "nt" or not hwnd:
        return
    try:
        import ctypes
        dwmapi = ctypes.windll.dwmapi
        corner_pref = ctypes.c_int(1)  # DWMWCP_DONOTROUND
        dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), 33, ctypes.byref(corner_pref), ctypes.sizeof(corner_pref))
        no_border = ctypes.c_uint(0xFFFFFFFE)  # DWMWA_COLOR_NONE
        dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), 34, ctypes.byref(no_border), ctypes.sizeof(no_border))
    except Exception:
        pass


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


def save_hud_anchor(anchor: dict) -> None:
    """Salva la posizione scelta dall'utente in config.local.json (ignorato da git)."""
    if not isinstance(anchor, dict):
        return
    try:
        data = {}
        if LOCAL_CFG.exists():
            data = json.loads(LOCAL_CFG.read_text(encoding="utf-8"))
        elif (DIR / "config.json").exists():
            data = json.loads((DIR / "config.json").read_text(encoding="utf-8"))
        data["hud_pos"] = anchor
        LOCAL_CFG.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def hud_url(cfg: dict) -> str:
    base = cfg.get("server_url", "").strip().rstrip("/")
    if not base.startswith(("http://", "https://")):
        base = "https://" + base
    dev = f"desktop-{socket.gethostname().lower()}"[:60]
    return f"{base}/hud#t={cfg.get('server_token', '').strip()}&d={dev}"


class Api:
    """Funzioni che la pagina dell'HUD può chiamare (window.pywebview.api)."""

    def __init__(self, logical_w=1920, logical_h=1032, base_scale=1.0, initial_anchor=None):
        # Prefisso _ obbligatorio in pywebview 6+: evita la serializzazione di win.native su thread secondario.
        self._win = None
        self._logical_w = logical_w
        self._logical_h = logical_h
        self._base_scale = base_scale
        self._anchor = initial_anchor if isinstance(initial_anchor, dict) else None
        self._dragging = False
        self._last_css_w = INIT_CSS_SIZE
        self._last_css_h = INIT_CSS_SIZE
        self._last_dpr = base_scale

    def get_side(self) -> str:
        return "left" if (self._anchor and self._anchor.get("side") == "left") else "right"

    def fit(self, w, h, dpr=0):
        if not self._win or self._dragging:
            return
        css_w = max(96, min(int(w), 460))
        css_h = max(96, min(int(h), 860))
        self._last_css_w = css_w
        self._last_css_h = css_h
        if dpr and float(dpr) > 0:
            self._last_dpr = float(dpr)

        if os.name == "nt" and getattr(self._win, "native", None) is not None:
            try:
                import clr
                clr.AddReference("System.Drawing")
                clr.AddReference("System.Windows.Forms")
                from System import Action
                from System.Drawing import Point
                import System.Windows.Forms as WinForms

                def _set_bounds():
                    form = self._win.native
                    scale = float(dpr) if dpr and float(dpr) > 0 else (getattr(form, "DeviceDpi", 96) / 96.0 or self._base_scale)
                    margin_px = int(round(MARGIN * scale))
                    anc = self._anchor
                    if anc:
                        ref_x = int(anc.get("x") if anc.get("side") == "left" else anc.get("right", 0) - 50)
                        ref_y = int(anc.get("y", 0))
                        wa = WinForms.Screen.FromPoint(Point(ref_x, ref_y)).WorkingArea
                        pw = min(max(96, int(math.ceil(css_w * scale))), max(200, wa.Width - 12))
                        ph = min(max(96, int(math.ceil(css_h * scale))), max(200, wa.Height - 12))
                        if anc.get("side") == "left":
                            px = max(wa.Left + 4, min(int(anc.get("x", wa.Left + margin_px)), wa.Right - pw - 4))
                        else:
                            px = max(wa.Left + 4, min(int(anc.get("right", wa.Right - margin_px)) - pw, wa.Right - pw - 4))
                        py = int(anc.get("y", wa.Bottom - ph - margin_px))
                        # Se una scheda alta arriva vicino alla taskbar, sale quanto basta e torna giù quando si chiude
                        if py + ph > wa.Bottom - 6:
                            py = max(wa.Top + 6, wa.Bottom - ph - 6)
                        py = max(wa.Top + 4, py)
                    else:
                        wa = WinForms.Screen.FromControl(form).WorkingArea
                        pw = min(max(96, int(math.ceil(css_w * scale))), max(200, wa.Width - margin_px * 2))
                        ph = min(max(96, int(math.ceil(css_h * scale))), max(200, wa.Height - margin_px * 2))
                        px = max(wa.Left + margin_px, wa.Right - pw - margin_px)
                        py = max(wa.Top + margin_px, wa.Bottom - ph - margin_px)
                    form.SetBounds(px, py, pw, ph)

                if self._win.native.InvokeRequired:
                    self._win.native.Invoke(Action(_set_bounds))
                else:
                    _set_bounds()
                return
            except Exception:
                pass
        # Fallback multipiattaforma
        x = max(MARGIN, self._logical_w - css_w - MARGIN)
        y = max(MARGIN, self._logical_h - css_h - MARGIN)
        try:
            self._win.resize(css_w, css_h)
            self._win.move(x, y)
        except Exception:
            pass

    def start_drag(self):
        """Trascinamento nativo fluido a 120 Hz tramite coordinate reali del cursore OS (funziona anche su più monitor)."""
        if os.name != "nt" or not self._win or self._dragging or getattr(self._win, "native", None) is None:
            return
        self._dragging = True

        def _loop():
            try:
                import ctypes
                from ctypes import wintypes
                import clr
                clr.AddReference("System.Drawing")
                clr.AddReference("System.Windows.Forms")
                from System import Action
                from System.Drawing import Point
                import System.Windows.Forms as WinForms

                user32 = ctypes.windll.user32
                pt0 = wintypes.POINT()
                user32.GetCursorPos(ctypes.byref(pt0))

                st = {}
                done_init = threading.Event()

                def _read():
                    form = self._win.native
                    st["hwnd"] = int(form.Handle.ToInt64())
                    st["x0"] = int(form.Left)
                    st["y0"] = int(form.Top)
                    st["w"] = int(form.Width)
                    st["h"] = int(form.Height)
                    st["scale"] = getattr(form, "DeviceDpi", 96) / 96.0 or self._last_dpr or 1.0
                    done_init.set()

                if self._win.native.InvokeRequired:
                    self._win.native.Invoke(Action(_read))
                else:
                    _read()
                done_init.wait(timeout=0.5)
                hwnd = st.get("hwnd", 0)
                if not hwnd:
                    return

                nx, ny = st["x0"], st["y0"]
                pt = wintypes.POINT()
                # Segue il cursore finché il tasto sinistro del mouse (VK_LBUTTON = 0x01) resta premuto
                while user32.GetAsyncKeyState(0x01) & 0x8000:
                    user32.GetCursorPos(ctypes.byref(pt))
                    tx = st["x0"] + (pt.x - pt0.x)
                    ty = st["y0"] + (pt.y - pt0.y)
                    if tx != nx or ty != ny:
                        nx, ny = tx, ty
                        # SWP_NOSIZE (0x0001) | SWP_NOZORDER (0x0004) | SWP_NOACTIVATE (0x0010) = 0x0015
                        user32.SetWindowPos(ctypes.c_void_p(hwnd), None, nx, ny, 0, 0, 0x0015)
                    time.sleep(0.008)

                # Al rilascio: calcola il lato dello schermo (left/right) rispetto al centro del nucleo e salva l'ancoraggio
                orb_px = max(72, int(round(INIT_CSS_SIZE * st["scale"])))
                was_left = bool(self._anchor and self._anchor.get("side") == "left")
                orb_cx = (nx + orb_px // 2) if was_left else (nx + st["w"] - orb_px // 2)
                orb_cy = ny + orb_px // 2

                def _finalize():
                    form = self._win.native
                    form.Location = Point(nx, ny)
                    wa = WinForms.Screen.FromPoint(Point(orb_cx, orb_cy)).WorkingArea
                    is_left = orb_cx < (wa.Left + wa.Width // 2)
                    clamped_y = max(wa.Top + 4, min(ny, wa.Bottom - orb_px - 4))
                    if is_left:
                        clamped_x = max(wa.Left + 4, min(orb_cx - orb_px // 2, wa.Right - orb_px - 4))
                        self._anchor = {"side": "left", "x": int(clamped_x), "y": int(clamped_y)}
                    else:
                        clamped_r = max(wa.Left + orb_px + 4, min(orb_cx + orb_px // 2, wa.Right - 4))
                        self._anchor = {"side": "right", "right": int(clamped_r), "y": int(clamped_y)}

                if self._win.native.InvokeRequired:
                    self._win.native.Invoke(Action(_finalize))
                else:
                    _finalize()

                if self._anchor:
                    save_hud_anchor(self._anchor)
                    side = self._anchor.get("side", "right")
                    try:
                        self._win.evaluate_js(f"window.hud && (window.hud.setSide('{side}'), window.hud.dragDone())")
                    except Exception:
                        pass
            except Exception:
                pass
            finally:
                self._dragging = False
                self.fit(self._last_css_w, self._last_css_h, self._last_dpr)

        threading.Thread(target=_loop, daemon=True).start()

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
    os.environ.setdefault("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "--autoplay-policy=no-user-gesture-required")
    _, _, work_right, work_bottom = _work_area()
    scale = _dpi_scale()
    logical_w = max(640, int(work_right / scale))
    logical_h = max(480, int(work_bottom / scale))
    import webview

    api = Api(logical_w=logical_w, logical_h=logical_h, base_scale=scale, initial_anchor=cfg.get("hud_pos"))
    win = webview.create_window(
        "Kestra HUD", hud_url(cfg), js_api=api,
        width=INIT_CSS_SIZE, height=INIT_CSS_SIZE, min_size=(60, 60),
        x=max(MARGIN, logical_w - INIT_CSS_SIZE - MARGIN),
        y=max(MARGIN, logical_h - INIT_CSS_SIZE - MARGIN),
        frameless=True, easy_drag=False, on_top=True, transparent=True, resizable=False,
        background_color="#010203",
    )
    api._win = win

    def _apply_transparency():
        if os.name != "nt":
            return
        try:
            import clr
            clr.AddReference("System.Drawing")
            clr.AddReference("System.Windows.Forms")
            from System.Drawing import Color
            from System import Action

            def _set():
                form = win.native
                key = Color.FromArgb(1, 2, 3)
                form.BackColor = key
                form.TransparencyKey = key
                try:
                    for ctrl in form.Controls:
                        if hasattr(ctrl, "DefaultBackgroundColor"):
                            ctrl.DefaultBackgroundColor = Color.Transparent
                except Exception:
                    pass
                try:
                    _strip_win11_border(int(form.Handle.ToInt64()))
                except Exception:
                    pass
                api.fit(api._last_css_w, api._last_css_h, api._last_dpr)

            if getattr(win, "native", None) is not None:
                if win.native.InvokeRequired:
                    win.native.Invoke(Action(_set))
                else:
                    _set()
        except Exception:
            api.fit(api._last_css_w, api._last_css_h, api._last_dpr)

    win.events.shown += _apply_transparency
    win.events.loaded += _apply_transparency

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
