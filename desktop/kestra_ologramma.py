#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Contorno olografico sopra le finestre (Alessio, 25/11/2026, idea di Iron Man 2 adattata al monitor): una finestra Tk
trasparente sempre sopra, che non prende mai clic (WS_EX_TRANSPARENT), disegna:
- 'hover': la finestra che stai puntando, contorno azzurro sottile con gli angoli;
- 'grab': la finestra presa, contorno verde più spesso che pulsa;
- 'fling': mentre scivola dopo il lancio;
- l'anello che si riempie mentre premi per selezionare (0,5 s = selezione, 1,2 s = apri);
- l'accartocciamento: il contorno si stringe al centro e sparisce.
Tutto quello che arriva da altri thread passa da una coda: Tk si usa solo nel suo thread.
Se Tk non c'è o non parte, non fa niente (Kestra OS funziona lo stesso).
"""

import queue
import threading

KEY = "#010203"  # colore chiave: diventa trasparente vero
COLORS = {"hover": ("#39d0ff", 2), "grab": ("#3dff9a", 4), "fling": ("#3dff9a", 3), "crumple": ("#ff5ad1", 3)}


class Hologram:
    def __init__(self):
        self.q = queue.Queue()
        self.ready = threading.Event()
        self.ok = False
        self.hwnd = 0
        self._shown = None
        self._t = 0
        self._ring = None
        self._crumple = []
        self._visible = False
        self._dirty = True
        threading.Thread(target=self._run, daemon=True, name="ologramma").start()

    # ── da qualsiasi thread ──
    def frame(self, rect, mode="hover"):
        """Contorno su rect (x, y, w, h in pixel). rect None = niente contorno."""
        self.q.put(("frame", rect, mode))

    def ring(self, x, y, progress, stage=0):
        self.q.put(("ring", (x, y, progress, stage), None))

    def ring_off(self):
        self.q.put(("ring", None, None))

    def crumple(self, frames):
        self.q.put(("crumple", list(frames), None))

    def clear(self):
        self.q.put(("frame", None, None))
        self.q.put(("ring", None, None))

    # ── thread Tk ──
    def _run(self):
        try:
            import tkinter as tk
            root = tk.Tk()
            root.overrideredirect(True)
            root.configure(bg=KEY)
            root.attributes("-transparentcolor", KEY)
            root.attributes("-topmost", True)
            sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
            root.geometry(f"{sw}x{sh}+0+0")
            self.c = tk.Canvas(root, width=sw, height=sh, bg=KEY, highlightthickness=0, bd=0)
            self.c.pack()
            root.update_idletasks()
            self._click_through(root)
            root.withdraw()  # nascosta a riposo: 0% DWM/GPU quando non ci sono contorni o anelli da disegnare
            self._visible = False
            self.root, self.ok = root, True
        except Exception:
            self.ready.set()
            return
        self.ready.set()
        self._tick()
        root.mainloop()

    def _click_through(self, root):
        try:
            import ctypes
            u = ctypes.windll.user32
            h = u.GetParent(root.winfo_id()) or root.winfo_id()
            GWL_EXSTYLE = -20
            WS_EX_LAYERED, WS_EX_TRANSPARENT, WS_EX_TOOLWINDOW, WS_EX_NOACTIVATE = 0x80000, 0x20, 0x80, 0x8000000
            st = u.GetWindowLongW(h, GWL_EXSTYLE)
            u.SetWindowLongW(h, GWL_EXSTYLE, st | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)
            self.hwnd = int(h)
        except Exception:
            pass

    def _tick(self):
        changed = False
        try:
            while True:
                kind, a, b = self.q.get_nowait()
                if kind == "frame":
                    nxt = (a, b) if a else None
                    if nxt != self._shown:
                        self._shown = nxt
                        changed = True
                elif kind == "ring":
                    if a != self._ring:
                        self._ring = a
                        changed = True
                elif kind == "crumple":
                    self._crumple = a
                    self._shown = None
                    changed = True
        except queue.Empty:
            pass
        active = bool(self._crumple or self._shown or self._ring)
        if not active:
            if self._visible:
                self.c.delete("all")
                self.root.withdraw()
                self._visible = False
            self.root.after(120, self._tick)
            return
        if not self._visible:
            self.root.deiconify()
            self._visible = True
            changed = True
        animating = bool(self._crumple or (self._shown and self._shown[1] == "grab"))
        if changed or animating:
            self._t += 1
            self._draw()
        self.root.after(25 if (animating or self._ring) else 60, self._tick)

    def _draw(self):
        c = self.c
        c.delete("all")
        if self._crumple:
            self._box(self._crumple.pop(0), "crumple")
        elif self._shown:
            self._box(*self._shown)
        if self._ring:
            x, y, p, stage = self._ring
            r = 26
            col = "#3dff9a" if stage else "#39d0ff"
            c.create_oval(x - r, y - r, x + r, y + r, outline="#16324a", width=5)
            if p > 0:
                c.create_arc(x - r, y - r, x + r, y + r, start=90, extent=-359.9 * min(1.0, p), style="arc", outline=col, width=5)
            if stage:  # selezionato: puntino pieno; tenendo ancora si riempie l'anello di "apri"
                c.create_oval(x - 6, y - 6, x + 6, y + 6, fill=col, outline="")

    def _box(self, rect, mode):
        import math
        x, y, w, h = (int(v) for v in rect)
        col, width = COLORS.get(mode, COLORS["hover"])
        if mode == "grab":
            width += int(1.5 + 1.5 * math.sin(self._t / 4))  # pulsa: la mano "tiene" la finestra
        c = self.c
        c.create_rectangle(x - 3, y - 3, x + w + 3, y + h + 3, outline="#0b3b4a", width=width + 4)  # alone
        c.create_rectangle(x, y, x + w, y + h, outline=col, width=width)
        L = max(14, min(w, h) // 8)
        for cx, cy, dx, dy in ((x, y, 1, 1), (x + w, y, -1, 1), (x, y + h, 1, -1), (x + w, y + h, -1, -1)):
            c.create_line(cx, cy, cx + dx * L, cy, fill="#e8fbff", width=width + 1)
            c.create_line(cx, cy, cx, cy + dy * L, fill="#e8fbff", width=width + 1)
