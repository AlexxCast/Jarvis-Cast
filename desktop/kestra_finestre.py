#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Finestre di Windows per Kestra OS: trovarle, spostarle, ingrandirle, e tenere Kestra come desktop.

Perché "desktop" e non "sostituto di Windows" (24/11/2026): Kestra OS gira SOPRA Windows. Il kernel, i driver e
le app restano quelli di Windows; Kestra prende il posto del desktop (lo sfondo con le icone):
- la finestra di Kestra copre tutto lo schermo ma resta SEMPRE sotto le altre finestre (come il desktop vero):
  un controllo ogni 250 ms la rimette subito sopra il desktop di Explorer senza rubare il fuoco (SWP_NOACTIVATE);
- le icone del desktop di Explorer si nascondono (e tornano quando Kestra OS si chiude);
- la barra delle applicazioni resta, a meno di attivare "modalità totale" (config os_taskbar=false);
- Win+D (mostra desktop) riduce tutto: Kestra OS si rimette subito in vista.
Non si tocca la chiave di registro Winlogon\\Shell: se Kestra si chiudesse male il PC resterebbe senza desktop.
"""

import ctypes
import os

IS_WIN = os.name == "nt"
if IS_WIN:
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    user32.WindowFromPoint.argtypes = [wintypes.POINT]
    user32.WindowFromPoint.restype = wintypes.HWND
    user32.GetAncestor.restype = wintypes.HWND
    user32.FindWindowW.restype = wintypes.HWND
    user32.FindWindowExW.restype = wintypes.HWND
    user32.GetForegroundWindow.restype = wintypes.HWND

HWND_BOTTOM = 1
SWP_NOSIZE, SWP_NOMOVE, SWP_NOACTIVATE, SWP_NOZORDER, SWP_SHOWWINDOW = 0x1, 0x2, 0x10, 0x4, 0x40
SW_HIDE, SW_SHOW, SW_MINIMIZE, SW_MAXIMIZE, SW_RESTORE, SW_SHOWNOACTIVATE = 0, 5, 6, 3, 9, 4
GA_ROOT = 2
SKIP_CLASSES = {"Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "SHELLDLL_DefView",
                "Windows.UI.Core.CoreWindow", "NotifyIconOverflowWindow", "TaskListThumbnailWnd"}


def screen() -> tuple:
    """(larghezza, altezza) dello schermo principale in pixel fisici."""
    if not IS_WIN:
        return 1920, 1080
    return user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)


def dpi_aware() -> None:
    if not IS_WIN:
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            user32.SetProcessDPIAware()
        except Exception:
            pass


def class_name(hwnd) -> str:
    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, buf, 256)
    return buf.value


def title(hwnd) -> str:
    n = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    return buf.value


def rect(hwnd) -> tuple:
    r = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return r.left, r.top, r.right - r.left, r.bottom - r.top


def window_at(x: int, y: int, exclude=()) -> int:
    """La finestra vera (non il desktop, non la barra, non Kestra) sotto il punto dello schermo."""
    if not IS_WIN:
        return 0
    h = user32.WindowFromPoint(wintypes.POINT(int(x), int(y)))
    h = user32.GetAncestor(h, GA_ROOT) if h else 0
    if not h or h in exclude or class_name(h) in SKIP_CLASSES:
        return 0
    return h


def is_max(hwnd) -> bool:
    return bool(user32.IsZoomed(hwnd))


def move(hwnd, x, y, w=None, h=None) -> None:
    if not hwnd:
        return
    if is_max(hwnd):  # una finestra a tutto schermo prima torna normale, se no non si sposta
        user32.ShowWindow(hwnd, SW_RESTORE)
    if w is None or h is None:
        _, _, w, h = rect(hwnd)
    user32.SetWindowPos(hwnd, 0, int(x), int(y), max(160, int(w)), max(100, int(h)), SWP_NOZORDER | SWP_NOACTIVATE)


def toggle_max(hwnd) -> None:
    if hwnd:
        user32.ShowWindow(hwnd, SW_RESTORE if is_max(hwnd) else SW_MAXIMIZE)


def set_cursor(x: int, y: int) -> None:
    """Il cursore vero di Windows segue la mano: così cerchio della mano e freccia del mouse coincidono."""
    if IS_WIN:
        user32.SetCursorPos(int(x), int(y))


def cursor_pos():
    """Dove è adesso il cursore di Windows (lo muove la mano o il mouse). None fuori da Windows."""
    if not IS_WIN:
        return None
    pt = wintypes.POINT()
    return (pt.x, pt.y) if user32.GetCursorPos(ctypes.byref(pt)) else None


def click(x: int, y: int, double: bool = False) -> None:
    """Clic vero del mouse nel punto dello schermo (la mano fa da mouse)."""
    if not IS_WIN:
        return
    user32.SetCursorPos(int(x), int(y))
    for _ in range(2 if double else 1):
        user32.mouse_event(0x2, 0, 0, 0, 0)  # sinistro giù
        user32.mouse_event(0x4, 0, 0, 0, 0)  # sinistro su


def scroll(notches: float) -> None:
    """Rotellina del mouse dove è il cursore: positivo = su (come girarla in avanti). Frazioni di scatto = scorrimento
    morbido (le app moderne lo seguono; quelle vecchie sommano finché arrivano a uno scatto)."""
    d = int(round(float(notches or 0) * 120))
    if IS_WIN and d:
        user32.mouse_event(0x0800, 0, 0, ctypes.c_ulong(d & 0xFFFFFFFF), 0)  # MOUSEEVENTF_WHEEL


def mouse_down() -> None:
    if IS_WIN:
        user32.mouse_event(0x2, 0, 0, 0, 0)


def mouse_up() -> None:
    if IS_WIN:
        user32.mouse_event(0x4, 0, 0, 0, 0)


def snap_window(x: int, y: int, exclude=()) -> tuple:
    """Aggancio sulle finestre di Windows: sulla barra del titolo il puntatore resta a metà altezza della barra (presa
    ferma per spostarla) e sui tre pulsanti in alto a destra (riduci, ingrandisci, chiudi) va al loro centro."""
    h = window_at(x, y, exclude)
    if not h:
        return x, y, 0
    left, top, w, hh = rect(h)
    bar = 34 if not is_max(h) else 30
    if top <= y < top + bar + 6 and w > 200:
        cy = top + bar // 2
        for k in (1, 2, 3):  # pulsanti larghi circa 46 px da destra: chiudi, ingrandisci, riduci
            cx = left + w - 46 * k + 23
            if abs(x - cx) <= 23:
                return cx, cy, h
        return x, cy, h
    return x, y, h


def foreground(exclude=()) -> int:
    """La finestra in primo piano, se è una finestra vera (non il desktop, non Kestra OS)."""
    if not IS_WIN:
        return 0
    h = user32.GetForegroundWindow()
    if not h or h in exclude or class_name(h) in SKIP_CLASSES:
        wins = app_windows(exclude)
        return wins[0][0] if wins else 0
    return h


def close(hwnd) -> None:
    """Chiude la finestra come con la X (l'app può ancora chiedere "vuoi salvare?")."""
    if IS_WIN and hwnd:
        user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE


def minimize(hwnd) -> None:
    if hwnd:
        user32.ShowWindow(hwnd, SW_MINIMIZE)


def minimize_to(hwnd, rect) -> None:
    """Riduce a icona e, quando la riapri, la finestra torna in rect (x, y, w, h): dopo un lancio fuori schermo."""
    if not (IS_WIN and hwnd):
        return
    class WP(ctypes.Structure):
        _fields_ = [("length", wintypes.UINT), ("flags", wintypes.UINT), ("showCmd", wintypes.UINT),
                    ("ptMin", wintypes.POINT), ("ptMax", wintypes.POINT), ("rc", wintypes.RECT)]
    wp = WP()
    wp.length = ctypes.sizeof(WP)
    if user32.GetWindowPlacement(hwnd, ctypes.byref(wp)):
        x, y, w, h = (int(v) for v in rect)
        wp.rc = wintypes.RECT(x, y, x + w, y + h)
        wp.showCmd = SW_MINIMIZE
        user32.SetWindowPlacement(hwnd, ctypes.byref(wp))
    else:
        minimize(hwnd)


def focus(hwnd) -> None:
    if not hwnd:
        return
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, SW_RESTORE)
    # Windows dà il primo piano solo a chi ha appena premuto un tasto: un Alt finto sblocca SetForegroundWindow.
    user32.keybd_event(0x12, 0, 0, 0)
    user32.keybd_event(0x12, 0, 2, 0)
    user32.SetForegroundWindow(hwnd)


