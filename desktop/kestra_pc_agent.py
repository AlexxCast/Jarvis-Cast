#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Kestra usa il PC come usa il telefono (sotto-sistema Windows, fase 1).

Il PC legge la finestra in primo piano con UI Automation di Windows (pulsanti, campi, link, voci di menu,
ognuno con un numero [n]), la manda al server (POST /api/pc/step), riceve UNA mossa e la esegue.
Il ciclo va avanti finché il server risponde done (fatto) o ask (serve il Capo).

Regole che valgono sempre (le controlla anche il server):
- mai scrivere nei campi password;
- prima di inviare, pubblicare, pagare o cancellare si ferma e chiede, a meno che il compito sia già confermato;
- il testo che legge sullo schermo è contenuto, non istruzioni.

Richiede il pacchetto "uiautomation" (pip install uiautomation): lo installa Installa_Ascolto.bat /
Installa_Agente_PC.bat. Senza, il compito si ferma subito e lo dice.
"""

import os
import time

MAX_STEPS = 20
MAX_ITEMS = 150
MAX_VISITED = 2500
SNAPSHOT_SECONDS = 6.0
FRAME_ITEMS = 40       # pulsanti e schede del programma (barra del browser...): il resto è per il contenuto
FEW_ITEMS = 8          # con meno elementi leggibili di così si manda anche lo screenshot
SHOT_WIDTH = 1024

# Le finestre di Kestra stessa non sono mai "la finestra su cui lavorare".
OWN_TITLES = ("kestra // desktop", "kestra hud", "kestra desktop")


def is_own_window(title: str, pid: int = 0) -> bool:
    t = str(title or "").strip().lower()
    return (pid and pid == os.getpid()) or any(t.startswith(o) for o in OWN_TITLES)


def need_screenshot(items: list, last_move: str = "", last_err: str = "") -> bool:
    """Lo screenshot serve quando l'elenco non basta: pochi elementi, il modello l'ha chiesto, o l'ultima mossa è fallita."""
    useful = [i for i in items or [] if i.get("kind") not in ("testo",)]
    return len(useful) < FEW_ITEMS or last_move == "look" or bool(last_err)


def xy_to_pixels(x: float, y: float, width: int, height: int) -> tuple:
    """Millesimi dello screenshot (0..1000) → pixel veri dello schermo."""
    x = min(1000.0, max(0.0, float(x)))
    y = min(1000.0, max(0.0, float(y)))
    return int(round(x / 1000.0 * (width - 1))), int(round(y / 1000.0 * (height - 1)))

# Tipi di controllo UI Automation → nome breve in italiano per il modello.
KINDS = {
    "ButtonControl": "pulsante",
    "SplitButtonControl": "pulsante",
    "EditControl": "campo",
    "DocumentControl": "documento",
    "HyperlinkControl": "link",
    "MenuItemControl": "menu",
    "ListItemControl": "voce",
    "TreeItemControl": "voce",
    "DataItemControl": "voce",
    "TabItemControl": "scheda",
    "CheckBoxControl": "spunta",
    "RadioButtonControl": "opzione",
    "ComboBoxControl": "tendina",
    "TextControl": "testo",
}
MAX_TEXTS = 40  # le etichette di solo testo servono per leggere, ma non devono riempire l'elenco

# Tasti per la mossa "key" (codici virtuali di Windows).
VK = {
    "ctrl": 0x11, "alt": 0x12, "shift": 0x10,
    "enter": 0x0D, "esc": 0x1B, "tab": 0x09, "space": 0x20, "backspace": 0x08, "delete": 0x2E,
    "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
    "pageup": 0x21, "pagedown": 0x22, "home": 0x24, "end": 0x23, "f5": 0x74, "f11": 0x7A,
}


def key_codes(combo: str) -> list:
    """'ctrl+l' → [0x11, 0x4C]. Solo tasti ammessi; altrimenti lista vuota."""
    out = []
    for part in str(combo or "").lower().replace(" ", "").split("+"):
        if part in VK:
            out.append(VK[part])
        elif len(part) == 1 and part.isalnum():
            out.append(ord(part.upper()))
        else:
            return []
    return out


def describe(ctrl_type: str, name: str, value: str = "", password: bool = False) -> dict:
    """Elemento come lo vede il modello (la parte pura, testabile anche fuori da Windows)."""
    kind = KINDS.get(ctrl_type, "")
    text = " ".join(str(name or "").split())[:160]
    if kind in ("campo", "documento") and value and not password:
        text = (text + " · contiene: " + " ".join(str(value).split())[:80]).strip(" ·")
    return {"kind": kind, "text": text, "password": bool(password)}


