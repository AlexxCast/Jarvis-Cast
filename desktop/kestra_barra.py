#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Barra Start nativa di Kestra OS (25/11/2026).

Copre completamente la barra delle applicazioni di Windows (nascosta da kestra_os.py con WorkArea riservata)
restando sempre in primo piano sopra le finestre massimizzate, senza mai rubare il fuoco e senza comparire
in Alt+Tab.

Perché Tkinter in un processo leggero a parte (invece di un secondo WebView2):
- ~10 MB di RAM e 0% GPU (un secondo WebView2 ne consumerebbe 150-300 MB);
- nessun conflitto di thread con l'ologramma Tk;
- avvio istantaneo e zero lag sul desktop.
"""

import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(DIR))
import kestra_finestre as fin  # noqa: E402

PORT = 47840
BAR_HEIGHT = 44  # altezza fisica (scalata con DPI su schermi HiDPI)

# Bio-Taskbar AetherOS / Kestra Bio-Sphere: 65% violaceo crepuscolare (#160B29-#34125C) + 35% verde bio-sintetico (#236B4D / #62F0C8)
BG = "#140A26"
BG_PANEL = "#1C0E38"
BG_BTN = "#251447"
BG_BTN_HOVER = "#34125C"
BG_ACTIVE = "#163B30"
BORDER = "#6A4FA3"
NEON = "#62F0C8"
VIOLA = "#B88FF7"
LILLA = "#DCD0F8"
TEXT = "#F4F1FC"
MUTED = "#9D8ABF"
DANGER = "#FB7185"

VOICE_STYLE = {
    "LISTENING": ("● ASCOLTA", "#62F0C8", "#163B30"),
    "THINKING": ("◈ PENSA", LILLA, "#2B1652"),
    "SPEAKING": ("◉ PARLA", NEON, "#193F35"),
    "WAITING": ("◆ PRONTO", MUTED, BG_BTN),
    "OFF": ("○ MUTO", "#7A6A9B", BG_BTN),
    "SLEEP": ("☾ DORME", "#9D8ABF", BG_BTN),
}


def sonno_al_demone(action: str = "toggle") -> None:
    """Pulsante ☾/☀: lo dice al demone di Kestra Desktop (socket 127.0.0.1:47621), che addormenta o sveglia
    l'ascolto sul PC e avvisa il server, così vale anche per il telefono (jarvis_desktop.sonno_comando)."""
    import socket
    try:
        with socket.create_connection(("127.0.0.1", 47621), timeout=0.6) as s:
            s.settimeout(3)
            s.sendall(f"sonno:{action}\n".encode("utf-8"))
            s.recv(256)
    except Exception:
        pass


def sonno_attivo() -> bool:
    return (DIR / "kestra_dorme.flag").exists()


def bar_height_px() -> int:
    """Altezza della barra in pixel fisici coerente con il DPI di Windows."""
    if os.name != "nt":
        return BAR_HEIGHT
    try:
        import ctypes
        dpi = ctypes.windll.user32.GetDpiForSystem()
        if dpi >= 96:
            return max(38, int(round(BAR_HEIGHT * (dpi / 96.0))))
    except Exception:
        pass
    return BAR_HEIGHT


def _http_json(path: str, payload: dict = None, timeout: float = 1.2):
    url = f"http://127.0.0.1:{PORT}{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data is not None else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _font_name() -> str:
    return "Cascadia Code" if os.name == "nt" else "DejaVu Sans Mono"


def _round_win11(hwnd: int) -> None:
    """Angoli arrotondati nativi su Windows 11 (DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_ROUND)."""
    if os.name != "nt" or not hwnd:
        return
    try:
        import ctypes
        val = ctypes.c_int(2)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, 33, ctypes.byref(val), ctypes.sizeof(val))
    except Exception:
        pass


def _blend(c1: str, c2: str, t: float) -> str:
    """Sfuma due colori esadecimali (#rrggbb) per creare il riflesso lucido Liquid Glass."""
    try:
        a = tuple(int(c1.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4))
        b = tuple(int(c2.lstrip("#")[i:i + 2], 16) for i in (0, 2, 4))
        r = tuple(max(0, min(255, int(round(a[i] + (b[i] - a[i]) * t)))) for i in range(3))
        return f"#{r[0]:02x}{r[1]:02x}{r[2]:02x}"
    except Exception:
        return c1