def left_button_down() -> bool:
    """Tasto sinistro del mouse premuto adesso (vale anche durante il trascinamento di un file, quando le finestre
    sotto il cursore non ricevono più gli eventi del mouse)."""
    if not IS_WIN:
        return False
    try:
        vk = 0x02 if user32.GetSystemMetrics(23) else 0x01  # SM_SWAPBUTTON: mouse per mancini
        return bool(user32.GetAsyncKeyState(vk) & 0x8000)
    except Exception:
        return False


def moving_window() -> bool:
    """True se Windows sta spostando o ridimensionando una finestra col mouse (non è un file trascinato)."""
    if not IS_WIN:
        return False
    try:
        class GUITHREADINFO(ctypes.Structure):
            _fields_ = [("cbSize", wintypes.DWORD), ("flags", wintypes.DWORD), ("hwndActive", wintypes.HWND),
                        ("hwndFocus", wintypes.HWND), ("hwndCapture", wintypes.HWND), ("hwndMenuOwner", wintypes.HWND),
                        ("hwndMoveSize", wintypes.HWND), ("hwndCaret", wintypes.HWND), ("rcCaret", wintypes.RECT)]
        gi = GUITHREADINFO()
        gi.cbSize = ctypes.sizeof(GUITHREADINFO)
        if user32.GetGUIThreadInfo(0, ctypes.byref(gi)):
            return bool(gi.flags & 0x2 or gi.hwndMoveSize)  # GUI_INMOVESIZE
    except Exception:
        pass
    return False