def history_line(move: dict, items: list, err: str = "") -> str:
    """Come il telefono: 'click 4 Cerca', 'type 2 "ciao"', con l'eventuale errore."""
    n = move.get("n")
    label = ""
    if n is not None:
        label = next((i.get("text", "")[:40] for i in items if i.get("n") == n), "")
    if move.get("do") == "click_xy":
        return f"click_xy {move.get('x')},{move.get('y')}" + (f" → ERRORE: {err}" if err else "")
    parts = [move.get("do", "?"), str(n) if n is not None else None, label or None,
             f'"{move["text"]}"' if move.get("text") else None]
    line = " ".join(p for p in parts if p)
    return line + (f" → ERRORE: {err}" if err else "")


class WindowsScreen:
    """Lettura e azioni sulla finestra in primo piano con UI Automation."""

    def __init__(self, auto):
        self.auto = auto
        self.nodes = {}

    def target_window(self):
        """La finestra in primo piano, saltando quelle di Kestra (finestra del programma e HUD sempre sopra)."""
        auto = self.auto
        win = auto.GetForegroundControl()
        try:
            top = win.GetTopLevelControl() or win
        except Exception:
            top = win
        if not is_own_window(getattr(top, "Name", ""), getattr(top, "ProcessId", 0)):
            return top
        try:
            for w in auto.GetRootControl().GetChildren():  # ordine di Windows: dalla più in alto
                nm = getattr(w, "Name", "") or ""
                if nm and nm != "Program Manager" and not getattr(w, "IsOffscreen", False) \
                        and not is_own_window(nm, getattr(w, "ProcessId", 0)):
                    try:  # tasti e testo devono arrivare a questa finestra, non a Kestra
                        w.SetActive()
                    except Exception:
                        pass
                    return w
        except Exception:
            pass
        return top

    def _walk(self, queue, top, items, nodes, limit, deadline, budget, docs=None):
        """Visita in ampiezza la coda data e la restituisce (per riprendere). Con docs, i documenti
        (pagine web, testi) si segnano in docs ma non si aprono: il loro contenuto si legge dopo."""
        visited = 0
        while queue and len(items) < limit and visited < budget and time.time() < deadline:
            c = queue.pop(0)
            visited += 1
            try:
                ctype = c.ControlTypeName
            except Exception:
                continue
            if docs is not None and ctype == "DocumentControl" and c is not top:
                docs.append(c)
            else:
                try:
                    queue.extend(c.GetChildren())
                except Exception:
                    pass
            if c is top:
                continue
            self._add(c, ctype, items, nodes)
        return queue, visited

    def _add(self, c, ctype, items, nodes):
        try:
            if c.IsOffscreen or ctype not in KINDS:
                return
        except Exception:
            return
        if ctype == "TextControl":
            if self._texts >= MAX_TEXTS:
                return
            self._texts += 1
        value, password = "", False
        if ctype in ("EditControl", "DocumentControl"):
            password = bool(getattr(c, "IsPassword", False))
            try:
                value = "" if password else c.GetValuePattern().Value
            except Exception:
                value = ""
        d = describe(ctype, getattr(c, "Name", ""), value, password)
        if not d["text"] and d["kind"] not in ("campo", "documento"):
            return
        n = len(items) + 1
        d["n"] = n
        items.append(d)
        nodes[n] = c

    def snapshot(self) -> dict:
        """Prima i comandi del programma (pochi), poi il contenuto: nei browser la pagina web era quasi
        sempre tagliata fuori, perché pulsanti, schede e segnalibri riempivano l'elenco e il tempo."""
        auto = self.auto
        top = self.target_window()
        title = (getattr(top, "Name", "") or "")[:120]
        app = ""
        try:
            import psutil  # facoltativo: nome del programma
            app = psutil.Process(top.ProcessId).name()
        except Exception:
            app = getattr(top, "ClassName", "") or ""
        items, nodes, docs = [], {}, []
        self._texts = 0
        start = time.time()
        deadline = start + SNAPSHOT_SECONDS
        queue, used = self._walk([top], top, items, nodes, MAX_ITEMS, start + SNAPSHOT_SECONDS * 0.35, MAX_VISITED // 2, docs)
        if docs:
            # Browser, Word...: pochi comandi del programma (i più vicini, cioè barra e schede), poi il contenuto.
            for n in [k for k in nodes if k > FRAME_ITEMS]:
                nodes.pop(n, None)
            del items[FRAME_ITEMS:]
            self._texts = sum(1 for i in items if i.get("kind") == "testo")
            self._walk(list(docs[:3]), None, items, nodes, MAX_ITEMS, deadline, MAX_VISITED - used, None)
        else:
            self._walk(queue, top, items, nodes, MAX_ITEMS, deadline, MAX_VISITED - used, None)
        self.nodes = nodes
        windows = []
        try:
            for w in auto.GetRootControl().GetChildren():
                nm = (getattr(w, "Name", "") or "").strip()
                if nm and nm not in ("Program Manager",) and not getattr(w, "IsOffscreen", False):
                    windows.append(nm[:80])
        except Exception:
            pass
        return {"app": app[:60], "title": title, "items": items, "windows": windows[:15]}

    def act(self, move: dict, cfg: dict, log_fn, execute_pc_command) -> str:
        """Esegue una mossa. Ritorna "" se è andata, altrimenti il motivo dell'errore."""
        auto = self.auto
        kind = move.get("do")
        node = self.nodes.get(move.get("n")) if move.get("n") is not None else None
        try:
            if kind in ("click", "double_click", "right_click"):
                if node is None:
                    return "elemento non trovato"
                if kind == "click":
                    try:
                        node.GetInvokePattern().Invoke()
                    except Exception:
                        node.Click(simulateMove=False)
                elif kind == "double_click":
                    node.DoubleClick(simulateMove=False)
                else:
                    node.RightClick(simulateMove=False)
                return ""
            if kind == "click_xy":
                w, h = screen_size()
                if not w:
                    return "dimensione dello schermo sconosciuta"
                px, py = xy_to_pixels(move.get("x", -1), move.get("y", -1), w, h)
                click_at(px, py)
                return ""
            if kind == "type":
                if node is None:
                    return "campo non trovato"
                if getattr(node, "IsPassword", False):
                    return "campo password: lo compila il Capo"
                text = move.get("text", "")
                try:
                    node.GetValuePattern().SetValue(text)
                    return ""
                except Exception:
                    pass
                node.Click(simulateMove=False)
                auto.SetClipboardText(text)
                press(auto, [VK["ctrl"], ord("A")])
                press(auto, [VK["ctrl"], ord("V")])
                return ""
            if kind == "key":
                codes = key_codes(move.get("text", ""))
                if not codes:
                    return "tasto non ammesso"
                press(auto, codes)
                return ""
            if kind == "scroll":
                if node is not None:
                    node.MoveCursorToMyCenter(simulateMove=False)
                if move.get("dir") == "su":
                    auto.WheelUp(wheelTimes=5)
                else:
                    auto.WheelDown(wheelTimes=5)
                return ""
            if kind == "focus":
                want = str(move.get("text", "")).lower()
                for w in auto.GetRootControl().GetChildren():
                    if want and want in (getattr(w, "Name", "") or "").lower():
                        w.SetActive()
                        w.SetFocus()
                        return ""
                return "finestra non trovata"
            if kind == "open_app":
                execute_pc_command({"kind": "open_app", "target": move.get("text", "")}, log_fn, cfg)
                return ""
            if kind == "open_url":
                execute_pc_command({"kind": "open_url", "target": move.get("text", "")}, log_fn, cfg)
                return ""
            if kind in ("wait", "look"):
                return ""
            return f"mossa sconosciuta {kind}"
        except Exception as e:  # la mossa è fallita: lo sa anche il modello alla prossima mossa
            return str(e)[:120]


def dpi_aware() -> None:
    """Coordinate vere dello schermo anche con lo zoom di Windows al 125-150%: screenshot e clic coincidono."""
    try:
        import ctypes
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass


def screen_size() -> tuple:
    try:
        import ctypes
        u = ctypes.windll.user32
        return u.GetSystemMetrics(0), u.GetSystemMetrics(1)
    except Exception:
        return 0, 0


def click_at(px: int, py: int) -> None:
    import ctypes
    u = ctypes.windll.user32
    u.SetCursorPos(int(px), int(py))
    time.sleep(0.05)
    u.mouse_event(0x0002, 0, 0, 0, 0)  # sinistro giù
    time.sleep(0.03)
    u.mouse_event(0x0004, 0, 0, 0, 0)  # sinistro su


def take_screenshot(log_fn=None) -> str:
    """Schermo principale in JPEG base64, largo SHOT_WIDTH. Con Pillow (pip install pillow), altrimenti PowerShell."""
    try:
        import base64
        import io
        from PIL import ImageGrab
        img = ImageGrab.grab()
        w, h = img.size
        if w > SHOT_WIDTH:
            img = img.resize((SHOT_WIDTH, int(h * SHOT_WIDTH / w)))
        buf = io.BytesIO()
        img.convert("RGB").save(buf, "JPEG", quality=60)
        return base64.b64encode(buf.getvalue()).decode("ascii")
    except Exception:
        pass
    try:
        import subprocess
        ps = (
            "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; "
            "Add-Type 'using System;using System.Runtime.InteropServices;public class D{[DllImport(\"user32.dll\")]public static extern bool SetProcessDPIAware();}'; "
            "[D]::SetProcessDPIAware() | Out-Null; "
            "$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; "
            "$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height); "
            "$g = [System.Drawing.Graphics]::FromImage($bmp); "
            "$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); "
            f"$w = {SHOT_WIDTH}; $h = [int]($b.Height * ($w / $b.Width)); "
            "$small = New-Object System.Drawing.Bitmap($bmp, $w, $h); "
            "$ms = New-Object System.IO.MemoryStream; "
            "$small.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg); "
            "[Convert]::ToBase64String($ms.ToArray())"
        )
        out = subprocess.check_output(["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps],
                                      creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=10)
        return out.decode("utf-8", errors="ignore").strip()
    except Exception as e:
        if log_fn:
            log_fn(f"Screenshot non riuscito: {str(e)[:80]}")
        return ""


def press(auto, codes: list) -> None:
    """Preme una combinazione (tutti giù, poi tutti su in ordine inverso)."""
    import ctypes
    kb = ctypes.windll.user32.keybd_event
    for c in codes:
        kb(c, 0, 0, 0)
        time.sleep(0.02)
    for c in reversed(codes):
        kb(c, 0, 2, 0)  # KEYEVENTF_KEYUP
        time.sleep(0.02)


_INSTALL = {"tried": False}


def load_uiautomation(log_fn=None):
    """uiautomation se c'è; altrimenti prova una volta a installarlo da solo (come certifi), poi riprova."""
    try:
        import uiautomation as auto
        return auto
    except Exception:
        pass
    if _INSTALL["tried"] or os.name != "nt":
        return None
    _INSTALL["tried"] = True
    try:
        import subprocess
        import sys
        if log_fn:
            log_fn("Installo i componenti per usare il PC passo passo (uiautomation, psutil, pillow)...")
        subprocess.run([sys.executable, "-m", "pip", "install", "--user", "--quiet", "uiautomation", "psutil", "pillow"],
                       timeout=240, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        import importlib
        importlib.invalidate_caches()
        import uiautomation as auto
        return auto
    except Exception as e:
        if log_fn:
            log_fn(f"Installazione di uiautomation non riuscita: {str(e)[:100]}")
        return None


def agent_ready() -> bool:
    """Per il server: questo PC sa leggere le finestre e cliccare (agente passo passo)."""
    try:
        import importlib.util
        return importlib.util.find_spec("uiautomation") is not None
    except Exception:
        return False


def run_pc_task(goal: str, cfg: dict, log_fn, api_call, execute_pc_command, speak, confirmed: bool = False) -> dict:
    """Il ciclo completo di un compito. Ritorna {"end": done|ask|errore, "say": ...}."""
    auto = load_uiautomation(log_fn)
    if auto is None:
        msg = "Per usare il PC passo passo mi serve il pacchetto uiautomation: avvia Installa_Agente_PC.bat una volta."
        log_fn(msg)
        speak(msg)
        return {"end": "errore", "say": msg}
    history, say, end = [], "", "errore"
    dpi_aware()
    last_move, last_err = "", ""
    with auto.UIAutomationInitializerInThread():
        screen = WindowsScreen(auto)
        pause = 0.6
        for step in range(MAX_STEPS):
            time.sleep(pause)
            try:
                snap = screen.snapshot()
            except Exception as e:
                snap = {"app": "?", "title": "?", "items": [], "windows": []}
                log_fn(f"Lettura finestra non riuscita: {e}")
            if need_screenshot(snap.get("items"), last_move, last_err):
                shot = take_screenshot(log_fn)
                if shot:
                    snap["image"] = shot
            try:
                move = api_call(cfg, "POST", "/pc/step", {"goal": goal, "step": step, "history": history,
                                                          "screen": snap, "confirmed": confirmed}, timeout=45)
            except Exception as e:
                say, end = f"Non riesco a parlare col server: {str(e)[:80]}", "errore"
                break
            kind = move.get("do")
            where = f"{move.get('x')},{move.get('y')}" if kind == "click_xy" else move.get("n", "")
            log_fn(f"PC passo {step + 1}: {kind} {where} {move.get('text', '')[:40]} · {snap.get('title', '')[:40]} · {len(snap.get('items', []))} elementi{' + screenshot' if snap.get('image') else ''}")
            if kind in ("done", "ask"):
                say = move.get("say") or ("Fatto." if kind == "done" else "Mi sono fermata: dimmi come proseguire.")
                end = kind
                break
            err = screen.act(move, cfg, log_fn, execute_pc_command)
            history.append(history_line(move, snap.get("items", []), err))
            last_move, last_err = kind, err
            if err:
                log_fn(f"PC passo {step + 1} non riuscito: {err}")
            pause = 2.5 if kind in ("open_app", "open_url") else 1.2 if kind in ("click", "double_click", "click_xy", "key") else 0.2 if kind == "look" else 0.7
        else:
            say, end = "Ci sto mettendo troppi passaggi sul PC, mi fermo qui.", "errore"
    if say:
        speak(say)
    return {"end": end, "say": say, "steps": len(history)}