class PillButton:
    """Pulsante a capsula arrotondata in stile Liquid Glass (puro Tkinter Canvas, 0% GPU)."""

    def __init__(self, parent, text="", command=None, right_command=None, close_command=None,
                 bg=BG_BTN, fg=TEXT, border=BORDER,
                 hover_bg=BG_BTN_HOVER, hover_fg=NEON, hover_border=NEON,
                 font=None, height=30, padx=13, radius=13, parent_bg=BG, gloss=0.18, max_width=0):
        import tkinter as tk
        import tkinter.font as tkfont
        self.tk = tk
        self._text = text
        self._command = command
        self._right_command = right_command
        self._close_command = close_command
        self._bg = bg
        self._fg = fg
        self._border = border
        self._hover_bg = hover_bg
        self._hover_fg = hover_fg
        self._hover_border = hover_border
        self._font = font or (_font_name(), 8)
        self._tfont = tkfont.Font(family=self._font[0], size=self._font[1],
                                  weight=self._font[2] if len(self._font) > 2 else "normal")
        self._h = height
        self._padx = padx
        self._r = min(radius, height // 2)
        self._gloss = gloss
        self._max_w = int(max_width or 0)
        self._hover = False
        self._hover_x = False
        self.canvas = tk.Canvas(
            parent, height=height, width=self._calc_w(), bg=parent_bg,
            bd=0, highlightthickness=0, cursor="hand2" if (command or close_command) else ""
        )
        if command or close_command:
            self.canvas.bind("<Enter>", self._on_enter)
            self.canvas.bind("<Leave>", self._on_leave)
            self.canvas.bind("<Button-1>", self._on_click)
        if close_command:
            self.canvas.bind("<Motion>", self._on_motion)
        if right_command:
            self.canvas.bind("<Button-3>", lambda _e: self._right_command())
        self._draw()

    def _fit_text(self) -> str:
        t = self._text or ""
        if not self._max_w or not t:
            return t
        extra = 22 if self._close_command else 0
        avail = max(16, self._max_w - self._padx * 2 - extra)
        if self._tfont.measure(t) <= avail:
            return t
        ell = "…"
        lo, hi = 1, len(t)
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if self._tfont.measure(t[:mid] + ell) <= avail:
                lo = mid
            else:
                hi = mid - 1
        return t[:lo].rstrip() + ell

    def _close_center_x(self, w: int) -> int:
        return w - max(12, self._r)

    def _in_close(self, x: int) -> bool:
        if not self._close_command:
            return False
        w = self._calc_w()
        return x >= w - max(22, self._r + 10)

    def _calc_w(self) -> int:
        disp = self._fit_text()
        tw = self._tfont.measure(disp) if disp else 0
        extra = 22 if self._close_command else 0
        w = max(self._h, tw + self._padx * 2 + extra)
        return min(w, self._max_w) if self._max_w else w

    def _rrect(self, x1, y1, x2, y2, r, **kw):
        r = max(1, min(r, (x2 - x1) / 2, (y2 - y1) / 2))
        pts = [
            x1 + r, y1, x2 - r, y1, x2, y1, x2, y1 + r,
            x2, y2 - r, x2, y2, x2 - r, y2, x1 + r, y2,
            x1, y2, x1, y2 - r, x1, y1 + r, x1, y1,
        ]
        return self.canvas.create_polygon(pts, smooth=True, splinesteps=18, **kw)

    def _draw(self):
        c = self.canvas
        c.delete("all")
        w, h = self._calc_w(), self._h
        c.configure(width=w)
        bg = self._hover_bg if self._hover else self._bg
        fg = self._hover_fg if (self._hover and not self._hover_x) else self._fg
        bd = (DANGER if self._hover_x else self._hover_border) if self._hover else self._border
        # Corpo arrotondato + bordo luminoso
        self._rrect(1, 1, w - 1, h - 1, self._r, fill=bg, outline=bd, width=1)
        # Riflesso superiore Liquid Glass (leggera luce nella metà alta)
        if self._gloss > 0:
            sheen = _blend(bg, "#ffffff", self._gloss)
            self._rrect(3, 2, w - 3, max(6, h // 2), max(2, self._r - 2), fill=sheen, outline="")
            rim = _blend(bd, "#ffffff", 0.45)
            c.create_line(self._r, 2, w - self._r, 2, fill=rim, width=1)
        disp = self._fit_text()
        if self._close_command:
            cx = self._close_center_x(w)
            cy = h // 2
            c.create_text(self._padx, cy, text=disp, fill=fg, font=self._font, anchor="w")
            if self._hover_x:
                c.create_oval(cx - 8, cy - 8, cx + 8, cy + 8, fill="#3b122c", outline=DANGER, width=1)
            xcol = DANGER if self._hover_x else (LILLA if self._hover else MUTED)
            c.create_text(cx, cy, text="×", fill=xcol, font=(self._font[0], self._font[1] + 2, "bold"))
        else:
            c.create_text(w // 2, h // 2, text=disp, fill=fg, font=self._font)

    def _on_enter(self, _e):
        self._hover = True
        self._draw()

    def _on_leave(self, _e):
        self._hover = False
        self._hover_x = False
        self._draw()

    def _on_motion(self, e):
        hx = self._in_close(e.x)
        if hx != self._hover_x:
            self._hover_x = hx
            self._draw()

    def _on_click(self, e):
        if self._close_command and self._in_close(e.x):
            self._close_command()
            return
        if self._command:
            self._command()

    def set(self, text=None, fg=None, bg=None, border=None):
        changed = False
        if text is not None and text != self._text:
            self._text = text
            changed = True
        if fg is not None and fg != self._fg:
            self._fg = fg
            changed = True
        if bg is not None and bg != self._bg:
            self._bg = bg
            changed = True
        if border is not None and border != self._border:
            self._border = border
            changed = True
        if changed:
            self._draw()

    def pack(self, **kw):
        self.canvas.pack(**kw)
        return self

    def winfo_rootx(self):
        return self.canvas.winfo_rootx()

    def winfo_width(self):
        return self.canvas.winfo_width()


def _capture_window_thumb(hwnd: int, max_w: int = 228, max_h: int = 124):
    """Cattura una miniatura veloce della finestra (PrintWindow) come PIL.Image, oppure None se minimizzata."""
    if os.name != "nt" or not hwnd:
        return None
    try:
        import ctypes
        from ctypes import wintypes
        from PIL import Image

        user32 = ctypes.windll.user32
        gdi32 = ctypes.windll.gdi32
        if user32.IsIconic(hwnd):
            return None
        r = wintypes.RECT()
        if not user32.GetWindowRect(hwnd, ctypes.byref(r)):
            return None
        w, h = r.right - r.left, r.bottom - r.top
        if w < 40 or h < 40:
            return None

        hwnd_dc = user32.GetWindowDC(hwnd)
        mfc_dc = gdi32.CreateCompatibleDC(hwnd_dc)
        bmp = gdi32.CreateCompatibleBitmap(hwnd_dc, w, h)
        old = gdi32.SelectObject(mfc_dc, bmp)
        ok = user32.PrintWindow(hwnd, mfc_dc, 2)  # PW_RENDERFULLCONTENT
        if not ok:
            ok = user32.PrintWindow(hwnd, mfc_dc, 0)

        class BITMAPINFOHEADER(ctypes.Structure):
            _fields_ = [
                ("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
                ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD),
            ]

        bmi = BITMAPINFOHEADER()
        bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.biWidth = w
        bmi.biHeight = -h  # top-down
        bmi.biPlanes = 1
        bmi.biBitCount = 32
        buf = ctypes.create_string_buffer(w * h * 4)
        bits = gdi32.GetDIBits(mfc_dc, bmp, 0, h, buf, ctypes.byref(bmi), 0)

        gdi32.SelectObject(mfc_dc, old)
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(mfc_dc)
        user32.ReleaseDC(hwnd, hwnd_dc)

        if not ok or not bits:
            return None
        img = Image.frombuffer("RGB", (w, h), buf, "raw", "BGRX", 0, 1)
        img.thumbnail((max_w, max_h), Image.Resampling.BILINEAR)
        return img
    except Exception:
        return None


def _fallback_glyph(title: str) -> str:
    t = (title or "").lower()
    for keys, glyph in (
        (("chrome", "edge", "brave", "firefox", "opera", "browser"), "🌐"),
        (("esplora file", "explorer", "cartella"), "📁"),
        (("whatsapp", "telegram", "discord", "teams", "slack", "chat"), "💬"),
        (("film", "video", "vlc", "youtube", "netflix", "prime"), "🎬"),
        (("spotify", "joytify", "music", "audio", "realtek"), "🎵"),
        (("impostazioni", "settings", "pannello"), "⚙"),
        (("github", "code", "studio", "antigravity", "powershell", "terminal", "cmd"), "⌨"),
        (("word", "excel", "powerpoint", "bloc notes", "notepad", "pdf"), "📄"),
    ):
        if any(k in t for k in keys):
            return glyph
    words = [w for w in (title or "").replace("-", " ").replace("—", " ").split() if w and w[0].isalnum()]
    if len(words) >= 2:
        return (words[0][0] + words[1][0]).upper()
    return (words[0][:2].upper() if words else "▣")


def group_windows(wins: list, active: int = 0) -> list:
    """Finestre raggruppate per app, nell'ordine in cui compaiono (Alessio 21/12: "ogni finestra e scheda viene separata
    nella barra Start... deve raggruppare in cartelle"). Chrome resta diviso per account (chiave diversa per profilo).
    [{'key', 'wins', 'active', 'rep', 'exe', 'profile', 'badge'}]; 'rep' = la finestra attiva del gruppo o la prima."""
    groups, by_key = [], {}
    for w in wins or []:
        try:
            wid = int(w.get("id") or 0)
        except Exception:
            continue
        if not wid:
            continue
        key = str(w.get("app") or "").strip().lower() or f"win:{wid}"
        g = by_key.get(key)
        if g is None:
            g = {"key": key, "wins": [], "active": False, "rep": wid, "exe": str(w.get("exe") or ""),
                 "profile": str(w.get("profile") or ""), "badge": str(w.get("badge") or "")}
            by_key[key] = g
            groups.append(g)
        g["wins"].append(w)
        if active and wid == int(active):
            g["active"], g["rep"] = True, wid
    return groups


class DragHover:
    """File trascinato sopra un'icona della barra (Alessio, 26/11/2026: "quando trascino un file sopra alle icone
    della barra Start si deve aprire, così incollo il file lì dentro"), come la barra di Windows.

    Durante il trascinamento di un file Tk non riceve eventi del mouse: si guarda ogni ~80 ms il tasto sinistro e la
    posizione del cursore. È un trascinamento che arriva da fuori se il tasto è premuto ma non è stato premuto sulla
    barra e Windows non sta spostando una finestra. Dopo HOLD_S fermo sulla stessa icona → quella finestra si apre
    (una volta sola per icona finché non lasci il tasto o esci dall'icona)."""

    HOLD_S = 0.45

    def __init__(self):
        self.key = None
        self.since = 0.0
        self.done = None

    def reset(self):
        self.key, self.since, self.done = None, 0.0, None

    def update(self, now: float, button_down: bool, pressed_here: bool, moving_window: bool, x: int, y: int,
               bar_top: int, targets) -> object:
        """targets = [(x0, x1, chiave)]. Ritorna la chiave da aprire adesso, o None."""
        if not button_down or pressed_here or moving_window or y < bar_top:
            self.reset()
            return None
        key = next((k for x0, x1, k in targets if x0 <= x < x1), None)
        if key != self.key:
            self.key, self.since = key, now
            if key != self.done:
                self.done = None
            return None
        if key is None or key == self.done or now - self.since < self.HOLD_S:
            return None
        self.done = key
        return key


class AppIconButton:
    """Pulsante compatto solo-logo Liquid Glass per le finestre aperte nella Barra Start."""

    def __init__(self, parent, title="", icon_img=None, active=False,
                 command=None, right_command=None, on_hover=None, on_leave=None,
                 height=30, width=38, parent_bg=BG, badge_img=None, count=1):
        import tkinter as tk
        self._title = title
        self._icon = icon_img
        self._badge = badge_img  # logo dell'account (Chrome), in basso a destra
        self._count = int(count or 1)  # finestre nel gruppo
        self._glyph = _fallback_glyph(title)
        self._active = active
        self._command = command
        self._right_command = right_command
        self._on_hover = on_hover
        self._on_leave = on_leave
        self._h = height
        self._w = width
        self._hover = False
        self.canvas = tk.Canvas(
            parent, height=height, width=width, bg=parent_bg,
            bd=0, highlightthickness=0, cursor="hand2"
        )
        self.canvas.bind("<Enter>", self._enter)
        self.canvas.bind("<Leave>", self._leave)
        self.canvas.bind("<Button-1>", lambda _e: self._command() if self._command else None)
        if right_command:
            self.canvas.bind("<Button-3>", lambda _e: self._right_command())
        self._draw()

    def _rrect(self, x1, y1, x2, y2, r, **kw):
        pts = [
            x1 + r, y1, x2 - r, y1, x2, y1, x2, y1 + r,
            x2, y2 - r, x2, y2, x2 - r, y2, x1 + r, y2,
            x1, y2, x1, y2 - r, x1, y1 + r, x1, y1,
        ]
        return self.canvas.create_polygon(pts, smooth=True, splinesteps=16, **kw)

    def _draw(self):
        c = self.canvas
        c.delete("all")
        w, h = self._w, self._h
        bg = (BG_ACTIVE if self._active else BG_BTN) if not self._hover else ("#1D4E40" if self._active else BG_BTN_HOVER)
        bd = NEON if (self._active or self._hover) else BORDER
        # Icona circolare orbitale in stile Bio-Taskbar
        d = min(w, h) - 2
        x0, y0 = (w - d) // 2, (h - d) // 2
        c.create_oval(x0, y0, x0 + d, y0 + d, fill=bg, outline=bd, width=1.2)
        if self._icon is not None:
            c.create_image(w // 2, h // 2 - 1, image=self._icon)
        else:
            c.create_text(w // 2, h // 2 - 1, text=self._glyph, fill=NEON if self._active else LILLA,
                          font=(_font_name(), 9, "bold"))
        if self._badge is not None:
            c.create_image(w - 8, h - 9, image=self._badge)
        if self._count > 1:
            c.create_oval(w - 13, 0, w - 1, 12, fill=NEON if self._active else "#c850c0", outline=BG)
            c.create_text(w - 7, 6, text=str(min(self._count, 9)), fill=BG, font=(_font_name(), 6, "bold"))
        # Tacca luminosa in basso: verde bio-sintetico per attiva, lavanda per aperta
        if self._active:
            c.create_line(w // 2 - 7, h - 3, w // 2 + 7, h - 3, fill=NEON, width=2, capstyle="round")
        else:
            c.create_line(w // 2 - 3, h - 3, w // 2 + 3, h - 3, fill="#c850c0", width=2, capstyle="round")

    def _enter(self, _e):
        self._hover = True
        self._draw()
        if self._on_hover:
            self._on_hover(self)

    def _leave(self, _e):
        self._hover = False
        self._draw()
        if self._on_leave:
            self._on_leave()

    def pack(self, **kw):
        self.canvas.pack(**kw)
        return self

    def winfo_rootx(self):
        return self.canvas.winfo_rootx()

    def winfo_width(self):
        return self.canvas.winfo_width()

    def set_drag_hover(self, on: bool):
        """Evidenzia l'icona mentre ci passi sopra con un file (Tk in quel momento non manda Enter/Leave)."""
        if self._hover != bool(on):
            self._hover = bool(on)
            self._draw()


class WindowPreview:
    """Anteprima flottante Liquid Glass sopra l'icona di una finestra aperta (miniatura + titolo + chiudi x)."""

    W = 252
    H = 172

    def __init__(self, bar):
        import tkinter as tk
        self.tk = tk
        self.bar = bar
        self.win = None
        self.hwnd = 0
        self.target_wid = 0
        self._show_after = None
        self._hide_after = None
        self._photo = None
        self._hovering = False

    @property
    def is_open(self) -> bool:
        return self.win is not None and bool(self.win.winfo_exists())

    def schedule_show(self, wid: int, title: str, anchor, icon_img=None):
        self._cancel_hide()
        self._cancel_show()
        if self.is_open and self.target_wid == wid:
            return
        self._show_after = self.bar.root.after(160, lambda: self.show(wid, title, anchor, icon_img))

    def schedule_hide(self):
        self._cancel_show()
        self._cancel_hide()
        self._hide_after = self.bar.root.after(240, self._maybe_close)

    def _cancel_show(self):
        if self._show_after and self.bar.root:
            try:
                self.bar.root.after_cancel(self._show_after)
            except Exception:
                pass
        self._show_after = None

    def _cancel_hide(self):
        if self._hide_after and self.bar.root:
            try:
                self.bar.root.after_cancel(self._hide_after)
            except Exception:
                pass
        self._hide_after = None

    def _maybe_close(self):
        self._hide_after = None
        if not self._hovering:
            self.close()

    def close(self):
        self._cancel_show()
        self._cancel_hide()
        self._hovering = False
        self.target_wid = 0
        self._photo = None
        if self.win is not None:
            try:
                self.win.destroy()
            except Exception:
                pass
            self.win = None
            self.hwnd = 0

    def schedule_show_group(self, group: dict, header: str, anchor, icon_img=None, delay: int = 160):
        wins = group.get("wins") or []
        if len(wins) <= 1:
            w = wins[0] if wins else {}
            return self.schedule_show(int(w.get("id") or 0), str(w.get("title") or header), anchor, icon_img)
        self._cancel_hide()
        self._cancel_show()
        key = "g:" + str(group.get("key"))
        if self.is_open and self.target_wid == key:
            return
        self._show_after = self.bar.root.after(delay, lambda: self.show_group(group, header, anchor))

    def show_group(self, group: dict, header: str, anchor):
        """Gruppo con più finestre: l'elenco, clic su una = la apre, × = la chiude (come i gruppi della barra di Windows)."""
        self._show_after = None
        self.close()
        if not self.bar.root or self.bar._stop:
            return
        tk = self.tk
        mono = _font_name()
        wins = (group.get("wins") or [])[:12]
        row_h, w_px = 26, 300
        h_px = 34 + row_h * len(wins) + 8
        sw, sh = fin.screen()
        try:
            ax = anchor.winfo_rootx() + anchor.winfo_width() // 2
        except Exception:
            ax = sw // 2
        x = max(8, min(sw - w_px - 8, ax - w_px // 2))
        y = max(8, sh - self.bar.height - h_px - 8)
        win = tk.Toplevel(self.bar.root)
        win.overrideredirect(True)
        win.configure(bg=BORDER)
        win.attributes("-topmost", True)
        try:
            win.attributes("-alpha", 0.96)
        except Exception:
            pass
        win.geometry(f"{w_px}x{h_px}+{x}+{y}")

        def _enter(_e):
            self._hovering = True
            self._cancel_hide()

        def _leave(_e):
            self._hovering = False
            self.schedule_hide()

        win.bind("<Enter>", _enter)
        win.bind("<Leave>", _leave)
        inner = tk.Frame(win, bg=BG_PANEL, padx=6, pady=6)
        inner.pack(fill="both", expand=True, padx=1, pady=1)
        tk.Label(inner, text=header[:40], bg=BG_PANEL, fg=NEON, font=(mono, 8, "bold"), anchor="w").pack(fill="x", pady=(0, 4))
        active = int(self.bar.active_hwnd or 0)
        for w in wins:
            wid = int(w.get("id") or 0)
            t = str(w.get("title") or "")
            row = tk.Frame(inner, bg=BG_ACTIVE if wid == active else BG, cursor="hand2")
            row.pack(fill="x", pady=1)
            lbl = tk.Label(row, text=(t[:38] + "…") if len(t) > 39 else t, bg=row["bg"],
                           fg=NEON if wid == active else TEXT, font=(mono, 8), anchor="w", padx=6, pady=4, cursor="hand2")
            lbl.pack(side="left", fill="x", expand=True)
            xb = tk.Label(row, text=" × ", bg=row["bg"], fg=DANGER, font=(mono, 9, "bold"), cursor="hand2")
            xb.pack(side="right")
            go = lambda _e, h=wid: (self.close(), self.bar.send_action("focus_window", {"id": h}))
            for wdg in (row, lbl):
                wdg.bind("<Button-1>", go)
                wdg.bind("<Enter>", lambda _e, r=row, l=lbl: (r.config(bg=BG_BTN_HOVER), l.config(bg=BG_BTN_HOVER)), add="+")
                wdg.bind("<Leave>", lambda _e, r=row, l=lbl, b=row["bg"]: (r.config(bg=b), l.config(bg=b)), add="+")
            xb.bind("<Button-1>", lambda _e, h=wid: (self.bar.send_action("close_window", {"id": h}), self.close()))
        win.update_idletasks()
        try:
            import ctypes
            self.hwnd = int(ctypes.windll.user32.GetParent(win.winfo_id()) or win.winfo_id())
        except Exception:
            self.hwnd = 0
        _set_bar_styles(self.hwnd, no_activate=True)
        _round_win11(self.hwnd)
        self.win = win
        self.target_wid = "g:" + str(group.get("key"))

    def show(self, wid: int, title: str, anchor, icon_img=None):
        self._show_after = None
        self.close()
        if not self.bar.root or self.bar._stop:
            return
        tk = self.tk
        mono = _font_name()
        sw, sh = fin.screen()
        try:
            ax = anchor.winfo_rootx() + anchor.winfo_width() // 2
        except Exception:
            ax = sw // 2
        x = max(8, min(sw - self.W - 8, ax - self.W // 2))
        y = max(8, sh - self.bar.height - self.H - 8)

        win = tk.Toplevel(self.bar.root)
        win.overrideredirect(True)
        win.configure(bg=BORDER)
        win.attributes("-topmost", True)
        try:
            win.attributes("-alpha", 0.95)
        except Exception:
            pass
        win.geometry(f"{self.W}x{self.H}+{x}+{y}")

        def _enter(_e):
            self._hovering = True
            self._cancel_hide()

        def _leave(_e):
            self._hovering = False
            self.schedule_hide()

        win.bind("<Enter>", _enter)
        win.bind("<Leave>", _leave)

        inner = tk.Frame(win, bg=BG_PANEL, padx=8, pady=7)
        inner.pack(fill="both", expand=True, padx=1, pady=1)

        head = tk.Frame(inner, bg=BG_PANEL)
        head.pack(fill="x", pady=(0, 6))
        short = (title[:24] + "…") if len(title) > 25 else title
        tk.Label(head, text=short, bg=BG_PANEL, fg=TEXT, font=(mono, 8, "bold"), anchor="w").pack(side="left", fill="x", expand=True)
        xbtn = tk.Label(head, text=" × ", bg=BG_BTN, fg=DANGER, font=(mono, 9, "bold"), cursor="hand2")
        xbtn.pack(side="right")
        xbtn.bind("<Button-1>", lambda _e: (self.bar.send_action("close_window", {"id": wid}), self.close()))
        xbtn.bind("<Enter>", lambda _e: xbtn.config(bg="#4a152f", fg="#ffffff"))
        xbtn.bind("<Leave>", lambda _e: xbtn.config(bg=BG_BTN, fg=DANGER))

        body = tk.Frame(inner, bg=BG, cursor="hand2")
        body.pack(fill="both", expand=True)
        body.bind("<Button-1>", lambda _e: (self.bar.send_action("toggle_window", {"id": wid}), self.close()))

        thumb = _capture_window_thumb(wid, max_w=self.W - 22, max_h=self.H - 46)
        if thumb is not None:
            try:
                from PIL import ImageTk
                self._photo = ImageTk.PhotoImage(thumb)
                lbl = tk.Label(body, image=self._photo, bg=BG, cursor="hand2")
                lbl.pack(expand=True)
                lbl.bind("<Button-1>", lambda _e: (self.bar.send_action("toggle_window", {"id": wid}), self.close()))
            except Exception:
                thumb = None
        if thumb is None:
            if icon_img is not None:
                ic = tk.Label(body, image=icon_img, bg=BG, cursor="hand2")
                ic.pack(pady=(22, 6))
                ic.bind("<Button-1>", lambda _e: (self.bar.send_action("toggle_window", {"id": wid}), self.close()))
            else:
                g = tk.Label(body, text=_fallback_glyph(title), bg=BG, fg=NEON, font=(mono, 18, "bold"), cursor="hand2")
                g.pack(pady=(18, 4))
                g.bind("<Button-1>", lambda _e: (self.bar.send_action("toggle_window", {"id": wid}), self.close()))
            hint = tk.Label(body, text="Clicca per aprire", bg=BG, fg=MUTED, font=(mono, 8), cursor="hand2")
            hint.pack()
            hint.bind("<Button-1>", lambda _e: (self.bar.send_action("toggle_window", {"id": wid}), self.close()))

        win.update_idletasks()
        try:
            import ctypes
            self.hwnd = int(ctypes.windll.user32.GetParent(win.winfo_id()) or win.winfo_id())
        except Exception:
            self.hwnd = 0
        _set_bar_styles(self.hwnd, no_activate=True)
        _round_win11(self.hwnd)
        self.win = win
        self.target_wid = wid


def _start_win_key_hook(on_tap, stop_flag):
    """Intercetta la pressione singola del tasto Windows (solo tap) per aprire il Menu Start di Kestra
    al posto di quello di Windows, lasciando intatte tutte le scorciatoie (Win+D, Win+E, Win+Shift+S…)."""
    if os.name != "nt":
        return

    def _run():
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        WH_KEYBOARD_LL = 13
        WM_KEYDOWN, WM_KEYUP = 0x0100, 0x0101
        WM_SYSKEYDOWN, WM_SYSKEYUP = 0x0104, 0x0105
        VK_WIN = (0x5B, 0x5C)

        class KBDLLHOOKSTRUCT(ctypes.Structure):
            _fields_ = [
                ("vkCode", wintypes.DWORD),
                ("scanCode", wintypes.DWORD),
                ("flags", wintypes.DWORD),
                ("time", wintypes.DWORD),
                ("dwExtraInfo", ctypes.c_size_t),
            ]

        LRESULT = ctypes.c_ssize_t
        HOOKPROC = ctypes.WINFUNCTYPE(LRESULT, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM)
        user32.SetWindowsHookExW.argtypes = [ctypes.c_int, HOOKPROC, ctypes.c_void_p, wintypes.DWORD]
        user32.SetWindowsHookExW.restype = ctypes.c_void_p
        user32.CallNextHookEx.argtypes = [ctypes.c_void_p, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM]
        user32.CallNextHookEx.restype = LRESULT
        user32.UnhookWindowsHookEx.argtypes = [ctypes.c_void_p]

        state = {"win": False, "combo": False}

        def _proc(nCode, wParam, lParam):
            if nCode >= 0:
                kb = ctypes.cast(lParam, ctypes.POINTER(KBDLLHOOKSTRUCT)).contents
                vk = int(kb.vkCode)
                injected = bool(kb.flags & 0x10)
                if not injected:
                    if wParam in (WM_KEYDOWN, WM_SYSKEYDOWN):
                        if vk in VK_WIN:
                            if not state["win"]:
                                state["win"] = True
                                state["combo"] = False
                        elif state["win"]:
                            state["combo"] = True
                    elif wParam in (WM_KEYUP, WM_SYSKEYUP):
                        if vk in VK_WIN and state["win"]:
                            solo = not state["combo"]
                            state["win"] = False
                            state["combo"] = False
                            if solo:
                                # Tasto fittizio 0xE8: annulla il Menu Start di Windows 11 senza bloccare il tasto Win
                                user32.keybd_event(0xE8, 0, 0, 0)
                                user32.keybd_event(0xE8, 0, 2, 0)
                                try:
                                    on_tap()
                                except Exception:
                                    pass
            return user32.CallNextHookEx(hook, nCode, wParam, lParam)

        cb = HOOKPROC(_proc)
        hook = user32.SetWindowsHookExW(WH_KEYBOARD_LL, cb, 0, 0)
        if not hook:
            return
        msg = wintypes.MSG()
        QS_ALLINPUT = 0x04FF
        try:
            while not stop_flag():
                while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
                    user32.TranslateMessage(ctypes.byref(msg))
                    user32.DispatchMessageW(ctypes.byref(msg))
                # Attesa passiva Win32 (0 ms di latenza sui tasti, ~6 sveglie/s invece di 200/s)
                user32.MsgWaitForMultipleObjects(0, None, False, 150, QS_ALLINPUT)
        finally:
            user32.UnhookWindowsHookEx(hook)

    threading.Thread(target=_run, daemon=True, name="barra-winkey").start()


def _set_bar_styles(hwnd: int, no_activate: bool = True) -> None:
    if os.name != "nt" or not hwnd:
        return
    try:
        import ctypes
        u = ctypes.windll.user32
        GWL_EXSTYLE = -20
        WS_EX_TOOLWINDOW = 0x80
        WS_EX_APPWINDOW = 0x40000
        WS_EX_NOACTIVATE = 0x08000000
        ex = u.GetWindowLongW(hwnd, GWL_EXSTYLE)
        ex = (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW
        if no_activate:
            ex |= WS_EX_NOACTIVATE
        u.SetWindowLongW(hwnd, GWL_EXSTYLE, ex)
        fin.strip_win11_border(hwnd)
    except Exception:
        pass


def filter_apps(folders: list, query: str = "", folder_name: str = "") -> list:
    """Filtra e ordina le app per il Menu Start (funzione pura testabile)."""
    q = str(query or "").strip().lower()
    out = []
    for f in folders or []:
        fname = f.get("name", "")
        if folder_name and fname != folder_name and not q:
            continue
        for a in f.get("apps") or []:
            name = str(a.get("name", ""))
            if not q or q in name.lower() or q in fname.lower():
                out.append({**a, "folder": fname, "folder_icon": f.get("icon", "▣")})
    if q:
        out.sort(key=lambda a: (0 if a["name"].lower().startswith(q) else 1, a["name"].lower().find(q), len(a["name"])))
    return out[:60]


class StartMenu:
    """Menu Start cyberpunk di Kestra: ricerca istantanea, cartelle, avvio app e controlli sistema."""

    def __init__(self, bar):
        import tkinter as tk
        self.tk = tk
        self.bar = bar
        self.win = None
        self.hwnd = 0
        self.selected_folder = ""
        self.confirm_action = None
        self.search_var = None
        self.app_frame = None
        self.folder_frame = None
        self.search_entry = None
        self.confirm_lbl = None

    @property
    def is_open(self) -> bool:
        return self.win is not None and bool(self.win.winfo_exists())

    def toggle(self) -> None:
        if self.is_open:
            self.close()
        else:
            self.open()

    def close(self) -> None:
        self.confirm_action = None
        if self.win is not None:
            try:
                self.win.destroy()
            except Exception:
                pass
            self.win = None
            self.hwnd = 0
            self.bar._notify_hwnds()

    def open(self) -> None:
        if self.is_open:
            return
        tk = self.tk
        sw, sh = fin.screen()
        bh = self.bar.height
        w = min(620, max(440, int(sw * 0.36)))
        h = min(560, max(400, int(sh * 0.56)))
        x = 6
        y = max(6, sh - bh - h - 6)

        win = tk.Toplevel(self.bar.root)
        win.overrideredirect(True)
        win.configure(bg=BORDER)
        win.attributes("-topmost", True)
        try:
            win.attributes("-alpha", 0.94)
        except Exception:
            pass
        win.geometry(f"{w}x{h}+{x}+{y}")
        win.bind("<Escape>", lambda _e: self.close())
        win.bind("<FocusOut>", self._on_focus_out)

        inner = tk.Frame(win, bg=BG_PANEL, bd=0)
        inner.pack(fill="both", expand=True, padx=1, pady=1)

        mono = _font_name()

        # Intestazione + ricerca
        top = tk.Frame(inner, bg=BG, padx=12, pady=10)
        top.pack(fill="x")
        tk.Label(top, text="◆ KESTRA OS", bg=BG, fg=NEON, font=(mono, 11, "bold")).pack(side="left")
        tk.Label(top, text="// MENU START", bg=BG, fg=VIOLA, font=(mono, 9)).pack(side="left", padx=(8, 0))
        close_btn = tk.Label(top, text=" ✕ ", bg=BG, fg=MUTED, font=(mono, 10, "bold"), cursor="hand2")
        close_btn.pack(side="right")
        close_btn.bind("<Button-1>", lambda _e: self.close())

        sbar = tk.Frame(inner, bg=BG_PANEL, padx=12, pady=8)
        sbar.pack(fill="x")
        self.search_var = tk.StringVar()
        self.search_var.trace_add("write", lambda *_: self._render_apps())
        ent = tk.Entry(
            sbar, textvariable=self.search_var, bg=BG, fg=TEXT, insertbackground=NEON,
            relief="flat", font=(mono, 10), highlightthickness=1, highlightbackground=VIOLA, highlightcolor=NEON
        )
        ent.pack(fill="x", ipady=6)
        ent.bind("<Return>", self._launch_first)
        ent.bind("<Escape>", lambda _e: self.close())
        self.search_entry = ent

        # Corpo a due colonne: cartelle a sinistra, app a destra
        body = tk.Frame(inner, bg=BG_PANEL)
        body.pack(fill="both", expand=True, padx=12, pady=(0, 8))

        left = tk.Frame(body, bg=BG, width=165)
        left.pack(side="left", fill="y", padx=(0, 8))
        left.pack_propagate(False)
        self.folder_frame = left

        right_wrap = tk.Frame(body, bg=BG)
        right_wrap.pack(side="left", fill="both", expand=True)
        canvas = tk.Canvas(right_wrap, bg=BG, highlightthickness=0, bd=0)
        sb = tk.Scrollbar(right_wrap, orient="vertical", command=canvas.yview)
        app_frame = tk.Frame(canvas, bg=BG)
        app_frame.bind("<Configure>", lambda _e: canvas.configure(scrollregion=canvas.bbox("all")))
        canvas_win = canvas.create_window((0, 0), window=app_frame, anchor="nw")
        canvas.bind("<Configure>", lambda e: canvas.itemconfig(canvas_win, width=e.width))
        canvas.configure(yscrollcommand=sb.set)
        canvas.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")
        canvas.bind_all("<MouseWheel>", lambda e: canvas.yview_scroll(int(-1 * (e.delta / 120)), "units") if self.is_open else None)
        self.app_frame = app_frame

        # Barra azioni di sistema in fondo
        foot = tk.Frame(inner, bg=BG, padx=10, pady=8)
        foot.pack(fill="x")
        self.confirm_lbl = tk.Label(foot, text="", bg=BG, fg=DANGER, font=(mono, 8))
        self.confirm_lbl.pack(fill="x")

        btns = tk.Frame(foot, bg=BG)
        btns.pack(fill="x", pady=(2, 0))
        actions = [
            ("▭ Desktop", MUTED, lambda: self._act("desktop")),
            ("⚙ Impostazioni", LILLA, lambda: self._act("settings")),
            ("🔒 Blocca", MUTED, lambda: self._act("lock")),
            ("↻ Riavvia", LILLA, lambda: self._confirm("restart", "Clicca di nuovo Riavvia per confermare")),
            ("⏻ Spegni", DANGER, lambda: self._confirm("shutdown", "Clicca di nuovo Spegni per confermare")),
            ("✕ Esci OS", DANGER, lambda: self._act("quit")),
        ]
        for label, fg, cmd in actions:
            b = tk.Button(
                btns, text=label, command=cmd, bg=BG_BTN, fg=fg, activebackground=BG_BTN_HOVER,
                activeforeground=NEON, bd=0, relief="flat", font=(mono, 8, "bold"), padx=7, pady=5, cursor="hand2"
            )
            b.pack(side="left", padx=(0, 4))

        win.update_idletasks()
        try:
            import ctypes
            self.hwnd = int(ctypes.windll.user32.GetParent(win.winfo_id()) or win.winfo_id())
        except Exception:
            self.hwnd = 0
        _set_bar_styles(self.hwnd, no_activate=False)
        _round_win11(self.hwnd)

        self.win = win
        self.selected_folder = ""
        self._render_folders()
        self._render_apps()
        self.bar._notify_hwnds()
        # Animazione morbida di comparsa (slide + fade-in in ~120ms)
        def _fade(step=0):
            if not self.is_open:
                return
            t = min(1.0, step / 6.0)
            e = 1.0 - (1.0 - t) ** 3
            try:
                win.attributes("-alpha", 0.94 * e)
                win.geometry(f"{w}x{h}+{x}+{int(round(y + (1.0 - e) * 18))}")
            except Exception:
                return
            if step < 6:
                win.after(18, lambda: _fade(step + 1))
        try:
            win.attributes("-alpha", 0.0)
            win.geometry(f"{w}x{h}+{x}+{y + 18}")
        except Exception:
            pass
        win.after(10, _fade)
        win.after(20, lambda: (win.focus_force(), ent.focus_set()))

    def _on_focus_out(self, _e=None):
        if not self.is_open:
            return
        self.win.after(120, self._check_focus)

    def _check_focus(self):
        if not self.is_open:
            return
        try:
            if self.win.focus_displayof() is None:
                self.close()
        except Exception:
            pass

    def _render_folders(self):
        if not self.folder_frame:
            return
        for w in self.folder_frame.winfo_children():
            w.destroy()
        mono = _font_name()
        items = [("", "◈", "Tutte le app")] + [(f["name"], f.get("icon", "▣"), f["name"]) for f in self.bar.folders]
        for key, ic, label in items:
            sel = (key == self.selected_folder)
            b = self.tk.Button(
                self.folder_frame, text=f"{ic}  {label}", anchor="w",
                bg=BG_ACTIVE if sel else BG, fg=NEON if sel else TEXT,
                activebackground=BG_BTN_HOVER, activeforeground=NEON,
                bd=0, relief="flat", font=(mono, 9, "bold" if sel else "normal"),
                padx=10, pady=6, cursor="hand2",
                command=lambda k=key: self._pick_folder(k)
            )
            b.pack(fill="x", pady=1)

    def _pick_folder(self, key: str):
        self.selected_folder = key
        if self.search_var:
            self.search_var.set("")
        self._render_folders()
        self._render_apps()

    def _render_apps(self):
        if not self.app_frame:
            return
        for w in self.app_frame.winfo_children():
            w.destroy()
        mono = _font_name()
        if self.search_entry:
            self.search_entry.bind("<Return>", self._launch_first)  # dopo la scelta dell'account Chrome
        q = self.search_var.get() if self.search_var else ""
        apps = filter_apps(self.bar.folders, q, self.selected_folder)
        if len(q.strip()) >= 2:
            self._search_files(q.strip())
        if not apps:
            self.tk.Label(self.app_frame, text="Nessuna app trovata", bg=BG, fg=MUTED, font=(mono, 9), pady=18).pack()
            return
        for a in apps:
            row = self.tk.Button(
                self.app_frame, text=f"{a['folder_icon']}  {a['name']}", anchor="w",
                bg=BG, fg=TEXT, activebackground=BG_BTN_HOVER, activeforeground=NEON,
                bd=0, relief="flat", font=(mono, 9), padx=10, pady=6, cursor="hand2",
                command=lambda aid=a.get("id", ""): self._launch(aid)
            )
            row.pack(fill="x", pady=1)

    # File (Alessio 26/11: "la ricerca file, non solo app; su Esplora file deve essere integrato"): sotto le app
    # i file dall'indice di Windows, poi "Cerca in Esplora file". Clic = apri, tasto destro = mostra nella cartella.
    def _search_files(self, q: str):
        self._file_q = q
        self._file_seq = getattr(self, "_file_seq", 0) + 1
        seq = self._file_seq

        def work():
            try:
                import kestra_file
                items = kestra_file.search_items(q, limit=6)
            except Exception:
                items = []
            if self.is_open:
                try:
                    self.win.after(0, lambda: self._show_files(seq, q, items))
                except Exception:
                    pass
        self.win.after(250, lambda: seq == self._file_seq and threading.Thread(target=work, daemon=True).start())

    def _show_files(self, seq: int, q: str, items: list):
        if seq != getattr(self, "_file_seq", 0) or not self.app_frame or not self.is_open:
            return
        import kestra_file
        mono = _font_name()
        self.tk.Label(self.app_frame, text="FILE", bg=BG, fg=VIOLA, font=(mono, 8, "bold"), anchor="w", padx=10,
                      pady=4).pack(fill="x")
        for it in items:
            row = self.tk.Button(
                self.app_frame, text=f"📄  {it['name']}", anchor="w", bg=BG, fg=TEXT,
                activebackground=BG_BTN_HOVER, activeforeground=NEON, bd=0, relief="flat", font=(mono, 9),
                padx=10, pady=5, cursor="hand2", command=lambda p=it["path"]: self._open_file(p))
            row.bind("<Button-3>", lambda _e, p=it["path"]: self._open_file(p, reveal=True))
            row.pack(fill="x", pady=1)
        self.tk.Button(
            self.app_frame, text=f"🔎  Cerca «{q}» in Esplora file", anchor="w", bg=BG, fg=LILLA,
            activebackground=BG_BTN_HOVER, activeforeground=NEON, bd=0, relief="flat", font=(mono, 9),
            padx=10, pady=5, cursor="hand2",
            command=lambda: (self.close(), kestra_file.open_explorer_search(q))).pack(fill="x", pady=1)

    def _open_file(self, path: str, reveal: bool = False):
        self.close()
        try:
            import kestra_file
            (kestra_file.reveal if reveal else kestra_file.open_file)(path)
        except Exception:
            pass

    def _launch_first(self, _e=None):
        q = self.search_var.get() if self.search_var else ""
        apps = filter_apps(self.bar.folders, q, self.selected_folder)
        if apps:
            self._launch(apps[0].get("id", ""))

    def _launch(self, app_id: str):
        # Chrome con più account: prima si sceglie con quale (Alessio 27/11: "cercando Google da Start non mi dà la
        # selezione degli account, mi apre direttamente con l'accesso"). A voce invece apre l'ultimo usato, come prima.
        try:
            import kestra_app_catalogo as catalogo
            profiles = catalogo.chrome_profiles() if catalogo.is_chrome(app_id) else []
        except Exception:
            profiles = []
        if self.bar.demo and app_id == "chrome":
            profiles = [{"dir": "Default", "name": "Alessio", "email": "alessio@example.com"},
                        {"dir": "Profile 1", "name": "Università", "email": "studente@example.com"}]
        if len(profiles) >= 2 and self.app_frame:
            self._choose_profile(app_id, profiles)
            return
        self.close()
        self.bar.send_action("launch", {"id": app_id})

    def _choose_profile(self, app_id: str, profiles: list):
        """Al posto dell'elenco delle app: gli account di Chrome, clic = apre Chrome con quello."""
        self._file_seq = getattr(self, "_file_seq", 0) + 1  # la ricerca file in corso non riempie più l'elenco
        for w in self.app_frame.winfo_children():
            w.destroy()
        mono = _font_name()
        self.tk.Label(self.app_frame, text="CON QUALE ACCOUNT APRO CHROME?", bg=BG, fg=VIOLA, font=(mono, 8, "bold"),
                      anchor="w", padx=10, pady=6).pack(fill="x")
        for i, p in enumerate(profiles[:10]):
            label = p.get("name") or p.get("dir")
            if p.get("email"):
                label += f"  ·  {p['email']}"
            self.tk.Button(
                self.app_frame, text=f"{'◉' if i == 0 else '○'}  {label}", anchor="w", bg=BG, fg=TEXT,
                activebackground=BG_BTN_HOVER, activeforeground=NEON, bd=0, relief="flat", font=(mono, 9),
                padx=10, pady=7, cursor="hand2",
                command=lambda d=p.get("dir", ""): self._launch_profile(app_id, d)).pack(fill="x", pady=1)
        self.tk.Button(
            self.app_frame, text="←  Torna alle app", anchor="w", bg=BG, fg=MUTED, activebackground=BG_BTN_HOVER,
            activeforeground=NEON, bd=0, relief="flat", font=(mono, 8), padx=10, pady=5, cursor="hand2",
            command=self._render_apps).pack(fill="x", pady=(8, 1))
        if self.search_entry:  # Invio = il primo (l'ultimo usato), Esc = chiudi
            self.search_entry.bind("<Return>", lambda _e: self._launch_profile(app_id, profiles[0].get("dir", "")))

    def _launch_profile(self, app_id: str, profile_dir: str):
        if self.search_entry:
            self.search_entry.bind("<Return>", self._launch_first)
        self.close()
        self.bar.send_action("launch", {"id": app_id, "profile": profile_dir})

    def _act(self, action: str):
        self.close()
        self.bar.send_action(action)

    def _confirm(self, action: str, prompt: str):
        if self.confirm_action == action:
            self.close()
            self.bar.send_action(action)
        else:
            self.confirm_action = action
            if self.confirm_lbl:
                self.confirm_lbl.config(text=prompt)


# ───────────── Viola Lab (26/11/2026): icone di sistema nella barra e finestrelle sopra di esse ─────────────
# Alessio: "la gestione di sistema nella barra start, non deve prendere così tanto spazio": Wi-Fi, Bluetooth,
# volume con mixer e impostazioni rapide sono piccole icone a destra; un clic apre una finestrella sopra l'icona.

def signal_bars(pct) -> str:
    """Tacche del segnale Wi-Fi in testo (funzione pura)."""
    p = int(pct or 0)
    return "▂▄▆█"[: 1 + (p >= 40) + (p >= 65) + (p >= 85)]


# dati finti per provare la barra fuori da Windows (python kestra_barra.py --demo)
DEMO_TRAY = {
    "audio": {"ok": True, "master": 62, "muted": False,
              "outputs": [{"id": "a", "name": "Altoparlanti (Realtek)", "default": False}, {"id": "b", "name": "Cuffie WH-1000XM4", "default": True}],
              "apps": [{"name": "Kestra", "key": "Kestra", "vol": 80}, {"name": "Joytify", "key": "Joytify", "vol": 30},
                       {"name": "Chrome", "key": "Chrome", "vol": 55}, {"name": "Discord", "key": "Discord", "vol": 70, "muted": True}]},
    "wifi": {"radio": True, "current": {"ssid": "Casa-5G", "connected": True},
             "networks": [{"ssid": "Casa-5G", "signal": 92, "secure": True, "known": True, "connected": True},
                          {"ssid": "Casa-2.4", "signal": 70, "secure": True, "known": True},
                          {"ssid": "Lab-Uni", "signal": 41, "secure": True, "known": False},
                          {"ssid": "Hotspot di Alessio", "signal": 88, "secure": True, "known": True}]},
    "bt": {"radio": True, "devices": [{"name": "WH-1000XM4", "connected": True}, {"name": "Kestra Watch", "connected": True},
                                      {"name": "MX Master 3", "connected": False}]},
    "quick": {"wifi": True, "bluetooth": True, "airplane": False, "saver": False, "brightness": 70},
}


class TrayPanel:
    """Una finestrella alla volta (audio, wifi, bluetooth, rapide), aperta sopra la sua icona."""

    W = 380

    def __init__(self, bar):
        import tkinter as tk
        self.tk = tk
        self.bar = bar
        self.win = None
        self.kind = ""
        self.hwnd = 0
        self.body = None
        self._busy = False

    @property
    def is_open(self) -> bool:
        return self.win is not None and bool(self.win.winfo_exists())

    def toggle(self, kind: str, anchor) -> None:
        if self.is_open and self.kind == kind:
            self.close()
            return
        self.close()
        self.open(kind, anchor)

    def close(self) -> None:
        if self.win is not None:
            try:
                self.win.destroy()
            except Exception:
                pass
        self.win, self.hwnd, self.kind = None, 0, ""
        self.bar._notify_hwnds()

    def open(self, kind: str, anchor) -> None:
        tk = self.tk
        sw, sh = fin.screen()
        try:
            ax = anchor.winfo_rootx() + anchor.winfo_width()
        except Exception:
            ax = sw - 10
        x = max(6, min(sw - self.W - 6, ax - self.W))
        win = tk.Toplevel(self.bar.root)
        win.overrideredirect(True)
        win.configure(bg=BORDER)
        win.attributes("-topmost", True)
        try:
            win.attributes("-alpha", 0.94)
        except Exception:
            pass
        win.bind("<Escape>", lambda _e: self.close())
        win.bind("<FocusOut>", lambda _e: win.after(150, self._check_focus))
        inner = tk.Frame(win, bg=BG_PANEL, padx=14, pady=12)
        inner.pack(fill="both", expand=True, padx=1, pady=1)
        title = {"audio": "AUDIO", "wifi": "WI-FI", "bt": "BLUETOOTH", "quick": "IMPOSTAZIONI RAPIDE"}.get(kind, kind.upper())
        head = tk.Frame(inner, bg=BG_PANEL)
        head.pack(fill="x")
        tk.Label(head, text=title, bg=BG_PANEL, fg=LILLA, font=(_font_name(), 9, "bold")).pack(side="left")
        self.status = tk.Label(head, text="…", bg=BG_PANEL, fg=MUTED, font=(_font_name(), 8))
        self.status.pack(side="right")
        self.body = tk.Frame(inner, bg=BG_PANEL)
        self.body.pack(fill="both", expand=True, pady=(10, 0))
        tk.Label(self.body, text="Un attimo…", bg=BG_PANEL, fg=MUTED, font=(_font_name(), 9)).pack(pady=20)
        self.win, self.kind = win, kind
        self._place(x)
        win.update_idletasks()
        try:
            import ctypes
            self.hwnd = int(ctypes.windll.user32.GetParent(win.winfo_id()) or win.winfo_id())
        except Exception:
            self.hwnd = 0
        _set_bar_styles(self.hwnd, no_activate=False)
        _round_win11(self.hwnd)
        self.bar._notify_hwnds()
        self.bar.send_action("panel", {"which": kind})
        win.after(20, win.focus_force)
        self.reload()

    def _place(self, x=None):
        if not self.is_open:
            return
        self.win.update_idletasks()
        sw, sh = fin.screen()
        h = max(120, self.win.winfo_reqheight())
        if x is None:
            x = self.win.winfo_x()
        self.win.geometry(f"{self.W}x{h}+{x}+{sh - self.bar.height - h - 8}")

    def _check_focus(self):
        try:
            if self.is_open and self.win.focus_displayof() is None:
                self.close()
        except Exception:
            pass

    # dati in sottofondo (PowerShell e netsh possono metterci un secondo): la finestra non si blocca mai
    def reload(self):
        kind = self.kind

        if self.bar.demo:
            self.bar.root.after(150, lambda: self._render(kind, DEMO_TRAY[kind]))
            return

        def work():
            try:
                import kestra_sistema as sis
                data = {"audio": sis.audio_state, "wifi": sis.wifi_state, "bt": lambda: {"radio": sis.radio_state().get("Bluetooth"), "devices": sis.bt_devices()},
                        "quick": sis.quick_state}[kind]()
            except Exception as e:
                data = {"ok": False, "msg": str(e)}
            if self.is_open and self.kind == kind:
                self.bar.root.after(0, lambda: self._render(kind, data))
        threading.Thread(target=work, daemon=True).start()

    def run(self, fn, *args, then_reload=True, msg=""):
        """Esegue un comando di sistema in sottofondo, poi rilegge la finestrella."""
        if msg and self.is_open:
            self.status.config(text=msg, fg=NEON)
        if self.bar.demo:
            return

        def work():
            try:
                import kestra_sistema as sis
                getattr(sis, fn)(*args)
            except Exception:
                pass
            if then_reload and self.is_open:
                self.bar.root.after(0, self.reload)
            self.bar.root.after(0, self.bar.refresh_tray)
        threading.Thread(target=work, daemon=True).start()

    # ── disegno ──
    def _clear(self):
        for w in self.body.winfo_children():
            w.destroy()

    def _btn(self, parent, text, cmd, on=False, fg=None, **kw):
        return self.tk.Button(parent, text=text, command=cmd, bg=BG_ACTIVE if on else BG_BTN, fg=NEON if on else (fg or TEXT),
                              activebackground=BG_BTN_HOVER, activeforeground=NEON, bd=0, relief="flat",
                              font=(_font_name(), 8, "bold" if on else "normal"), padx=8, pady=5, cursor="hand2", highlightthickness=0, **kw)

    def _scale(self, parent, value, on_release):
        s = self.tk.Scale(parent, from_=0, to=100, orient="horizontal", showvalue=False, bg=LILLA, troughcolor=BORDER,
                          activebackground=NEON, highlightthickness=0, bd=0, sliderrelief="flat", sliderlength=16, width=10)
        s.set(int(value or 0))
        s.bind("<ButtonRelease-1>", lambda _e: on_release(int(s.get())))
        return s

    def _render(self, kind, d):
        if not self.is_open:
            return
        self._clear()
        getattr(self, "_r_" + kind)(d or {})
        self._place()

    def _r_audio(self, d):
        tk, mono = self.tk, _font_name()
        if not d.get("ok"):
            self.status.config(text="")
            tk.Label(self.body, text=d.get("msg") or "Audio non disponibile", bg=BG_PANEL, fg=MUTED, font=(mono, 9), wraplength=340, justify="left").pack(anchor="w")
            self._btn(self.body, "Impostazioni audio di Windows", lambda: self.run("open_settings", "sound", then_reload=False)).pack(anchor="w", pady=(8, 0))
            return
        self.status.config(text="", fg=MUTED)
        row = tk.Frame(self.body, bg=BG_PANEL)
        row.pack(fill="x")
        self._btn(row, "🔇" if d.get("muted") else "🔊", lambda: self.run("set_master", None, not d.get("muted"))).pack(side="left")
        val = tk.Label(row, text=f"{d.get('master', 0)}%", bg=BG_PANEL, fg=TEXT, font=(mono, 9), width=5)
        val.pack(side="right")
        sc = self._scale(row, d.get("master"), lambda v: (val.config(text=f"{v}%"), self.run("set_master", v, then_reload=False)))
        sc.pack(side="left", fill="x", expand=True, padx=8)
        outs = d.get("outputs") or []
        if outs:
            tk.Label(self.body, text="USCITA", bg=BG_PANEL, fg=MUTED, font=(mono, 7)).pack(anchor="w", pady=(10, 2))
            of = tk.Frame(self.body, bg=BG_PANEL)
            of.pack(fill="x")
            for o in outs[:4]:
                name = o["name"] if len(o["name"]) < 26 else o["name"][:24] + "…"
                self._btn(of, name, lambda i=o["id"]: self.run("set_output", i, msg="Cambio uscita…"), on=o.get("default")).pack(fill="x", pady=1)
        tk.Label(self.body, text="MIXER", bg=BG_PANEL, fg=MUTED, font=(mono, 7)).pack(anchor="w", pady=(10, 2))
        for a in d.get("apps") or []:
            r = tk.Frame(self.body, bg=BG_PANEL)
            r.pack(fill="x", pady=1)
            self._btn(r, "🔇" if a.get("muted") else "🔉", lambda k=a["key"], m=a.get("muted"): self.run("set_app", k, None, not m)).pack(side="left")
            tk.Label(r, text=a["name"][:14], bg=BG_PANEL, fg=TEXT if not a.get("muted") else MUTED, font=(mono, 8), width=14, anchor="w").pack(side="left", padx=(6, 0))
            v = tk.Label(r, text=f"{a['vol']}%", bg=BG_PANEL, fg=MUTED, font=(mono, 8), width=5)
            v.pack(side="right")
            self._scale(r, a["vol"], lambda x, k=a["key"], lab=v: (lab.config(text=f"{x}%"), self.run("set_app", k, x, then_reload=False))).pack(side="left", fill="x", expand=True, padx=6)
        self._btn(self.body, "Altre impostazioni audio", lambda: self.run("open_settings", "sound", then_reload=False), fg=LILLA).pack(anchor="e", pady=(10, 0))

    def _r_wifi(self, d):
        tk, mono = self.tk, _font_name()
        cur, radio = d.get("current") or {}, d.get("radio")
        self.status.config(text=cur.get("ssid") if cur.get("connected") else "non collegato", fg=NEON if cur.get("connected") else MUTED)
        top = tk.Frame(self.body, bg=BG_PANEL)
        top.pack(fill="x")
        if radio is not None:
            self._btn(top, "Wi-Fi acceso" if radio else "Wi-Fi spento", lambda: self.run("set_radio", "WiFi", not radio, msg="…"), on=radio).pack(side="left")
        self._btn(top, "↻ Aggiorna", self.reload, fg=LILLA).pack(side="right")
        pw_box = {"frame": None}
        for n in d.get("networks") or []:
            r = tk.Frame(self.body, bg=BG_ACTIVE if n.get("connected") else BG_BTN, padx=8, pady=4)
            r.pack(fill="x", pady=2)
            name = ("🔒 " if n.get("secure") and not n.get("known") else "") + n["ssid"]
            tk.Label(r, text=name[:28], bg=r["bg"], fg=NEON if n.get("connected") else TEXT, font=(mono, 9), anchor="w").pack(side="left")
            if n.get("connected"):
                self._btn(r, "Disconnetti", lambda: self.run("wifi_disconnect", msg="Scollego…"), fg=DANGER).pack(side="right")
            else:
                def connect(net=n, row=r):
                    if net.get("secure") and not net.get("known"):
                        if pw_box["frame"]:
                            pw_box["frame"].destroy()
                        f = tk.Frame(self.body, bg=BG_PANEL)
                        f.pack(fill="x", after=row)
                        e = tk.Entry(f, show="•", bg=BG, fg=TEXT, insertbackground=NEON, relief="flat", font=(mono, 9),
                                     highlightthickness=1, highlightbackground=VIOLA, highlightcolor=NEON)
                        e.pack(side="left", fill="x", expand=True, ipady=4)
                        go = lambda _e=None: self.run("wifi_connect", net["ssid"], e.get(), msg=f"Mi collego a {net['ssid']}…")
                        e.bind("<Return>", go)
                        self._btn(f, "OK", go, on=True).pack(side="left", padx=(6, 0))
                        pw_box["frame"] = f
                        e.focus_set()
                        self._place()
                    else:
                        self.run("wifi_connect", net["ssid"], msg=f"Mi collego a {net['ssid']}…")
                self._btn(r, "Connetti", connect, fg=LILLA).pack(side="right")
            tk.Label(r, text=signal_bars(n.get("signal")), bg=r["bg"], fg=NEON if n.get("connected") else LILLA, font=(mono, 9)).pack(side="right", padx=8)
        if not d.get("networks"):
            tk.Label(self.body, text="Nessuna rete trovata.", bg=BG_PANEL, fg=MUTED, font=(mono, 9)).pack(anchor="w", pady=6)
        self._btn(self.body, "Impostazioni Wi-Fi", lambda: self.run("open_settings", "wifi", then_reload=False), fg=LILLA).pack(anchor="e", pady=(8, 0))

    def _r_bt(self, d):
        tk, mono = self.tk, _font_name()
        radio, devs = d.get("radio"), d.get("devices") or []
        n = sum(1 for x in devs if x.get("connected"))
        self.status.config(text=f"{n} collegati", fg=NEON if n else MUTED)
        top = tk.Frame(self.body, bg=BG_PANEL)
        top.pack(fill="x")
        if radio is not None:
            self._btn(top, "Bluetooth acceso" if radio else "Bluetooth spento", lambda: self.run("set_radio", "Bluetooth", not radio, msg="…"), on=radio).pack(side="left")
        self._btn(top, "↻ Aggiorna", self.reload, fg=LILLA).pack(side="right")
        for x in devs[:8]:
            r = tk.Frame(self.body, bg=BG_ACTIVE if x.get("connected") else BG_BTN, padx=8, pady=5)
            r.pack(fill="x", pady=2)
            tk.Label(r, text=x["name"][:30], bg=r["bg"], fg=NEON if x.get("connected") else TEXT, font=(mono, 9), anchor="w").pack(side="left")
            tk.Label(r, text="collegato" if x.get("connected") else "non collegato", bg=r["bg"], fg=NEON if x.get("connected") else MUTED, font=(mono, 7)).pack(side="right")
        if not devs:
            tk.Label(self.body, text="Nessun dispositivo associato.", bg=BG_PANEL, fg=MUTED, font=(mono, 9)).pack(anchor="w", pady=6)
        tk.Label(self.body, text="Per collegare o associare un dispositivo Windows usa la sua pagina Bluetooth.", bg=BG_PANEL, fg=MUTED,
                 font=(mono, 7), wraplength=340, justify="left").pack(anchor="w", pady=(8, 2))
        self._btn(self.body, "Collega / aggiungi dispositivo", lambda: self.run("open_settings", "bluetooth", then_reload=False), fg=LILLA).pack(anchor="e")

    def _r_quick(self, d):
        tk, mono = self.tk, _font_name()
        self.status.config(text="")
        cfg = self.bar.cfg or {}
        grid = tk.Frame(self.body, bg=BG_PANEL)
        grid.pack(fill="x")
        tiles = [
            ("📶 Wi-Fi", d.get("wifi"), lambda: self.run("set_radio", "WiFi", not d.get("wifi"), msg="…")),
            ("ᛒ Bluetooth", d.get("bluetooth"), lambda: self.run("set_radio", "Bluetooth", not d.get("bluetooth"), msg="…")),
            ("✈ Aereo", d.get("airplane"), lambda: self.run("set_radio", "all", bool(d.get("airplane")), msg="…")),
            ("🔋 Risparmio", d.get("saver"), lambda: self.run("set_power_saver", not d.get("saver"), msg="…")),
            ("🎙 Ascolto Kestra", cfg.get("os_ascolto", True), lambda: self._cfg("os_ascolto", not cfg.get("os_ascolto", True))),
            ("✋ Gesti", cfg.get("os_gesti", True), lambda: self._cfg("os_gesti", not cfg.get("os_gesti", True))),
            ("🌙 Non disturbare", None, lambda: self.run("open_settings", "focus", then_reload=False)),
            ("☀ Luce notturna", None, lambda: self.run("open_settings", "nightlight", then_reload=False)),
        ]
        for i, (label, on, cmd) in enumerate(tiles):
            b = self._btn(grid, label, cmd, on=bool(on))
            b.grid(row=i // 2, column=i % 2, sticky="ew", padx=2, pady=2, ipady=4)
        grid.columnconfigure(0, weight=1)
        grid.columnconfigure(1, weight=1)
        if d.get("brightness") is not None:
            r = tk.Frame(self.body, bg=BG_PANEL)
            r.pack(fill="x", pady=(10, 0))
            tk.Label(r, text="☀", bg=BG_PANEL, fg=LILLA, font=(mono, 10)).pack(side="left")
            self._scale(r, d["brightness"], lambda v: self.run("set_brightness", v, then_reload=False)).pack(side="left", fill="x", expand=True, padx=8)
        links = tk.Frame(self.body, bg=BG_PANEL)
        links.pack(fill="x", pady=(10, 0))
        for label, page in (("Schermo", "display"), ("Energia", "power"), ("Notifiche", "notifications"), ("Tutte", "all")):
            self._btn(links, label, lambda p=page: self.run("open_settings", p, then_reload=False), fg=LILLA).pack(side="left", padx=(0, 4))
        self._btn(self.body, "⚙ Impostazioni di Kestra OS", lambda: (self.close(), self.bar.send_action("settings")), fg=LILLA).pack(anchor="e", pady=(6, 0))

    def _cfg(self, key, value):
        self.bar.cfg = {**(self.bar.cfg or {}), key: value}
        self.bar.send_action("set_cfg", {"patch": {key: value}})
        self.reload()


class KestraBar:
    """Barra Start sempre sopra al posto di quella di Windows."""

    def __init__(self, demo: bool = False):
        self.demo = demo
        self.height = bar_height_px()
        self.hwnd = 0
        self.folders = []
        self.wins = []
        self.active_hwnd = 0
        self.voice = "WAITING"
        self.stats = {}
        self._last_wins_sig = None
        self._last_ok = time.time()
        self._stop = False
        self.root = None
        self.menu = None
        self.panel = None
        self.preview = None
        self._icon_cache = {}
        self._win_btns = []
        self.cfg = {}
        self.tray = {}
        self.tray_info = {"ssid": None, "vol": None, "muted": False}
        self.fullscreen = False
        self._bar_hidden = False
        self._anim_p = 1.0      # 0.0 = nascosta sotto schermo, 1.0 = visibile
        self._anim_target = 1.0
        self._anim_after = None
        self._leave_at = 0.0
        self._screen = (0, 0)
        self._last_win_w = 0

    def run(self):
        import tkinter as tk
        fin.dpi_aware()
        self.height = bar_height_px()
        sw, sh = fin.screen()
        self._screen = (sw, sh)
        mono = _font_name()

        root = tk.Tk()
        root.title("Kestra Barra Start")
        root.overrideredirect(True)
        root.configure(bg=BG)
        root.attributes("-topmost", True)
        try:
            root.attributes("-alpha", 0.91)
        except Exception:
            pass
        root.geometry(f"{sw}x{self.height}+0+{sh - self.height}")
        self.root = root
        self.menu = StartMenu(self)
        self.panel = TrayPanel(self)
        self.preview = WindowPreview(self)

        # Filo superiore Liquid Glass (bordo viola tenue + leggera scia HUD verde->viola)
        top_edge = tk.Canvas(root, height=2, bg=BG, bd=0, highlightthickness=0)
        top_edge.pack(fill="x", side="top")
        top_edge.create_line(0, 0, sw, 0, fill="#382564", width=1)
        top_edge.create_line(14, 1, min(260, sw // 4), 1, fill=NEON, width=1)
        top_edge.create_line(sw // 2 - 140, 1, sw // 2 + 140, 1, fill="#9333ea", width=1)
        top_edge.create_line(max(0, sw - 220), 1, sw - 14, 1, fill=NEON, width=1)

        main = tk.Frame(root, bg=BG)
        main.pack(fill="both", expand=True)

        pill_h = max(26, self.height - 14)

        # 1. Pulsante START Kestra (pillola Liquid Glass prugna del personaggio)
        start_btn = PillButton(
            main, text="◆ KESTRA", command=self.menu.toggle,
            bg="#8E248F", fg="#ffffff", border="#e9b8ee",
            hover_bg="#a838a8", hover_fg="#ffffff", hover_border=NEON,
            font=(mono, 9, "bold"), height=pill_h, padx=14, radius=pill_h // 2, gloss=0.22
        )
        start_btn.pack(side="left", padx=(8, 6), pady=5)

        # 2. Indicatore stato voce Kestra (pillola morbida, clic = mostra desktop Kestra)
        self.voice_btn = PillButton(
            main, text="◆ PRONTO", command=lambda: self.send_action("desktop"),
            bg=BG_BTN, fg=MUTED, border=BORDER,
            hover_bg=BG_BTN_HOVER, hover_fg=NEON, hover_border=NEON,
            font=(mono, 8, "bold"), height=pill_h, padx=11, radius=pill_h // 2, gloss=0.14
        )
        self.voice_btn.pack(side="left", padx=(0, 6), pady=5)

        # 2b. Pulsante sonno (Alessio 27/11: "serve un pulsante da schiacciare"): ☾ DORMI / ☀ SVEGLIA, vale anche sul telefono
        self.sleep_btn = PillButton(
            main, text="☾ DORMI", command=self._toggle_sleep,
            bg=BG_BTN, fg=LILLA, border=BORDER,
            hover_bg=BG_BTN_HOVER, hover_fg=NEON, hover_border=NEON,
            font=(mono, 8, "bold"), height=pill_h, padx=11, radius=pill_h // 2, gloss=0.14
        )
        self.sleep_btn.pack(side="left", padx=(0, 8), pady=5)
        self._sleep_shown = None

        # 3. Lato destro: Mostra Desktop, Orologio, Tray Liquid Glass, Personalizza, CPU/RAM/Batteria
        desk_strip = tk.Frame(main, bg="#382564", width=6, cursor="hand2")
        desk_strip.pack(side="right", fill="y", padx=(4, 0), pady=6)
        desk_strip.bind("<Button-1>", lambda _e: self.send_action("desktop"))
        desk_strip.bind("<Enter>", lambda _e: desk_strip.config(bg=NEON))
        desk_strip.bind("<Leave>", lambda _e: desk_strip.config(bg="#382564"))

        clock_box = tk.Frame(main, bg=BG, padx=10)
        clock_box.pack(side="right", fill="y")
        self.time_lbl = tk.Label(clock_box, text="--:--", bg=BG, fg=NEON, font=(mono, 10, "bold"))
        self.time_lbl.pack(anchor="e", pady=(3, 0))
        self.date_lbl = tk.Label(clock_box, text="", bg=BG, fg=MUTED, font=(mono, 7))
        self.date_lbl.pack(anchor="e")

        # Icone di sistema a capsula Liquid Glass: un clic apre la finestrella sopra (TrayPanel)
        tray = tk.Frame(main, bg=BG)
        tray.pack(side="right", fill="y", pady=5)
        for key, text, kind in (("quick", "⚙", "quick"), ("vol", "🔊 --", "audio"), ("bt", "ᛒ", "bt"), ("wifi", "📶", "wifi")):
            b = PillButton(
                tray, text=text,
                bg="#150e2b", fg=NEON, border="#3a2866",
                hover_bg="#231647", hover_fg="#ffffff", hover_border=NEON,
                font=(mono, 8), height=pill_h, padx=10, radius=pill_h // 2, gloss=0.14
            )
            b._command = lambda k=kind, w=b: self.panel.toggle(k, w)
            b.canvas.configure(cursor="hand2")
            b.canvas.bind("<Enter>", b._on_enter)
            b.canvas.bind("<Leave>", b._on_leave)
            b.canvas.bind("<Button-1>", b._on_click)
            b.pack(side="right", padx=2)
            self.tray[key] = b

        edit = PillButton(
            main, text="✎ PERSONALIZZA", command=lambda: self.send_action("personalizza"),
            bg="#171030", fg=LILLA, border="#49327e",
            hover_bg="#25184d", hover_fg=NEON, hover_border=NEON,
            font=(mono, 8), height=pill_h, padx=11, radius=pill_h // 2, gloss=0.16
        )
        edit.pack(side="right", pady=5, padx=(2, 6))

        self.sys_lbl = PillButton(
            main, text="CPU --  RAM --", command=None,
            bg="#120c26", fg=LILLA, border="#33225c",
            font=(mono, 8), height=pill_h, padx=10, radius=pill_h // 2, gloss=0.10
        )
        self.sys_lbl.pack(side="right", pady=5, padx=(0, 6))

        # 4. Centro: Finestre aperte (pillole arrotondate Liquid Glass adattive)
        self.win_frame = tk.Frame(main, bg=BG)
        self.win_frame.pack(side="left", fill="both", expand=True, padx=4, pady=5)
        self.win_frame.bind("<Configure>", self._on_win_resize)

        root.update_idletasks()
        try:
            import ctypes
            self.hwnd = int(ctypes.windll.user32.GetParent(root.winfo_id()) or root.winfo_id())
        except Exception:
            self.hwnd = 0
        _set_bar_styles(self.hwnd, no_activate=True)

        if self.demo:
            self.folders = [
                {"name": "Internet", "icon": "🌐", "apps": [{"name": "Google Chrome", "id": "chrome"}]},
                {"name": "Giochi", "icon": "🎮", "apps": [{"name": "Steam", "id": "steam"}]},
                {"name": "Sviluppo", "icon": "⌨", "apps": [{"name": "Visual Studio Code", "id": "vscode"}]},
            ]
            self.wins = [{"id": 1, "title": "Posta - Google Chrome", "app": "chrome", "exe": "chrome.exe"},
                         {"id": 3, "title": "YouTube - Google Chrome", "app": "chrome", "exe": "chrome.exe"},
                         {"id": 4, "title": "Università - Google Chrome", "app": "chrome.userdata.profile1", "exe": "chrome.exe"},
                         {"id": 2, "title": "Visual Studio Code", "app": "code.exe", "exe": "code.exe"}]
            self.active_hwnd = 1
            self.stats = {"cpu": 18, "ram": 46}
            self.tray_info = {"ssid": "Casa-5G", "vol": 62, "muted": False}
            if "--pannello" in sys.argv:  # anteprima: apre subito una finestrella (audio, wifi, bt, quick)
                kind = sys.argv[sys.argv.index("--pannello") + 1]
                key = {"audio": "vol", "quick": "quick"}.get(kind, kind)
                root.after(600, lambda: self.panel.open(kind, self.tray[key]))
        else:
            self._notify_hwnds()
            threading.Thread(target=self._poll_loop, daemon=True, name="barra-poll").start()
            threading.Thread(target=self._tray_loop, daemon=True, name="barra-tray").start()
            _start_win_key_hook(self._on_win_key_async, lambda: self._stop)

        self._drag = DragHover()
        self._pressed_here = False
        self._drag_btn = None
        root.bind_all("<ButtonPress-1>", lambda _e: setattr(self, "_pressed_here", True), add="+")
        root.bind_all("<ButtonRelease-1>", lambda _e: setattr(self, "_pressed_here", False), add="+")

        self._tick_ui()
        self._tick_autohide()
        if os.name == "nt":
            self._tick_drag()
        root.mainloop()
        self._stop = True

    def _tick_drag(self) -> None:
        """File trascinato sopra un'icona della barra: dopo un attimo quella finestra si apre (vedi DragHover)."""
        if self._stop or not self.root:
            return
        try:
            down = fin.left_button_down()
            if not down:
                self._pressed_here = False
            pos = fin.cursor_pos() if down else None
            targets, by_id = [], {}
            if pos and not self._bar_hidden:
                for b in self._win_btns:
                    try:
                        x0 = b.winfo_rootx()
                        targets.append((x0, x0 + b.winfo_width(), b.wid))
                        by_id[b.wid] = b
                    except Exception:
                        pass
            x, y = pos or (-1, -1)
            bar_top = self._screen[1] - self.height
            hit = self._drag.update(time.time(), down, self._pressed_here, down and fin.moving_window(), x, y, bar_top, targets)
            over = by_id.get(self._drag.key) if pos else None
            if over is not self._drag_btn:
                for b, on in ((self._drag_btn, False), (over, True)):
                    if b is not None:
                        try:
                            b.set_drag_hover(on)
                        except Exception:
                            pass  # icona già ridisegnata
                self._drag_btn = over
            if hit:
                if self.preview:
                    self.preview.close()
                self.send_action("drop_focus", {"id": int(hit)})
        except Exception:
            pass
        # Frequenza adattiva: 80 ms solo durante il trascinamento, 140 ms a riposo
        self.root.after(80 if down else 140, self._tick_drag)

    def _on_win_key_async(self) -> None:
        if self.root and not self._stop:
            try:
                self.root.after(0, self._on_win_key)
            except Exception:
                pass

    def _on_win_key(self) -> None:
        self._set_bar_visible(True)
        if self.menu:
            self.menu.toggle()

    def _cursor_y(self) -> int:
        if os.name != "nt":
            return -1
        try:
            import ctypes
            from ctypes import wintypes
            pt = wintypes.POINT()
            if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
                return int(pt.y)
        except Exception:
            pass
        return -1

    def _set_bar_visible(self, show: bool) -> None:
        target = 1.0 if show else 0.0
        self._bar_hidden = not show
        if target == self._anim_target or not self.root:
            return
        self._anim_target = target
        if self._anim_after is not None:
            try:
                self.root.after_cancel(self._anim_after)
            except Exception:
                pass
            self._anim_after = None
        self._anim_step()

    def _anim_step(self) -> None:
        """Animazione fluida ease-out (slide dal basso + fade) per la comparsa/scomparsa della Barra Start."""
        self._anim_after = None
        if self._stop or not self.root:
            return
        step = 0.14 if self._anim_target > self._anim_p else -0.14
        nxt = self._anim_p + step
        done = (step > 0 and nxt >= self._anim_target) or (step < 0 and nxt <= self._anim_target)
        self._anim_p = self._anim_target if done else max(0.0, min(1.0, nxt))
        # Curva cubic ease-out per un movimento morbido e naturale
        e = 1.0 - (1.0 - self._anim_p) ** 3
        sw, sh = self._screen if self._screen[0] else fin.screen()
        y_show = sh - self.height
        y_hide = sh + 4
        y = int(round(y_hide + (y_show - y_hide) * e))
        alpha = round(0.91 * e, 3)
        try:
            self.root.geometry(f"{sw}x{self.height}+0+{y}")
            self.root.attributes("-alpha", alpha)
            if self._anim_p > 0.0:
                self.root.attributes("-topmost", True)
        except Exception:
            return
        if not done:
            self._anim_after = self.root.after(14, self._anim_step)

    def _tick_autohide(self) -> None:
        """Auto-hide: sparisce quando c'è un'app a tutto schermo/massimizzata e riappare col cursore sul bordo basso."""
        if self._stop or not self.root:
            return
        try:
            sw, sh = fin.screen()
            if (sw, sh) != self._screen and sw > 0 and sh > 0:
                self._screen = (sw, sh)
                if not self._bar_hidden:
                    self.root.geometry(f"{sw}x{self.height}+0+{sh - self.height}")
            popup_open = bool(
                (self.menu and self.menu.is_open)
                or (self.panel and self.panel.is_open)
                or (self.preview and self.preview.is_open)
            )
            if self.demo or not self.fullscreen or popup_open:
                self._leave_at = 0.0
                self._set_bar_visible(True)
            else:
                cy = self._cursor_y()
                if self._bar_hidden:
                    if cy >= sh - 4:
                        self._leave_at = 0.0
                        self._set_bar_visible(True)
                else:
                    if cy >= sh - self.height - 16:
                        self._leave_at = 0.0
                    else:
                        now = time.time()
                        if not self._leave_at:
                            self._leave_at = now
                        elif now - self._leave_at >= 0.45:
                            self._set_bar_visible(False)
        except Exception:
            pass
        self.root.after(100, self._tick_autohide)

    def _on_win_resize(self, e) -> None:
        w = int(getattr(e, "width", 0) or 0)
        if abs(w - self._last_win_w) >= 18:
            self._last_win_w = w
            self._render_wins()

    def _notify_hwnds(self):
        if self.demo:
            return
        hwnds = [h for h in (self.hwnd, self.menu.hwnd if self.menu else 0, self.panel.hwnd if self.panel else 0) if h]
        threading.Thread(target=self._post_safe, args=("/os/barra/register", {"hwnds": hwnds, "height": self.height}), daemon=True).start()

    def _post_safe(self, path: str, payload: dict):
        try:
            _http_json(path, payload, timeout=1.0)
        except Exception:
            pass

    def _toggle_sleep(self):
        if self.demo:
            return
        threading.Thread(target=sonno_al_demone, args=("off" if sonno_attivo() else "on",), daemon=True).start()

    def send_action(self, action: str, extra: dict = None):
        if self.demo:
            if action == "quit" and self.root:
                self.root.destroy()
            return
        payload = {"action": action, **(extra or {})}
        threading.Thread(target=self._post_safe, args=("/os/barra/azione", payload), daemon=True).start()

    def _poll_loop(self):
        apps_at = 0.0
        while not self._stop:
            try:
                d = _http_json("/os/barra/stato", timeout=1.2)
                self._last_ok = time.time()
                self.wins = d.get("windows") or []
                self.active_hwnd = int(d.get("active") or 0)
                self.fullscreen = bool(d.get("fullscreen", False))
                self.voice = str(d.get("state") or "WAITING").upper()
                self.stats = d.get("stats") or {}
                self.cfg = d.get("cfg") or self.cfg
                if d.get("hide"):
                    self._stop = True
                    if self.root:
                        self.root.after(0, self.root.destroy)
                    return
                if not self.folders or time.time() - apps_at > 120:
                    ad = _http_json("/os/barra/apps", timeout=2.0)
                    if isinstance(ad, list):
                        self.folders = ad
                        apps_at = time.time()
            except Exception:
                if time.time() - self._last_ok > 5.0:
                    self._stop = True
                    if self.root:
                        self.root.after(0, self.root.destroy)
                    return
            time.sleep(1.0)

    def _tray_loop(self):
        """Wi-Fi e volume nelle icone: volume ogni 5 s (pycaw è istantaneo), rete ogni 30 s (netsh)."""
        import kestra_sistema as sis
        n = 0
        while not self._stop:
            try:
                a = sis.audio_master()
                if a.get("ok"):
                    self.tray_info["vol"], self.tray_info["muted"] = a.get("master"), a.get("muted")
                if n % 6 == 0:
                    cur = sis.parse_interfaces(sis._run(["netsh", "wlan", "show", "interfaces"]))
                    self.tray_info["ssid"] = cur["ssid"] if cur["connected"] else ""
            except Exception:
                pass
            n += 1
            time.sleep(5)

    def refresh_tray(self):
        def work():
            try:
                import kestra_sistema as sis
                a = sis.audio_master()
                if a.get("ok"):
                    self.tray_info["vol"], self.tray_info["muted"] = a.get("master"), a.get("muted")
                cur = sis.parse_interfaces(sis._run(["netsh", "wlan", "show", "interfaces"]))
                self.tray_info["ssid"] = cur["ssid"] if cur["connected"] else ""
            except Exception:
                pass
        threading.Thread(target=work, daemon=True).start()

    def _paint_tray(self):
        t = self.tray_info
        if "vol" in self.tray:
            v = t.get("vol")
            self.tray["vol"].set(text=("🔇" if t.get("muted") else "🔊") + (f" {v}%" if v is not None else ""))
        if "wifi" in self.tray:
            ssid = t.get("ssid")
            self.tray["wifi"].set(text="📶" + (f" {ssid[:12]}" if ssid else ""), fg=NEON if ssid else MUTED)

    def _tick_ui(self):
        if self._stop:
            return
        # Orologio e data (aggiorna i widget Tk solo quando cambia minuto/giorno)
        hm = time.strftime("%H:%M")
        dm = time.strftime("%d/%m/%Y")
        if hm != getattr(self, "_last_hm", None):
            self._last_hm = hm
            self.time_lbl.config(text=hm)
        if dm != getattr(self, "_last_dm", None):
            self._last_dm = dm
            self.date_lbl.config(text=dm)

        self._paint_tray()

        # Pulsante sonno: mostra cosa fa il prossimo clic
        asleep = sonno_attivo() or self.voice == "SLEEP"
        if asleep != self._sleep_shown:
            self._sleep_shown = asleep
            self.sleep_btn.set(text="☀ SVEGLIA" if asleep else "☾ DORMI", fg=NEON if asleep else LILLA,
                               border=NEON if asleep else BORDER)

        # Stato voce Kestra
        txt, fg, bg = VOICE_STYLE.get(self.voice, VOICE_STYLE["WAITING"])
        vbd = NEON if self.voice in ("LISTENING", "SPEAKING") else (LILLA if self.voice == "THINKING" else BORDER)
        self.voice_btn.set(text=txt, fg=fg, bg=bg, border=vbd)

        # CPU / RAM / Batteria
        s = self.stats or {}
        parts = []
        if s.get("cpu") is not None:
            parts.append(f"CPU {s['cpu']}%")
        if s.get("ram") is not None:
            parts.append(f"RAM {s['ram']}%")
        if s.get("bat") is not None:
            parts.append(f"{'⚡' if s.get('plug') else 'BAT'} {s['bat']}%")
        if parts:
            self.sys_lbl.set(text="  ".join(parts))

        # Finestre aperte (ridisegna solo se cambia qualcosa: zero sfarfallio, zero CPU)
        sig = (self.active_hwnd, tuple((w.get("id"), w.get("title"), w.get("app")) for w in self.wins[:40]))
        if sig != self._last_wins_sig:
            self._last_wins_sig = sig
            self._render_wins()

        # Mantieni sempre sopra (ogni ~3 s invece di 2 volte al secondo: meno ricomposizioni DWM)
        now = time.time()
        if now - getattr(self, "_topmost_at", 0.0) >= 3.0:
            self._topmost_at = now
            try:
                self.root.attributes("-topmost", True)
            except Exception:
                pass
        self.root.after(800, self._tick_ui)

    def _icon_for_title(self, title: str):
        """Trova il logo PNG vero dell'app da os_icone/ (in cache) confrontando il titolo con le app installate."""
        key = (title or "").strip().lower()
        if key in self._icon_cache:
            return self._icon_cache[key]
        icon_path = None
        best_len = 0
        for f in self.folders or []:
            for a in f.get("apps") or []:
                ic = str(a.get("icon") or "")
                name = str(a.get("name") or "").strip().lower()
                if not ic.startswith("/icons/") or len(name) < 3:
                    continue
                if name in key and len(name) > best_len:
                    cand = DIR / "os_icone" / ic[len("/icons/"):]
                    if cand.exists():
                        icon_path = cand
                        best_len = len(name)
        photo = None
        if icon_path is not None:
            try:
                from PIL import Image, ImageTk
                im = Image.open(icon_path).convert("RGBA").resize((18, 18), Image.Resampling.LANCZOS)
                photo = ImageTk.PhotoImage(im)
            except Exception:
                photo = None
        self._icon_cache[key] = photo
        return photo

    def _badge_for(self, path: str):
        """Il logo dell'account di Chrome (l'icona del profilo) in un cerchietto da 13 px, in cache."""
        if not path:
            return None
        key = "badge:" + path
        if key in self._icon_cache:
            return self._icon_cache[key]
        photo = None
        try:
            from PIL import Image, ImageDraw, ImageTk
            im = Image.open(path).convert("RGBA").resize((13, 13), Image.Resampling.LANCZOS)
            mask = Image.new("L", (13, 13), 0)
            ImageDraw.Draw(mask).ellipse((0, 0, 12, 12), fill=255)
            im.putalpha(mask)
            photo = ImageTk.PhotoImage(im)
        except Exception:
            photo = None
        self._icon_cache[key] = photo
        return photo

    def _account_name(self, profile_dir: str) -> str:
        """Nome dell'account Chrome di quella cartella di profilo (dal Local State, letto al massimo ogni 2 minuti)."""
        if not profile_dir:
            return ""
        now = time.time()
        if now - getattr(self, "_profiles_at", 0.0) > 120:
            self._profiles_at = now
            try:
                import kestra_app_catalogo as catalogo
                self._profiles = {p["dir"]: p for p in catalogo.chrome_profiles()}
            except Exception:
                self._profiles = {}
        p = (getattr(self, "_profiles", None) or {}).get(profile_dir) or {}
        return str(p.get("email") or p.get("name") or profile_dir)

    def _group_icon(self, g: dict):
        for w in g["wins"]:
            ic = self._icon_for_title(str(w.get("title") or ""))
            if ic is not None:
                return ic
        if g.get("exe") == "chrome.exe":
            return self._icon_for_title("google chrome")
        return None

    def _group_header(self, g: dict) -> str:
        title = str(g["wins"][0].get("title") or "")
        name = title.rsplit(" - ", 1)[-1] if " - " in title else (g.get("exe") or title).replace(".exe", "")
        acc = self._account_name(g.get("profile", ""))
        return f"{name} · {acc}" if acc else name

    def _click_group(self, g: dict, btn):
        if self.preview:
            self.preview.close()
        if len(g["wins"]) == 1:
            self.send_action("toggle_window", {"id": g["rep"]})
        elif self.preview:  # più finestre: si sceglie dall'elenco
            self.preview.schedule_show_group(g, self._group_header(g), btn, delay=1)

    def _render_wins(self):
        for child in self.win_frame.winfo_children():
            child.destroy()
        self._win_btns = []
        mono = _font_name()
        pill_h = max(26, self.height - 14)
        groups = group_windows(self.wins[:40], self.active_hwnd)
        if not groups:
            return
        avail = max(120, int(self.win_frame.winfo_width() or 0) or max(320, self._screen[0] // 2))
        icon_w, gap = 38, 5
        max_fit = max(1, min(len(groups), avail // (icon_w + gap)))
        overflow = len(groups) - max_fit
        if overflow > 0 and max_fit > 1:
            max_fit -= 1
            overflow = len(groups) - max_fit
        for g in groups[:max_fit]:
            first = g["wins"][0]
            title = str(first.get("title") or "")
            ic = self._group_icon(g)
            badge = self._badge_for(g.get("badge", ""))
            btn = AppIconButton(
                self.win_frame, title=title, icon_img=ic, active=g["active"], badge_img=badge, count=len(g["wins"]),
                height=pill_h, width=icon_w,
                on_leave=lambda: self.preview.schedule_hide() if self.preview else None,
            )
            btn._command = lambda g=g, b=btn: self._click_group(g, b)
            if len(g["wins"]) == 1:
                btn.canvas.bind("<Button-3>", lambda _e, h=g["rep"]: (
                    self.preview.close() if self.preview else None, self.send_action("close_window", {"id": h})))
            else:
                btn.canvas.bind("<Button-3>", lambda _e, g=g, b=btn: self._click_group(g, b))
            btn._on_hover = lambda b, g=g, im=ic: self.preview.schedule_show_group(
                g, self._group_header(g), b, im) if self.preview else None
            btn.wid = g["rep"]
            btn.pack(side="left", padx=(0, gap))
            self._win_btns.append(btn)
        if overflow > 0:
            more = PillButton(
                self.win_frame, text=f"+{overflow}",
                command=self.menu.toggle,
                bg="#21102e", fg=LILLA, border="#5a2464",
                hover_bg="#341948", hover_fg=NEON, hover_border=NEON,
                font=(mono, 8, "bold"), height=pill_h, padx=9, radius=pill_h // 2, gloss=0.14
            )
            more.pack(side="left", padx=(0, gap))


def main():
    demo = "--demo" in sys.argv
    KestraBar(demo=demo).run()


if __name__ == "__main__":
    main()