def raise_for_drop(hwnd) -> None:
    """Come la barra di Windows quando ci passi sopra con un file: la finestra torna su (anche se era ridotta) e va
    sopra le altre, così il file si lascia lì dentro. Niente Alt finto (durante il trascinamento cambierebbe
    "sposta/copia" in "crea collegamento") e senza rubare il trascinamento in corso."""
    if not (IS_WIN and hwnd):
        return
    hwnd = int(hwnd)
    try:
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 4)  # SW_SHOWNOACTIVATE: ripristina senza attivare
        flags = 0x0001 | 0x0002 | 0x0010 | 0x0040  # NOSIZE | NOMOVE | NOACTIVATE | SHOWWINDOW
        user32.SetWindowPos(hwnd, -1, 0, 0, 0, 0, flags)  # HWND_TOPMOST e subito dopo NOTOPMOST: sale in cima
        user32.SetWindowPos(hwnd, -2, 0, 0, 0, 0, flags)
        user32.SetForegroundWindow(hwnd)  # se Windows lo permette diventa anche attiva; se no resta comunque sopra
    except Exception:
        pass


def app_windows(exclude=()) -> list:
    """Finestre come nell'Alt+Tab: visibili, con titolo, non strumenti, non Kestra OS. [(hwnd, titolo)]"""
    if not IS_WIN:
        return []
    out = []
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(h, _):
        if user32.IsWindowVisible(h) and h not in exclude and user32.GetWindowTextLengthW(h) > 0:
            ex = user32.GetWindowLongW(h, -20)
            if not ex & 0x80 and class_name(h) not in SKIP_CLASSES:  # WS_EX_TOOLWINDOW
                out.append((h, title(h)))
        return True

    user32.EnumWindows(WNDENUMPROC(cb), 0)
    return out


def cycle(direction: int, exclude=()) -> None:
    wins = [h for h, _ in app_windows(exclude)]
    if len(wins) < 2:
        if wins:
            focus(wins[0])
        return
    # EnumWindows va dall'alto in basso: la successiva è la seconda, la precedente l'ultima
    focus(wins[1] if direction > 0 else wins[-1])


def show_desktop_mode(exclude=()) -> None:
    """Riduce tutte le finestre (come Win+D) lasciando Kestra OS."""
    for h, _ in app_windows(exclude):
        user32.ShowWindow(h, 7)  # SW_SHOWMINNOACTIVE


