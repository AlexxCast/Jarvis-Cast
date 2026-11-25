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

# Palette cyberpunk ufficiale di Kestra (nero profondo, verde neon, viola)
BG = "#05020a"
BG_PANEL = "#0b0614"
BG_BTN = "#120a20"
BG_BTN_HOVER = "#1e1233"
BG_ACTIVE = "#132919"
BORDER = "#2a1845"
NEON = "#39ff14"
VIOLA = "#a855f7"
LILLA = "#d8b4fe"
TEXT = "#eef7f1"
MUTED = "#86c9a4"
DANGER = "#ff4fd8"

VOICE_STYLE = {
    "LISTENING": ("● ASCOLTA", NEON, "#0c2610"),
    "THINKING": ("◈ PENSA", VIOLA, "#1f1038"),
    "SPEAKING": ("◉ PARLA", "#00ff9b", "#09261b"),
    "WAITING": ("◆ PRONTO", MUTED, BG_BTN),
    "OFF": ("○ MUTO", "#666677", BG_BTN),
}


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
        win.configure(bg=NEON)
        win.attributes("-topmost", True)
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

        self.win = win
        self.selected_folder = ""
        self._render_folders()
        self._render_apps()
        self.bar._notify_hwnds()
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
        q = self.search_var.get() if self.search_var else ""
        apps = filter_apps(self.bar.folders, q, self.selected_folder)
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

    def _launch_first(self, _e=None):
        q = self.search_var.get() if self.search_var else ""
        apps = filter_apps(self.bar.folders, q, self.selected_folder)
        if apps:
            self._launch(apps[0].get("id", ""))

    def _launch(self, app_id: str):
        self.close()
        self.bar.send_action("launch", {"id": app_id})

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

    def run(self):
        import tkinter as tk
        fin.dpi_aware()
        self.height = bar_height_px()
        sw, sh = fin.screen()
        mono = _font_name()

        root = tk.Tk()
        root.title("Kestra Barra Start")
        root.overrideredirect(True)
        root.configure(bg=BG)
        root.attributes("-topmost", True)
        root.geometry(f"{sw}x{self.height}+0+{sh - self.height}")
        self.root = root
        self.menu = StartMenu(self)

        # Filo neon verde superiore (1px)
        tk.Frame(root, bg=NEON, height=1).pack(fill="x", side="top")

        main = tk.Frame(root, bg=BG)
        main.pack(fill="both", expand=True)

        # 1. Pulsante START Kestra
        start_btn = tk.Button(
            main, text="◆ KESTRA", command=self.menu.toggle,
            bg=VIOLA, fg="#ffffff", activebackground=NEON, activeforeground="#05020a",
            bd=0, relief="flat", font=(mono, 10, "bold"), padx=14, cursor="hand2"
        )
        start_btn.pack(side="left", fill="y", padx=(4, 6), pady=4)

        # 2. Indicatore stato voce Kestra (clic = mostra desktop Kestra)
        self.voice_btn = tk.Button(
            main, text="◆ PRONTO", command=lambda: self.send_action("desktop"),
            bg=BG_BTN, fg=MUTED, activebackground=BG_BTN_HOVER, activeforeground=NEON,
            bd=0, relief="flat", font=(mono, 8, "bold"), padx=10, cursor="hand2"
        )
        self.voice_btn.pack(side="left", fill="y", padx=(0, 8), pady=5)

        # 3. Lato destro: Mostra Desktop, Orologio, CPU/RAM/Batteria
        desk_strip = tk.Frame(main, bg=BORDER, width=10, cursor="hand2")
        desk_strip.pack(side="right", fill="y", padx=(4, 0))
        desk_strip.bind("<Button-1>", lambda _e: self.send_action("desktop"))
        desk_strip.bind("<Enter>", lambda _e: desk_strip.config(bg=NEON))
        desk_strip.bind("<Leave>", lambda _e: desk_strip.config(bg=BORDER))

        clock_box = tk.Frame(main, bg=BG, padx=10)
        clock_box.pack(side="right", fill="y")
        self.time_lbl = tk.Label(clock_box, text="--:--", bg=BG, fg=NEON, font=(mono, 10, "bold"))
        self.time_lbl.pack(anchor="e", pady=(3, 0))
        self.date_lbl = tk.Label(clock_box, text="", bg=BG, fg=MUTED, font=(mono, 7))
        self.date_lbl.pack(anchor="e")

        self.sys_lbl = tk.Label(main, text="CPU --  RAM --", bg=BG, fg=LILLA, font=(mono, 8), padx=8)
        self.sys_lbl.pack(side="right", fill="y")

        # 4. Centro: Finestre aperte
        self.win_frame = tk.Frame(main, bg=BG)
        self.win_frame.pack(side="left", fill="both", expand=True, padx=4, pady=4)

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
            self.wins = [{"id": 1, "title": "Google Chrome"}, {"id": 2, "title": "Visual Studio Code"}]
            self.active_hwnd = 1
            self.stats = {"cpu": 18, "ram": 46}
        else:
            self._notify_hwnds()
            threading.Thread(target=self._poll_loop, daemon=True, name="barra-poll").start()

        self._tick_ui()
        root.mainloop()
        self._stop = True

    def _notify_hwnds(self):
        if self.demo:
            return
        hwnds = [h for h in (self.hwnd, self.menu.hwnd if self.menu else 0) if h]
        threading.Thread(target=self._post_safe, args=("/os/barra/register", {"hwnds": hwnds, "height": self.height}), daemon=True).start()

    def _post_safe(self, path: str, payload: dict):
        try:
            _http_json(path, payload, timeout=1.0)
        except Exception:
            pass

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
                self.voice = str(d.get("state") or "WAITING").upper()
                self.stats = d.get("stats") or {}
                if d.get("hide"):
                    self._stop = True
                    if self.root:
                        self.root.after(0, self.root.destroy)
                    return
                if not self.folders or time.time() - apps_at > 30:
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
            time.sleep(0.65)

    def _tick_ui(self):
        if self._stop:
            return
        # Orologio e data
        self.time_lbl.config(text=time.strftime("%H:%M"))
        self.date_lbl.config(text=time.strftime("%d/%m/%Y"))

        # Stato voce Kestra
        txt, fg, bg = VOICE_STYLE.get(self.voice, VOICE_STYLE["WAITING"])
        self.voice_btn.config(text=txt, fg=fg, bg=bg)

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
            self.sys_lbl.config(text="  ".join(parts))

        # Finestre aperte (ridisegna solo se cambia qualcosa: zero sfarfallio, zero CPU)
        sig = (self.active_hwnd, tuple((w.get("id"), w.get("title")) for w in self.wins[:10]))
        if sig != self._last_wins_sig:
            self._last_wins_sig = sig
            self._render_wins()

        # Mantieni sempre sopra
        try:
            self.root.attributes("-topmost", True)
        except Exception:
            pass
        self.root.after(500, self._tick_ui)

    def _render_wins(self):
        import tkinter as tk
        for child in self.win_frame.winfo_children():
            child.destroy()
        mono = _font_name()
        for w in self.wins[:10]:
            wid = int(w.get("id") or 0)
            title = str(w.get("title") or "")
            short = (title[:22] + "…") if len(title) > 23 else title
            active = (wid == self.active_hwnd)
            cell = tk.Frame(self.win_frame, bg=NEON if active else BORDER, padx=1, pady=1)
            cell.pack(side="left", fill="y", padx=(0, 4))
            btn = tk.Button(
                cell, text=short,
                bg=BG_ACTIVE if active else BG_BTN,
                fg=NEON if active else TEXT,
                activebackground=BG_BTN_HOVER, activeforeground=NEON,
                bd=0, relief="flat", font=(mono, 8, "bold" if active else "normal"),
                padx=10, cursor="hand2",
                command=lambda h=wid: self.send_action("toggle_window", {"id": h})
            )
            btn.pack(fill="both", expand=True)
            btn.bind("<Button-3>", lambda _e, h=wid: self.send_action("close_window", {"id": h}))


def main():
    demo = "--demo" in sys.argv
    KestraBar(demo=demo).run()


if __name__ == "__main__":
    main()
