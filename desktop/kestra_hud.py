#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
HUD di Kestra sul PC, sempre sopra le altre finestre.

Perché è fatto così (23/11/2026): WebView2 dentro pywebview su Windows non sa essere trasparente. Con
TransparencyKey e finestra "layered" il riquadro attorno al logo restava grigio (#202020) e la pagina si
congelava sul primo fotogramma (logo fermo). Quindi:
- il logo animato a riposo è una finestrella Tk nativa: colore chiave trasparente vero (-transparentcolor),
  disegnata con la stessa geometria del simbolo di Kestra e degli anelli che girano a scatti; si trascina
  ovunque col mouse e la posizione resta salvata in config.local.json;
- le finestrelle (risposte, grafici, video, mini-lettore, barra per scrivere) sono la pagina /hud in una
  finestra pywebview scura e opaca accanto al logo, che compare solo quando c'è qualcosa da mostrare.
Clic sul logo o Ctrl+Spazio: barra per scriverle.
"""

import json
import math
import os
import random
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
    # embed=1: la pagina mostra solo le finestrelle (il logo lo disegna questo programma, vedi Orb)
    return f"{base}/hud#t={cfg.get('server_token', '').strip()}&d={dev}&embed=1"


ORB_CSS = 92          # lato del logo in pixel logici (a 100% di scala)
KEY = "#010203"
STATE_FILE = DIR / "hud_state.json"  # scritto dall'ascolto del PC (jarvis_desktop.hud_state)       # colore chiave: diventa trasparente vero (Tk -transparentcolor)
NEON, VIOLA, LILLA = "#39ff14", "#a855f7", "#c084fc"
DISC = "#04060a"  # disco scuro dietro il logo: le sfumature "trasparenti" si fanno mescolando verso lui


def _shade(col: str, f: float, bg: str = DISC) -> str:
    """Colore col al f (0..1) sopra lo sfondo bg: Tk non ha trasparenza, così una scia può sfumare."""
    f = max(0.0, min(1.0, f))
    a = [int(col[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(bg[i:i + 2], 16) for i in (1, 3, 5)]
    return "#%02x%02x%02x" % tuple(int(b[i] + (a[i] - b[i]) * f) for i in range(3))


class Orb:
    """Logo animato di Kestra in una finestrella Tk nativa, trasparente attorno, sempre sopra, trascinabile.

    Gira in un thread suo (pywebview tiene il thread principale): tutte le chiamate Tk restano in quel thread.
    """

    def __init__(self, api: "Api", scale: float, anchor):
        self.api = api
        self.scale = max(1.0, float(scale or 1.0))
        self.size = int(round(ORB_CSS * self.scale))
        self.anchor = anchor if isinstance(anchor, dict) else None
        self.state = "WAITING"      # dalla pagina (domanda scritta)
        self.voice = "WAITING"      # dall'ascolto del microfono (hud_state.json)
        self._voice_check = 0.0
        self.pos = (0, 0)          # angolo in alto a sinistra, pixel fisici
        self.root = None
        self.ready = threading.Event()
        self._press = None
        self._calls = []           # richieste da altri thread (eseguite nel thread Tk)
        self._lock = threading.Lock()
        # vita organica: voce con sillabe e pause, onde, scintille tra gli anelli
        self._last = time.time()
        self._voice = 0.0
        self._voice_to = 0.0
        self._voice_next = 0.0
        self._ripples = []         # [frazione 0..1, esce (True) o entra (False), forza]
        self._sparks = []          # [anello, angolo, velocità, vita, durata, colore]
        self._amt = {"LISTENING": 0.0, "THINKING": 0.0, "SPEAKING": 0.0}

    # ── da altri thread ──
    def call(self, fn) -> None:
        with self._lock:
            self._calls.append(fn)

    def set_state(self, s: str) -> None:
        self.state = str(s or "WAITING").upper()

    # ── thread Tk ──
    def run(self) -> None:
        import tkinter as tk
        root = tk.Tk()
        self.root = root
        root.overrideredirect(True)
        root.configure(bg=KEY)
        try:
            root.attributes("-transparentcolor", KEY)
        except Exception:
            pass  # fuori da Windows: resta un quadratino scuro, va bene per le prove
        root.attributes("-topmost", True)
        self.canvas = tk.Canvas(root, width=self.size, height=self.size, bg=KEY, highlightthickness=0, bd=0, cursor="fleur")
        self.canvas.pack()
        sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
        self.sw = sw  # letto anche da altri thread: niente chiamate Tk fuori dal thread Tk
        l, t, r, b = _work_area()
        if r <= l or b <= t:
            l, t, r, b = 0, 0, sw, sh - 40
        m = int(MARGIN * self.scale)
        x, y = r - self.size - m, b - self.size - m
        a = self.anchor
        if a:
            try:
                x = int(a["x"]) if a.get("side") == "left" else int(a.get("right", r - m)) - self.size
                y = int(a.get("y", y))
            except Exception:
                pass
        # dentro lo schermo virtuale (più monitor) anche se la posizione salvata viene da un altro schermo
        vx, vy = root.winfo_vrootx(), root.winfo_vrooty()
        vw, vh = max(root.winfo_vrootwidth(), sw), max(root.winfo_vrootheight(), sh)
        x = max(vx, min(x, vx + vw - self.size))
        y = max(vy, min(y, vy + vh - self.size))
        self._move(x, y)
        self.canvas.bind("<ButtonPress-1>", self._on_press)
        self.canvas.bind("<B1-Motion>", self._on_motion)
        self.canvas.bind("<ButtonRelease-1>", self._on_release)
        self.canvas.bind("<Button-3>", lambda e: self.api.toggle_panel())
        self.ready.set()
        self._tick()
        root.mainloop()

    def _move(self, x: int, y: int) -> None:
        self.pos = (int(x), int(y))
        self.root.geometry(f"{self.size}x{self.size}+{int(x)}+{int(y)}")

    def side(self) -> str:
        return "left" if self.pos[0] + self.size / 2 < getattr(self, "sw", 1920) / 2 else "right"

    def _on_press(self, e) -> None:
        self._press = (e.x_root, e.y_root, self.pos[0], self.pos[1], False)

    def _on_motion(self, e) -> None:
        if not self._press:
            return
        x0, y0, px, py, moved = self._press
        dx, dy = e.x_root - x0, e.y_root - y0
        if not moved and abs(dx) + abs(dy) < 5:
            return
        self._press = (x0, y0, px, py, True)
        self._move(px + dx, py + dy)
        self.api.follow()

    def _on_release(self, e) -> None:
        p, self._press = self._press, None
        if not p:
            return
        if not p[4]:
            self.api.ask()  # clic senza trascinare: barra per scrivere
            return
        x, y = self.pos
        if self.side() == "left":
            self.anchor = {"side": "left", "x": x, "y": y}
        else:
            self.anchor = {"side": "right", "right": x + self.size, "y": y}
        save_hud_anchor(self.anchor)
        self.api.follow(final=True)

    def _read_voice(self) -> None:
        now = time.time()
        if now - self._voice_check < 0.15:
            return
        self._voice_check = now
        try:
            d = json.loads(STATE_FILE.read_text(encoding="utf-8"))
            s, at = str(d.get("s", "WAITING")).upper(), float(d.get("at", 0))
            # uno stato vecchio (ascolto spento a metà) non resta acceso per sempre
            self.voice = s if now - at < (90 if s in ("THINKING", "SPEAKING") else 20) else "WAITING"
        except Exception:
            self.voice = "WAITING"

    def current(self) -> str:
        return self.voice if self.voice != "WAITING" else self.state

    def _os_on(self) -> bool:
        """Kestra OS acceso su questo PC? Lì la sfera c'è già al centro: il logo dell'HUD si toglie di mezzo (Alessio,
        24/11/2026: copriva l'angolo in alto a destra del desktop). Controllo una volta ogni 5 secondi."""
        now = time.time()
        if now - getattr(self, "_os_at", 0) > 5:
            self._os_at = now
            try:
                with socket.create_connection(("127.0.0.1", 47840), timeout=0.2):
                    self._os = True
            except OSError:
                self._os = False
        return getattr(self, "_os", False)

    def _tick(self) -> None:
        hide = self._os_on()
        if hide != getattr(self, "_hidden", False):
            self._hidden = hide
            try:
                self.root.withdraw() if hide else self.root.deiconify()
            except Exception:
                pass
        if hide:  # niente disegno né topmost mentre è nascosto: 0% CPU
            with self._lock:
                calls, self._calls = self._calls, []
            for fn in calls:
                try:
                    fn()
                except Exception:
                    pass
            self.root.after(1000, self._tick)
            return
        self._read_voice()
        with self._lock:
            calls, self._calls = self._calls, []
        for fn in calls:
            try:
                fn()
            except Exception:
                pass
        try:
            now = time.time()
            if now - getattr(self, "_topmost_at", 0.0) >= 2.0:
                self._topmost_at = now
                self.root.attributes("-topmost", True)
            self._draw()
        except Exception:
            pass
        # Frequenza adattiva: 25 fps quando ascolta/pensa/parla, 10 fps a riposo (~60% CPU in meno)
        busy = self.current() in ("THINKING", "LISTENING", "SPEAKING")
        self.root.after(40 if busy else 100, self._tick)

    def _draw(self) -> None:
        """Stessa grafica del logo di Kestra Desktop e dell'overlay: celle curve che girano a scatti + simbolo."""
        c = self.canvas
        c.delete("all")
        k = self.size / 180.0
        cx = cy = self.size / 2.0
        st = self.current()
        now = time.time()
        busy = st in ("THINKING", "LISTENING", "SPEAKING")
        # velocità degli anelli: fermi quasi a riposo, veloci quando pensa
        t = now * {"THINKING": 2.4, "SPEAKING": 1.2, "LISTENING": 0.9}.get(st, 0.15 if st == "SLEEP" else 0.6)
        dt = max(0.0, min(0.1, now - self._last))
        self._last = now
        amt = self._amt
        for key in amt:
            amt[key] += ((1.0 if st == key else 0.0) - amt[key]) * min(1.0, dt * 4)
        # voce: sillabe e pause verosimili, così il logo "parla" e non pulsa a metronomo
        if st == "SPEAKING" and now >= self._voice_next:
            pause = random.random() < 0.16
            self._voice_to = random.random() * 0.12 if pause else 0.45 + random.random() * 0.55
            self._voice_next = now + (0.18 + random.random() * 0.3 if pause else 0.07 + random.random() * 0.13)
            if not pause and self._voice_to > 0.75 and len(self._ripples) < 4:
                self._ripples.append([0.0, True, self._voice_to])
        elif st != "SPEAKING":
            self._voice_to = 0.0
        rate = 28 if self._voice_to > self._voice else 11
        self._voice += (self._voice_to - self._voice) * min(1.0, dt * rate)
        voice = self._voice
        if amt["LISTENING"] > 0.5 and sum(1 for r in self._ripples if not r[1]) < 2 and random.random() < dt * 1.6:
            self._ripples.append([0.0, False, 0.9])

        def stepped(val, step_deg=22):
            i = math.floor(val)
            f = val - i
            m = (f / 0.35) ** 2 * (3 - 2 * (f / 0.35)) if f < 0.35 else 1.0
            return (i + m) * step_deg

        # disco scuro dietro (pieno, così il colore chiave non "buca" il logo); il bordo respira piano
        rim = _shade(NEON, 0.28 + 0.14 * math.sin(now * 1.4) + 0.3 * amt["LISTENING"] + 0.4 * voice)
        c.create_oval(cx - 86 * k, cy - 86 * k, cx + 86 * k, cy + 86 * k, fill=DISC, outline=rim, width=max(1, k))
        # onde: escono dal simbolo con la voce, entrano verso il simbolo quando ascolta (sotto gli anelli)
        alive = []
        for rp in self._ripples:
            rp[0] += dt * (0.9 if rp[1] else 0.8)
            if rp[0] >= 1:
                continue
            alive.append(rp)
            f = rp[0] if rp[1] else 1 - rp[0]
            rr = (30 + f * 54) * k
            strength = (1 - rp[0] if rp[1] else rp[0]) * rp[2]
            c.create_oval(cx - rr, cy - rr, cx + rr, cy + rr, outline=_shade(NEON if rp[1] else LILLA, 0.25 + strength * 0.6), width=max(1, 2.2 * k * strength + 0.5))
        self._ripples = alive
        rings = [
            (36, 48, [(15, 70, 2), (125, 85, 2), (245, 75, 1)], 1.0, 1),
            (54, 68, [(40, 80, 3), (170, 90, 2), (290, 55, 2)], 1.35, -1),
            (73, 84, [(0, 65, 2), (110, 75, 2), (220, 85, 3)], 0.85, 1),
        ]
        speak = st == "SPEAKING"
        for idx_r, (r_in, r_out, arcs, mult, d) in enumerate(rings):
            rot = stepped(t * mult, 20) * d + 3 * math.sin(now * 0.6 + idx_r)
            # ogni anello respira un attimo dopo quello più interno: un'onda lenta verso fuori
            swell = 1 + math.sin(now * (1.3 + 1.5 * amt["LISTENING"]) - idx_r * 0.9) * (0.025 + 0.02 * amt["LISTENING"])
            swell += voice * amt["SPEAKING"] * 0.05 * math.sin(now * 9 - idx_r * 1.2)
            r_in, r_out = r_in * k * swell, r_out * k * swell
            r_mid = (r_in + r_out) / 2
            col = NEON if (idx_r % 2 == 0 or st in ("SPEAKING", "LISTENING")) else VIOLA
            fill_c = "#061a06" if idx_r % 2 == 0 else "#160628"
            for start, span, kids in arcs:
                a0 = math.radians(start + rot)
                a1 = math.radians(start + span + rot)
                pts = []
                for j in range(11):
                    ang = a0 + (a1 - a0) * j / 10
                    pts += [cx + math.cos(ang) * r_out, cy + math.sin(ang) * r_out]
                for j in range(10, -1, -1):
                    ang = a0 + (a1 - a0) * j / 10
                    pts += [cx + math.cos(ang) * r_in, cy + math.sin(ang) * r_in]
                c.create_polygon(pts, outline=col, fill=fill_c, width=max(1, 1.4 * k))
                for j in range(kids):
                    ka = a0 + (a1 - a0) * ((j + 1) / (kids + 1))
                    kx, ky = cx + math.cos(ka) * r_mid, cy + math.sin(ka) * r_mid
                    q = max(1.5, 3 * k)
                    c.create_rectangle(kx - q, ky - q, kx + q, ky + q, outline=NEON, fill="#4c1d95")
        # scintille con la coda negli spazi tra gli anelli: poche a riposo, tante quando pensa
        if len(self._sparks) < 10 and random.random() < dt * (1.2 + 8 * amt["THINKING"] + 3 * amt["SPEAKING"]):
            lane = random.randrange(3)
            self._sparks.append([lane, random.random() * 6.3, (-1 if lane % 2 else 1) * (1.4 + random.random() * 1.6),
                                 0.0, 0.7 + random.random() * 0.9, NEON if random.random() < 0.6 else LILLA])
        keep = []
        for sp in self._sparks:
            sp[3] += dt
            if sp[3] >= sp[4]:
                continue
            keep.append(sp)
            sp[1] += sp[2] * dt * (1 + 0.8 * amt["THINKING"])
            lr = (51, 70.5, 32)[sp[0]] * k  # negli spazi tra gli anelli
            fade = math.sin(math.pi * sp[3] / sp[4])
            for j in range(5, -1, -1):
                a = sp[1] - sp[2] * j * 0.035
                q = max(0.8, (2.4 - j * 0.3) * k)
                x, y = cx + math.cos(a) * lr, cy + math.sin(a) * lr
                c.create_oval(x - q, y - q, x + q, y + q, fill=_shade(sp[5], fade * (1 - j / 6)), outline="")
        self._sparks = keep
        if st == "LISTENING":
            # ascolta: onde verdi che partono dal simbolo e si allargano sopra gli anelli, come un radar
            for ph in (0.0, 0.5):
                f = ((now * 0.8) + ph) % 1.0
                rr = (30 + f * 58) * k
                shade = ["#39ff14", "#39ff14", "#2fd010", "#24a10c", "#1a7309"][min(4, int(f * 5))]
                c.create_oval(cx - rr, cy - rr, cx + rr, cy + rr, outline=shade, width=max(1, 3 * k * (1 - f) + 0.6))
        glow = NEON if st in ("LISTENING", "SPEAKING") else VIOLA
        core = 26
        if speak:
            # parla: barre del suono attorno al simbolo che si muovono con la voce (finta, ma viva)
            for j in range(24):
                ang = j / 24 * 2 * math.pi
                amp = (0.25 + 0.75 * voice) * (0.45 + 0.55 * abs(math.sin(now * 9 + j * 1.7) * math.sin(now * 4.3 + j * 0.6)))
                r0, r1 = 29 * k, (31 + amp * 10) * k
                c.create_line(cx + math.cos(ang) * r0, cy + math.sin(ang) * r0, cx + math.cos(ang) * r1, cy + math.sin(ang) * r1,
                              fill=NEON if j % 2 == 0 else LILLA, width=max(1, 2 * k))
            core = 25 + 3 * voice
        elif st == "THINKING":
            # pensa: un arco viola che gira veloce attorno al simbolo
            a0 = (now * 420) % 360
            c.create_arc(cx - 32 * k, cy - 32 * k, cx + 32 * k, cy + 32 * k, start=a0, extent=110, style="arc", outline=LILLA, width=max(1, 2.5 * k))
            c.create_arc(cx - 32 * k, cy - 32 * k, cx + 32 * k, cy + 32 * k, start=a0 + 180, extent=60, style="arc", outline=NEON, width=max(1, 2 * k))
            # e tre scintille su orbite inclinate, con la scia
            for o in range(3):
                rr, inc = (36 + o * 3) * k, 0.3 + o * 0.55
                for j in range(6, -1, -1):
                    a = now * (4 + o) + o * 2.1 - j * 0.12
                    q = max(0.8, (2.6 - j * 0.3) * k)
                    x, y = cx + math.cos(a) * rr, cy + math.sin(a) * rr * math.cos(inc)
                    c.create_oval(x - q, y - q, x + q, y + q, fill=_shade(VIOLA if o == 1 else NEON, 1 - j / 7), outline="")
        elif st == "LISTENING":
            core = 26 + 2.5 * (0.5 + 0.5 * math.sin(now * 5))
        else:
            core = 26 + 0.9 * math.sin(now * 1.2)  # a riposo respira piano
        c.create_oval(cx - core * k, cy - core * k, cx + core * k, cy + core * k, outline=glow, fill="#030204", width=max(1, (2.6 if busy else 2) * k))
        w = max(1, 1.7 * k)

        def ln(*pts, fill=LILLA, width=w):
            c.create_line(*[v * k + (cx if i % 2 == 0 else cy) for i, v in enumerate(pts)], fill=fill, width=width)
        # simbolo di Kestra a 3 punte (stessa geometria di jarvis_desktop.draw_hud)
        ln(-12, -3, 0, -17, 12, -3)
        ln(-12, -3, -8, 4, -8, 16)
        ln(12, -3, 8, 4, 8, 16)
        ln(-12, -3, 8, 16)
        ln(12, -3, -8, 16)
        ln(-8, 4, 0, 16, 8, 4)
        ln(-3, -10, -3, -6, fill=NEON, width=max(1, 2 * k))
        ln(3, -10, 3, -6, fill=NEON, width=max(1, 2 * k))
        ln(0, -5, 0, -1, fill=NEON, width=max(1, 2 * k))


class Api:
    """Funzioni che la pagina delle finestrelle può chiamare (window.pywebview.api)."""

    def __init__(self, base_scale=1.0):
        # Prefisso _ obbligatorio in pywebview 6+: evita la serializzazione di oggetti nativi.
        self._win = None
        self._orb = None
        self._scale = base_scale
        self._css = (0, 0)
        self._shown = True  # la finestra parte visibile (così WebView2 carica la pagina) e si nasconde al primo fit vuoto

    # ── dalla pagina ──
    def get_side(self) -> str:
        return self._orb.side() if self._orb else "right"

    def fit(self, w, h, dpr=0):
        """La pagina dice quanto spazio le serve: 0 = niente da mostrare (finestra nascosta)."""
        if dpr and float(dpr) > 0:
            self._scale = float(dpr)
        w, h = int(w or 0), int(h or 0)
        self._css = (w, h)
        self._place()

    def state(self, s):
        if self._orb:
            self._orb.set_state(s)

    def start_drag(self):
        """Trascinare dalla testata di una finestrella sposta il logo (e le finestrelle lo seguono)."""
        if os.name != "nt" or not self._orb:
            return

        def _loop():
            try:
                import ctypes
                from ctypes import wintypes
                user32 = ctypes.windll.user32
                p0 = wintypes.POINT()
                user32.GetCursorPos(ctypes.byref(p0))
                ox, oy = self._orb.pos
                pt = wintypes.POINT()
                while user32.GetAsyncKeyState(0x01) & 0x8000:
                    user32.GetCursorPos(ctypes.byref(pt))
                    nx, ny = ox + pt.x - p0.x, oy + pt.y - p0.y
                    self._orb.call(lambda nx=nx, ny=ny: self._orb._move(nx, ny))
                    self.follow()
                    time.sleep(0.016)
                orb = self._orb

                def _save():
                    x, y = orb.pos
                    orb.anchor = {"side": "left", "x": x, "y": y} if orb.side() == "left" else {"side": "right", "right": x + orb.size, "y": y}
                    save_hud_anchor(orb.anchor)
                orb.call(_save)
                time.sleep(0.1)
                self.follow(final=True)
                self._js("window.hud && window.hud.dragDone()")
            except Exception:
                pass

        threading.Thread(target=_loop, daemon=True).start()

    def open(self, url):
        if str(url).startswith("https://"):
            webbrowser.open(url)

    # ── dal logo / tasti ──
    def ask(self):
        self._show(True)
        self._js("window.hud && window.hud.ask()")

    def toggle_panel(self):
        if self._shown:
            self._js("window.hud && window.hud.closeAll && window.hud.closeAll()")
        else:
            self.ask()

    def follow(self, final=False):
        if final and self._orb:
            self._js(f"window.hud && window.hud.setSide('{self._orb.side()}')")
        self._place()

    # ── interni ──
    def _js(self, code: str) -> None:
        try:
            if self._win:
                self._win.evaluate_js(code)
        except Exception:
            pass

    def _show(self, on: bool) -> None:
        if not self._win or on == self._shown:
            return
        self._shown = on
        try:
            self._win.show() if on else self._win.hide()
        except Exception:
            pass

    def _place(self) -> None:
        """Finestrelle accanto al logo, verso il centro dello schermo, allineate in basso al logo e dentro lo schermo."""
        w, h = self._css
        if not self._win or not self._orb:
            return
        if w <= 0 or h <= 0:
            self._show(False)
            return
        s = self._scale or 1.0
        pw, ph = int(math.ceil(w * s)), int(math.ceil(h * s))
        ox, oy = self._orb.pos
        size = self._orb.size
        gap = int(6 * s)
        l, t, r, b = _work_area()
        if self._orb.side() == "left":
            px = ox + size + gap
        else:
            px = ox - pw - gap
        py = oy + size - ph
        # dentro l'area utile (se il logo è su un altro monitor si usa quello dove sta il logo, via WinForms)
        if os.name == "nt" and getattr(self._win, "native", None) is not None:
            try:
                import clr
                clr.AddReference("System.Drawing")
                clr.AddReference("System.Windows.Forms")
                from System.Drawing import Point
                import System.Windows.Forms as WinForms
                wa = WinForms.Screen.FromPoint(Point(ox + size // 2, oy + size // 2)).WorkingArea
                l, t, r, b = wa.Left, wa.Top, wa.Right, wa.Bottom
            except Exception:
                pass
        ph = min(ph, b - t - 8)
        px = max(l + 4, min(px, r - pw - 4))
        py = max(t + 4, min(py, b - ph - 4))
        if os.name == "nt" and getattr(self._win, "native", None) is not None:
            try:
                from System import Action
                form = self._win.native

                def _set():
                    form.SetBounds(px, py, pw, ph)
                if form.InvokeRequired:
                    form.Invoke(Action(_set))
                else:
                    _set()
                self._show(True)
                return
            except Exception:
                pass
        try:
            self._win.resize(int(pw / s), int(ph / s))
            self._win.move(int(px / s), int(py / s))
        except Exception:
            pass
        self._show(True)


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
    _work_area()  # imposta la consapevolezza DPI prima di creare le finestre (pixel fisici ovunque)
    scale = _dpi_scale()

    api = Api(base_scale=scale)
    orb = Orb(api, scale, cfg.get("hud_pos"))
    api._orb = orb
    threading.Thread(target=orb.run, daemon=True).start()
    orb.ready.wait(5)

    import webview

    # Finestrelle: pagina /hud scura e opaca (WebView2 non è trasparente su Windows), nascosta finché serve.
    win = webview.create_window(
        "Kestra HUD", hud_url(cfg), js_api=api,
        width=424, height=200, min_size=(60, 60),
        frameless=True, easy_drag=False, on_top=True, resizable=False,
        x=-2000, y=-2000,  # fuori schermo finché la pagina non dice cosa mostrare
        background_color="#030204",
    )
    api._win = win

    def _no_border():
        try:
            _strip_win11_border(int(win.native.Handle.ToInt64()))
        except Exception:
            pass
    win.events.shown += _no_border

    def hotkey():
        try:
            import keyboard  # facoltativo
            keyboard.add_hotkey("ctrl+space", api.ask)
        except Exception:
            pass

    webview.start(hotkey, private_mode=False)


if __name__ == "__main__":
    if "--check" in sys.argv:
        print(hud_url({"server_url": "esempio.workers.dev", "server_token": "x"}))
    elif "--orb" in sys.argv:
        # prova del solo logo, senza pywebview
        class _A:
            def __getattr__(self, n):
                return lambda *a, **k: None
        o = Orb(_A(), _dpi_scale(), None)
        o.run()
    else:
        main()