# ── Kestra come desktop ──
def keep_bottom(hwnd) -> None:
    """Kestra subito sopra il desktop di Explorer e sotto tutte le altre finestre.

    HWND_BOTTOM da solo non va: metterebbe Kestra SOTTO Progman (il desktop vero), quindi invisibile.
    Si cerca la prima finestra sopra Progman e i WorkerW (lo sfondo) e ci si mette appena sotto di lei."""
    if not hwnd:
        return
    if user32.IsIconic(hwnd):  # Win+D o "riduci tutto": il desktop non sparisce
        user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)
    GW_HWNDPREV = 3
    user32.GetWindow.restype = wintypes.HWND
    prog = user32.FindWindowW("Progman", None)
    above = user32.GetWindow(prog, GW_HWNDPREV) if prog else 0
    while above and above != hwnd and class_name(above) in ("WorkerW", "Progman"):
        above = user32.GetWindow(above, GW_HWNDPREV)
    if above == hwnd:
        return  # già al posto giusto
    after = above if above else HWND_BOTTOM
    user32.SetWindowPos(hwnd, after, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)


def as_desktop_window(hwnd) -> None:
    """Kestra OS non compare nella barra delle applicazioni né in Alt+Tab, come il desktop vero."""
    if not (IS_WIN and hwnd):
        return
    ex = user32.GetWindowLongW(hwnd, -20)
    user32.SetWindowLongW(hwnd, -20, (ex | 0x80) & ~0x40000)  # + WS_EX_TOOLWINDOW, - WS_EX_APPWINDOW


def _icons_view():
    prog = user32.FindWindowW("Progman", None)
    view = user32.FindWindowExW(prog, 0, "SHELLDLL_DefView", None)
    if not view:  # con lo sfondo a presentazione le icone stanno in un WorkerW
        w = 0
        while True:
            w = user32.FindWindowExW(0, w, "WorkerW", None)
            if not w:
                break
            view = user32.FindWindowExW(w, 0, "SHELLDLL_DefView", None)
            if view:
                break
    return user32.FindWindowExW(view, 0, "SysListView32", None) if view else 0


def desktop_icons(show: bool) -> None:
    if IS_WIN:
        lv = _icons_view()
        if lv:
            user32.ShowWindow(lv, SW_SHOW if show else SW_HIDE)


_STYLED_HWNDS: dict = {}  # hwnd -> active (bool), così DWM viene chiamato solo quando cambia qualcosa


def _bgr(hex_color: str) -> int:
    """Converte #RRGGBB nel formato COLORREF (0x00BBGGRR) richiesto da Windows DWM."""
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return (b << 16) | (g << 8) | r


def style_kestra_window(hwnd, active: bool = False) -> None:
    """Applica il tema Kestra (barra titolo ossidiana-viola, testo lilla, bordo verde/viola, angoli arrotondati)
    via DWM nativo di Windows 11 a Chrome, Google e qualsiasi altra app aperta."""
    if not IS_WIN or not hwnd:
        return
    try:
        dwmapi = ctypes.windll.dwmapi
        h = ctypes.c_void_p(int(hwnd))
        dark = ctypes.c_int(1)  # DWMWA_USE_IMMERSIVE_DARK_MODE (20)
        dwmapi.DwmSetWindowAttribute(h, 20, ctypes.byref(dark), ctypes.sizeof(dark))
        round_pref = ctypes.c_int(2)  # DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_ROUND (33)
        dwmapi.DwmSetWindowAttribute(h, 33, ctypes.byref(round_pref), ctypes.sizeof(round_pref))
        border = ctypes.c_uint(_bgr("#2DD4BF" if active else "#932B96"))  # DWMWA_BORDER_COLOR (34): petrolio attiva, prugna inattive
        dwmapi.DwmSetWindowAttribute(h, 34, ctypes.byref(border), ctypes.sizeof(border))
        caption = ctypes.c_uint(_bgr("#0E0614"))  # DWMWA_CAPTION_COLOR (35): prugna-ossidiana
        dwmapi.DwmSetWindowAttribute(h, 35, ctypes.byref(caption), ctypes.sizeof(caption))
        text = ctypes.c_uint(_bgr("#E9B8EE"))  # DWMWA_TEXT_COLOR (36): lilla personaggio
        dwmapi.DwmSetWindowAttribute(h, 36, ctypes.byref(text), ctypes.sizeof(text))
    except Exception:
        pass


def theme_all_windows(exclude=(), active_hwnd: int = 0) -> None:
    """Applica lo stile Kestra a tutte le finestre aperte solo quando sono nuove o cambia quella attiva (0% CPU)."""
    if not IS_WIN:
        return
    current = {}
    for h, _ in app_windows(exclude):
        is_act = (h == active_hwnd)
        current[h] = is_act
        if _STYLED_HWNDS.get(h) != is_act:
            style_kestra_window(h, active=is_act)
            _STYLED_HWNDS[h] = is_act
    # Ripulisce handle di finestre chiuse
    for stale in [h for h in _STYLED_HWNDS if h not in current]:
        _STYLED_HWNDS.pop(stale, None)


def restore_kestra_windows() -> None:
    """Ripristina i colori DWM predefiniti di Windows sulle finestre stilizzate quando Kestra OS si chiude."""
    if not IS_WIN or not _STYLED_HWNDS:
        return
    try:
        dwmapi = ctypes.windll.dwmapi
        default_col = ctypes.c_uint(0xFFFFFFFF)  # DWMWA_COLOR_DEFAULT
        for hwnd in list(_STYLED_HWNDS):
            h = ctypes.c_void_p(int(hwnd))
            for attr in (34, 35, 36):
                dwmapi.DwmSetWindowAttribute(h, attr, ctypes.byref(default_col), ctypes.sizeof(default_col))
    except Exception:
        pass
    _STYLED_HWNDS.clear()


def strip_win11_border(hwnd) -> None:
    """Rimuove angoli arrotondati e bordo grigio DWM di Windows 11 sulle finestre senza cornice."""
    if not (IS_WIN and hwnd):
        return
    try:
        dwmapi = ctypes.windll.dwmapi
        corner_pref = ctypes.c_int(1)  # DWMWCP_DONOTROUND
        dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(int(hwnd)), 33, ctypes.byref(corner_pref), ctypes.sizeof(corner_pref))
        no_border = ctypes.c_uint(0xFFFFFFFE)  # DWMWA_COLOR_NONE
        dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(int(hwnd)), 34, ctypes.byref(no_border), ctypes.sizeof(no_border))
    except Exception:
        pass


_ORIG_WORK_AREA = None
SPI_SETWORKAREA = 0x002F
SPI_GETWORKAREA = 0x0030
SPIF_SENDCHANGE = 0x0002


def get_work_area() -> tuple:
    """(left, top, right, bottom) dell'area utile dello schermo principale."""
    if not IS_WIN:
        return 0, 0, 1920, 1034
    r = wintypes.RECT()
    if user32.SystemParametersInfoW(SPI_GETWORKAREA, 0, ctypes.byref(r), 0):
        return r.left, r.top, r.right, r.bottom
    sw, sh = screen()
    return 0, 0, sw, sh


def set_work_area(left: int, top: int, right: int, bottom: int) -> bool:
    if not IS_WIN:
        return False
    r = wintypes.RECT(int(left), int(top), int(right), int(bottom))
    return bool(user32.SystemParametersInfoW(SPI_SETWORKAREA, 0, ctypes.byref(r), SPIF_SENDCHANGE))


def reserve_bottom_bar(height: int) -> None:
    """Riserva in basso lo spazio esatto della Barra Start di Kestra così le finestre massimizzate non la coprono."""
    global _ORIG_WORK_AREA
    if not IS_WIN:
        return
    if _ORIG_WORK_AREA is None:
        _ORIG_WORK_AREA = get_work_area()
    sw, sh = screen()
    target = (0, 0, sw, max(200, sh - int(height)))
    if get_work_area() != target:
        set_work_area(*target)


def restore_work_area() -> None:
    """Ripristina l'area utile di Windows (prima di Kestra OS, oppure calcolata dalla barra di Windows)."""
    global _ORIG_WORK_AREA
    if not IS_WIN:
        return
    if _ORIG_WORK_AREA is not None:
        set_work_area(*_ORIG_WORK_AREA)
        _ORIG_WORK_AREA = None
        return
    sw, sh = screen()
    tb = user32.FindWindowW("Shell_TrayWnd", None)
    bar_h = 0
    if tb and user32.IsWindowVisible(tb):
        _, ty, _, th = rect(tb)
        if ty > sh // 2 and 0 < th < sh // 3:
            bar_h = th
    set_work_area(0, 0, sw, sh - bar_h)


def _taskbar_windows(include_widgets: bool = False) -> list:
    if not IS_WIN:
        return []
    out = []
    classes = ("Shell_TrayWnd", "Shell_SecondaryTrayWnd", "NotifyIconOverflowWindow", "TaskListThumbnailWnd") if include_widgets else ("Shell_TrayWnd", "Shell_SecondaryTrayWnd")
    for cls in classes:
        h = 0
        while True:
            h = user32.FindWindowExW(0, h, cls, None)
            if not h:
                break
            out.append(h)
    start_btn = user32.FindWindowW("Button", "Start")
    if start_btn:
        out.append(start_btn)
    if include_widgets:
        def _cb(h, _):
            try:
                if user32.IsWindowVisible(h) and class_name(h) == "Windows.UI.Core.CoreWindow":
                    t = title(h).lower()
                    if any(k in t for k in ("widget", "ricerca", "search", "notific", "start")):
                        out.append(h)
            except Exception:
                pass
            return True
        try:
            ENUM = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
            user32.EnumWindows(ENUM(_cb), 0)
        except Exception:
            pass
    return out


def taskbar(show: bool) -> None:
    if not IS_WIN:
        return
    cmd = SW_SHOW if show else SW_HIDE
    for h in _taskbar_windows(include_widgets=not show):
        user32.ShowWindow(h, cmd)


def ensure_taskbar_hidden() -> None:
    """Ri-nasconde barra e pannelli Widget/Start di Windows solo se Explorer li fa ricomparire (costo quasi zero)."""
    if not IS_WIN:
        return
    for h in _taskbar_windows(include_widgets=True):
        if user32.IsWindowVisible(h):
            user32.ShowWindow(h, SW_HIDE)


def active_window(exclude=()) -> int:
    """Finestra attiva in primo piano (0 se è il desktop o Kestra OS)."""
    if not IS_WIN:
        return 0
    h = user32.GetForegroundWindow()
    if not h or h in exclude or class_name(h) in SKIP_CLASSES:
        return 0
    return int(h)


def toggle_window(hwnd) -> None:
    """Comportamento classico della barra: se è già attiva la riduce, altrimenti la porta in primo piano."""
    if not (IS_WIN and hwnd):
        return
    hwnd = int(hwnd)
    if user32.GetForegroundWindow() == hwnd and not user32.IsIconic(hwnd):
        minimize(hwnd)
    else:
        focus(hwnd)


def has_maximized_window(exclude=()) -> bool:
    """True se una finestra vera è massimizzata o copre quasi tutto lo schermo (utile per mettere in pausa la GPU del desktop)."""
    if not IS_WIN:
        return False
    sw, sh = screen()
    area_min = sw * sh * 0.78
    for h, _ in app_windows(exclude):
        if user32.IsIconic(h):
            continue
        if user32.IsZoomed(h):
            return True
        _, _, w, hh = rect(h)
        if w * hh >= area_min:
            return True
    return False


def lock_pc() -> None:
    if IS_WIN:
        user32.LockWorkStation()


# ── Raggruppare le finestre per app nella Barra Start (Alessio 21/12: "ogni finestra e scheda viene separata nella
# barra Start, poi è troppo lunga: deve raggruppare... l'unica distinzione è per account, ma deve essere visibile il
# logo di quale account è attivo") ──

def group_key(exe: str, aumid: str = "") -> str:
    """Chiave del gruppo nella barra. L'AppUserModelID è quello che usa anche la barra di Windows: Chrome ne ha uno
    per profilo ("Chrome", "Chrome.UserData.Profile1"), le web app e le app dello Store il loro. Senza: il programma."""
    a = str(aumid or "").strip()
    if a:
        return a.lower()
    return str(exe or "").strip().lower() or "?"


def chrome_profile_dir(icon_resource: str) -> str:
    """Cartella del profilo Chrome dall'icona che Chrome dà alla finestra
    ("...\\User Data\\Profile 1\\Google Profile.ico,0" → "Profile 1"). '' se non è una finestra di un profilo."""
    p = str(icon_resource or "").replace("/", "\\")
    low = p.lower()
    i = low.find("\\user data\\")
    if i < 0:
        return ""
    rest = p[i + len("\\user data\\"):]
    return rest.split("\\", 1)[0] if "\\" in rest else ""


def _process_exe(hwnd) -> str:
    try:
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        k = ctypes.windll.kernel32
        hp = k.OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not hp:
            return ""
        try:
            buf = ctypes.create_unicode_buffer(520)
            n = wintypes.DWORD(520)
            if k.QueryFullProcessImageNameW(hp, 0, buf, ctypes.byref(n)):
                return buf.value
        finally:
            k.CloseHandle(hp)
    except Exception:
        pass
    return ""


_PS = {}


def _window_props(hwnd) -> tuple:
    """(AppUserModelID, RelaunchIconResource) della finestra, letti dal suo IPropertyStore. ('', '') se non ci sono."""
    if not IS_WIN:
        return "", ""
    try:
        if not _PS:
            import uuid

            class GUID(ctypes.Structure):
                _fields_ = [("data", ctypes.c_ubyte * 16)]

            class PKEY(ctypes.Structure):
                _fields_ = [("fmtid", GUID), ("pid", wintypes.DWORD)]

            class PROPVARIANT(ctypes.Structure):
                _fields_ = [("vt", ctypes.c_ushort), ("r1", ctypes.c_ushort), ("r2", ctypes.c_ushort),
                            ("r3", ctypes.c_ushort), ("p", ctypes.c_void_p), ("p2", ctypes.c_void_p)]

            def guid(s):
                g = GUID()
                ctypes.memmove(g.data, uuid.UUID(s).bytes_le, 16)
                return g

            _PS.update(GUID=GUID, PKEY=PKEY, PV=PROPVARIANT, iid=guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"),
                       fmt=guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"))
            ctypes.windll.ole32.CoInitialize(None)
        ps = ctypes.c_void_p()
        if ctypes.windll.shell32.SHGetPropertyStoreForWindow(wintypes.HWND(hwnd), ctypes.byref(_PS["iid"]),
                                                              ctypes.byref(ps)) != 0 or not ps:
            return "", ""
        vt = ctypes.cast(ctypes.cast(ps, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))
        get_value = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(_PS["PKEY"]),
                                       ctypes.POINTER(_PS["PV"]))(vt[5])
        release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vt[2])
        out = []
        for pid in (5, 3):  # PKEY_AppUserModel_ID, PKEY_AppUserModel_RelaunchIconResource
            k = _PS["PKEY"]()
            k.fmtid, k.pid = _PS["fmt"], pid
            pv = _PS["PV"]()
            val = ""
            if get_value(ps, ctypes.byref(k), ctypes.byref(pv)) == 0 and pv.vt == 31 and pv.p:  # VT_LPWSTR
                val = ctypes.wstring_at(pv.p)
            ctypes.windll.ole32.PropVariantClear(ctypes.byref(pv))
            out.append(val)
        release(ps)
        return out[0], out[1]
    except Exception:
        return "", ""


def window_app_info(hwnd) -> dict:
    """{'app': chiave del gruppo, 'exe': nome del programma, 'profile': cartella del profilo Chrome, 'badge': icona
    del profilo (.ico)}. Non cambia per tutta la vita della finestra: chi la chiama spesso la tiene in cache."""
    exe_path = _process_exe(hwnd) if IS_WIN else ""
    exe = os.path.basename(exe_path).lower()
    aumid, icon_res = _window_props(hwnd)
    profile = chrome_profile_dir(icon_res) if exe in ("chrome.exe", "msedge.exe", "brave.exe") else ""
    badge = icon_res.rsplit(",", 1)[0] if profile else ""
    return {"app": group_key(exe, aumid), "exe": exe, "profile": profile,
            "badge": badge if badge and os.path.exists(badge) else ""}
