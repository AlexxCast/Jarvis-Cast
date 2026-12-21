#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
JARVIS DESKTOP — App e System Manager per PC Windows.
Collega il computer al server Jarvis Cloud, invia telemetria in tempo reale (CPU, RAM, finestra attiva),
permette di parlare/scrivere a Jarvis dal PC, apre la Sfera 3D in modalità app dedicata e riceve
i comandi multi-dispositivo mandati dallo smartphone o dal PC ("Jarvis apri Chrome sul PC", "metti in pausa sul PC").
"""

import ctypes
import json
import math
import os
import platform
import shutil
import socket
import subprocess
import sys
import threading
import time
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path
import tkinter as tk
from tkinter import messagebox

DIR = Path(__file__).resolve().parent
# La configurazione vera (indirizzo del server e token) sta in config.local.json, che git ignora.
# config.json resta solo come vecchio file da cui leggere la prima volta: il token non va nel repository.
CONFIG_PATH = DIR / "config.local.json"
LEGACY_CONFIG_PATH = DIR / "config.json"

COMMON_APPS = {
    "chrome": "chrome",
    "google chrome": "chrome",
    "edge": "msedge",
    "microsoft edge": "msedge",
    "vscode": "code",
    "vs code": "code",
    "visual studio code": "code",
    "code": "code",
    "esplora file": "explorer",
    "esplora risorse": "explorer",
    "explorer": "explorer",
    "terminale": "powershell",
    "powershell": "powershell",
    "cmd": "cmd",
    "prompt": "cmd",
    "blocco note": "notepad",
    "notepad": "notepad",
    "calcolatrice": "calc",
    "calc": "calc",
    "spotify": "spotify",
    "discord": "discord",
    "telegram": "telegram",
    "whatsapp": "https://web.whatsapp.com",
    "youtube": "https://www.youtube.com",
    "prime": "https://www.primevideo.com",
    "prime video": "https://www.primevideo.com",
    "amazon prime": "https://www.primevideo.com",
    "gmail": "https://mail.google.com",
    "instagram": "https://www.instagram.com",
    "netflix": "https://www.netflix.com",
    "twitch": "https://www.twitch.com",
    "github": "https://github.com",
    "chatgpt": "https://chatgpt.com",
    "maps": "https://maps.google.com",
    "google": "https://www.google.com",
    "amazon": "https://www.amazon.it",
    "wikipedia": "https://it.wikipedia.org",
    "drive": "https://drive.google.com",
    "docs": "https://docs.google.com",
    "gemini": "https://gemini.google.com",
    "facebook": "https://www.facebook.com",
    "linkedin": "https://www.linkedin.com",
    "reddit": "https://www.reddit.com",
    "word": "winword",
    "excel": "excel",
    "powerpoint": "powerpnt",
    "paint": "mspaint",
    "vlc": "vlc",
    "gestione attivita": "taskmgr",
    "task manager": "taskmgr",
    "impostazioni": "ms-settings:",
}

CLOSE_EXE_MAP = {
    "chrome": "chrome.exe",
    "google chrome": "chrome.exe",
    "edge": "msedge.exe",
    "microsoft edge": "msedge.exe",
    "firefox": "firefox.exe",
    "vscode": "Code.exe",
    "vs code": "Code.exe",
    "visual studio code": "Code.exe",
    "code": "Code.exe",
    "spotify": "Spotify.exe",
    "discord": "Discord.exe",
    "telegram": "Telegram.exe",
    "blocco note": "notepad.exe",
    "notepad": "notepad.exe",
    "calcolatrice": "CalculatorApp.exe",
    "calc": "CalculatorApp.exe",
    "vlc": "vlc.exe",
    "word": "WINWORD.EXE",
    "excel": "EXCEL.EXE",
    "powerpoint": "POWERPNT.EXE",
    "paint": "mspaint.exe",
    "cmd": "cmd.exe",
    "powershell": "powershell.exe",
    "esplora file": "explorer.exe",
    "task manager": "Taskmgr.exe",
    "gestione attivita": "Taskmgr.exe",
}

VK_MAP = {
    "ctrl": 0x11, "alt": 0x12, "shift": 0x10, "win": 0x5B,
    "tab": 0x09, "enter": 0x0D, "esc": 0x1B, "space": 0x20, "backspace": 0x08,
    "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
    "pageup": 0x21, "pagedown": 0x22,
    "f4": 0x73, "f5": 0x74, "f11": 0x7A,
    "a": 0x41, "c": 0x43, "d": 0x44, "f": 0x46, "t": 0x54, "v": 0x56, "w": 0x57, "x": 0x58, "z": 0x5A,
}


def load_config() -> dict:
    for path in (CONFIG_PATH, LEGACY_CONFIG_PATH):
        if not path.exists():
            continue
        try:
            cfg = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if path is LEGACY_CONFIG_PATH and cfg.get("server_token"):
            try:
                save_config(cfg)  # prima volta: copia in config.local.json
            except Exception:
                pass
        if cfg.get("server_url") or path is LEGACY_CONFIG_PATH:
            return cfg
    return {"server_url": "", "server_token": "", "speak": True}


def save_config(cfg: dict) -> None:
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")


def get_pc_metrics() -> dict:
    """Legge RAM, CPU stimata e titolo della finestra in primo piano su Windows usando solo librerie standard."""
    ram_pct = 0
    active_win = ""
    if os.name == "nt":
        try:
            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("sullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]
            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
            ram_pct = int(stat.dwMemoryLoad)
        except Exception:
            pass
        try:
            hwnd = ctypes.windll.user32.GetForegroundWindow()
            length = ctypes.windll.user32.GetWindowTextLengthW(hwnd)
            if length > 0:
                buf = ctypes.create_unicode_buffer(length + 1)
                ctypes.windll.user32.GetWindowTextW(hwnd, buf, length + 1)
                active_win = buf.value.strip()[:100]
        except Exception:
            pass
    out = {"cpu": 12, "ram": ram_pct, "activeWindow": active_win, "idle": idle_seconds()}
    # Salute del PC (disco C:, GPU, perché si era spento): Kestra avvisa da sola se qualcosa non va.
    try:
        import kestra_salute_pc
        out["health"] = kestra_salute_pc.health()
    except Exception:
        pass
    return out


def idle_seconds() -> int:
    """Secondi dall'ultimo tasto o movimento del mouse: dice al server quale PC stai usando adesso."""
    if os.name != "nt":
        return 0
    try:
        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]
        info = LASTINPUTINFO()
        info.cbSize = ctypes.sizeof(LASTINPUTINFO)
        ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info))
        return max(0, int((ctypes.windll.kernel32.GetTickCount() - info.dwTime) / 1000))
    except Exception:
        return 0


def pc_id() -> str:
    """Identità fissa di questo PC per il server (più PC = più dispositivi distinti)."""
    return f"desktop-{socket.gethostname().lower()}"[:60]


def pc_form() -> str:
    """'portatile' se il PC ha una batteria, altrimenti 'fisso' (così "sul portatile" trova il PC giusto)."""
    if os.name != "nt":
        return ""
    try:
        class SYSTEM_POWER_STATUS(ctypes.Structure):
            _fields_ = [("ACLineStatus", ctypes.c_byte), ("BatteryFlag", ctypes.c_byte), ("BatteryLifePercent", ctypes.c_byte),
                        ("SystemStatusFlag", ctypes.c_byte), ("BatteryLifeTime", ctypes.c_ulong), ("BatteryFullLifeTime", ctypes.c_ulong)]
        st = SYSTEM_POWER_STATUS()
        ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(st))
        return "fisso" if (st.BatteryFlag & 0xFF) == 128 else "portatile"
    except Exception:
        return ""


def pc_label(cfg: dict) -> str:
    """Nome del PC mostrato e usato da Kestra: config "pc_name" (es. "portatile", "fisso di casa"), altrimenti PC + nome di Windows."""
    return (str(cfg.get("pc_name") or "").strip() or f"PC {socket.gethostname()}")[:80]


_TTS = {"proc": None, "stopped": 0.0}


def _run_voice(args, wait: bool) -> None:
    """Fa partire la voce tenendo il processo, così stop_tts() la può zittire a metà frase."""
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    p = subprocess.Popen(args, creationflags=flags)
    _TTS["proc"] = p
    if wait:
        try:
            p.wait(timeout=90)
        except subprocess.TimeoutExpired:
            p.kill()


def stop_tts() -> None:
    """Zittisce Kestra subito (interruzione a voce: "Kestra, …" mentre parla)."""
    _TTS["stopped"] = time.time()
    p = _TTS.get("proc")
    if p and p.poll() is None:
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=5)
            else:
                p.kill()
        except Exception:
            try:
                p.kill()
            except Exception:
                pass


def _play_mp3_windows(path: Path, wait: bool = True) -> bool:
    """Riproduce un file MP3 silenziosamente in background su Windows tramite WPF MediaPlayer (zero finestre, zero dipendenze)."""
    ps = (
        "Add-Type -AssemblyName PresentationCore; "
        "$p = New-Object System.Windows.Media.MediaPlayer; "
        f"$p.Open([Uri]::new('{str(path).replace(chr(39), chr(39)*2)}')); "
        "$p.Volume = 1.0; $p.Play(); "
        "$t0 = Get-Date; "
        "while (-not $p.NaturalDuration.HasTimeSpan -and ((Get-Date) - $t0).TotalSeconds -lt 4) { Start-Sleep -Milliseconds 60 }; "
        "$dur = if ($p.NaturalDuration.HasTimeSpan) { $p.NaturalDuration.TimeSpan.TotalMilliseconds } else { 3000 }; "
        "Start-Sleep -Milliseconds ([int]$dur + 180); $p.Close()"
    )
    args = ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps]
    try:
        _run_voice(args, wait)
        return True
    except Exception:
        return False


def _speak_edge_neural(clean: str, wait: bool = False, asked: float = 0.0) -> bool:
    """Voce neurale italiana naturale (Microsoft Edge TTS it-IT-ElsaNeural, gratis e senza chiavi) con cache per frasi brevi."""
    try:
        import asyncio
        import hashlib
        import tempfile
        import edge_tts
    except Exception:
        return False
    try:
        cache_dir = Path(tempfile.gettempdir()) / "kestra_tts_cache"
        cache_dir.mkdir(parents=True, exist_ok=True)
        key = hashlib.md5(clean.encode("utf-8")).hexdigest()[:16]
        mp3_path = cache_dir / f"{key}.mp3"
        if not mp3_path.exists() or mp3_path.stat().st_size < 200:
            async def _gen():
                comm = edge_tts.Communicate(clean, voice="it-IT-ElsaNeural", rate="+4%")
                await comm.save(str(mp3_path))
            asyncio.run(_gen())
        if asked and _TTS["stopped"] >= asked:
            return True  # interrotta mentre preparava la voce: non parla
        if mp3_path.exists() and mp3_path.stat().st_size >= 200:
            return _play_mp3_windows(mp3_path, wait=wait)
    except Exception:
        return False
    return False


def speak_tts(text: str, wait: bool = False) -> None:
    """Legge ad alta voce sul PC: prima con voce neurale naturale (edge-tts ElsaNeural), poi ripiego SAPI femminile."""
    if not text or os.name != "nt":
        return
    clean = re.sub(r"[*_`#>]+", " ", str(text)).replace('"', " ").replace("'", " ").replace("\n", " ").strip()[:500]
    if not clean:
        return
    asked = time.time()
    if _speak_edge_neural(clean, wait=wait, asked=asked):
        return
    if _TTS["stopped"] >= asked:
        return  # interrotta mentre preparava la voce
    cmd = (
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        "try { $s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female, [System.Speech.Synthesis.VoiceAge]::Adult, 0, (New-Object System.Globalization.CultureInfo('it-IT'))) } catch {}; "
        f'$s.Rate = 1; $s.Speak("{clean}")'
    )
    try:
        _run_voice(["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", cmd], wait)
    except Exception:
        pass


def press_media_key(vk_code: int) -> None:
    if os.name == "nt":
        try:
            ctypes.windll.user32.keybd_event(vk_code, 0, 0, 0)
            ctypes.windll.user32.keybd_event(vk_code, 0, 2, 0)
        except Exception:
            pass


def press_hotkey(combo: str) -> None:
    if os.name != "nt" or not combo:
        return
    parts = [p.strip().lower() for p in combo.split("+") if p.strip()]
    codes = [VK_MAP[p] for p in parts if p in VK_MAP]
    if not codes:
        return
    try:
        for c in codes:
            ctypes.windll.user32.keybd_event(c, 0, 0, 0)
        time.sleep(0.05)
        for c in reversed(codes):
            ctypes.windll.user32.keybd_event(c, 0, 2, 0)
    except Exception:
        pass


def close_app_target(target: str, log_fn) -> None:
    t = (target or "").strip().lower()
    if not t:
        return
    if t in ("tab", "scheda"):
        press_hotkey("ctrl+w")
        return
    if t in ("window", "finestra"):
        press_hotkey("alt+f4")
        return
    if os.name != "nt":
        return
    if t == "all":
        for exe in ("chrome.exe", "msedge.exe", "Spotify.exe", "notepad.exe", "vlc.exe", "Code.exe"):
            subprocess.run(["taskkill", "/IM", exe, "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        log_fn("Chiuse le applicazioni principali.")
        return
    exe = CLOSE_EXE_MAP.get(t)
    if not exe:
        for k, v in CLOSE_EXE_MAP.items():
            if len(k) >= 4 and k in t:
                exe = v
                break
    if exe:
        subprocess.run(["taskkill", "/IM", exe, "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        log_fn(f"Chiuso processo: {exe}")
        return
    # Cerca prima una finestra con titolo corrispondente (es. YouTube, Netflix) e la chiude gentilmente; altrimenti termina il processo
    safe = t.replace('"', "").replace("'", "")
    ps = (
        f"$p = Get-Process | Where-Object {{ $_.MainWindowTitle -like '*{safe}*' -or $_.ProcessName -like '*{safe}*' }}; "
        "foreach ($x in $p) { if (-not $x.CloseMainWindow()) { Stop-Process -Id $x.Id -Force -ErrorAction SilentlyContinue } }"
    )
    subprocess.Popen(["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    log_fn(f"Chiusura richiesta per: {target}")


def search_web_target(query: str, log_fn) -> None:
    q = (query or "").strip()
    if not q:
        return
    low = q.lower()
    m_site = re.match(r"^(?:il\s+sito\s+(?:di\s+|della\s+)?|il\s+portale\s+)?([a-z0-9_-]+)$", low)
    if m_site and m_site.group(1) in COMMON_APPS:
        url = COMMON_APPS[m_site.group(1)]
        if url.startswith("http"):
            log_fn(f"Apro sito: {url}")
            webbrowser.open(url)
            return
    if re.search(r"\bsu\s+amazon\b", low):
        clean = re.sub(r"\bsu\s+amazon\b", "", q, flags=re.I).strip()
        url = f"https://www.amazon.it/s?k={urllib.parse.quote(clean)}"
    elif re.search(r"\bsu\s+wikipedia\b", low):
        clean = re.sub(r"\bsu\s+wikipedia\b", "", q, flags=re.I).strip()
        url = f"https://it.wikipedia.org/w/index.php?search={urllib.parse.quote(clean)}"
    elif re.search(r"\bsu\s+(?:google\s+)?maps\b", low):
        clean = re.sub(r"\bsu\s+(?:google\s+)?maps\b", "", q, flags=re.I).strip()
        url = f"https://www.google.com/maps/search/{urllib.parse.quote(clean)}"
    elif re.search(r"\bsu\s+github\b", low):
        clean = re.sub(r"\bsu\s+github\b", "", q, flags=re.I).strip()
        url = f"https://github.com/search?q={urllib.parse.quote(clean)}"
    else:
        clean = re.sub(r"\bsu\s+(?:google|internet|web|bing)\b", "", q, flags=re.I).strip()
        url = f"https://www.google.com/search?q={urllib.parse.quote(clean)}"
    log_fn(f"Ricerca web: {url}")
    webbrowser.open(url)


STOPWORDS_APP = {"l", "la", "lo", "le", "il", "i", "gli", "un", "una", "uno", "per", "su", "da", "in", "di", "a", "e", "o", "che", "con", "non", "si", "no", "del", "della", "dello", "dei", "degli", "delle", "al", "alla", "allo", "nel", "nella", "nello", "sul", "sulla", "sullo"}


def find_chrome_exe() -> str:
    for p in (
        os.path.expandvars(r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"),
        os.path.expandvars(r"%LocalAppData%\Google\Chrome\Application\chrome.exe"),
    ):
        if os.path.exists(p):
            return p
    return shutil.which("chrome") or ""


def find_chrome_profile(hint: str) -> str:
    """Cerca in Local State di Chrome la directory profilo ('Default', 'Profile 1', ...) corrispondente al nome o account."""
    h = (hint or "").strip().lower()
    if not h or os.name != "nt":
        return ""
    local_state = os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\User Data\Local State")
    if not os.path.exists(local_state):
        return ""
    try:
        data = json.loads(Path(local_state).read_text(encoding="utf-8", errors="ignore"))
        cache = data.get("profile", {}).get("info_cache", {})
        best = ""
        for dir_name, info in cache.items():
            fields = [
                str(dir_name).lower(),
                str(info.get("name", "")).lower(),
                str(info.get("gaia_name", "")).lower(),
                str(info.get("shortcut_name", "")).lower(),
                str(info.get("user_name", "")).lower(),
            ]
            if any(h == f for f in fields if f):
                return dir_name
            if any(h in f or (len(f) >= 3 and f in h) for f in fields if f):
                best = best or dir_name
        return best
    except Exception:
        return ""


def list_chrome_profiles() -> list:
    """Restituisce l'elenco dei nomi profilo/account Chrome trovati in Local State."""
    if os.name != "nt":
        return []
    local_state = os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\User Data\Local State")
    if not os.path.exists(local_state):
        return []
    try:
        data = json.loads(Path(local_state).read_text(encoding="utf-8", errors="ignore"))
        cache = data.get("profile", {}).get("info_cache", {})
        out = []
        for info in cache.values():
            lbl = (info.get("gaia_name") or info.get("name") or info.get("shortcut_name") or "").strip()
            if lbl and lbl not in out:
                out.append(lbl)
        return out[:12]
    except Exception:
        return []


def open_in_chrome(url: str, cfg: dict, log_fn, profile_hint: str = "", choose: bool = False) -> bool:
    """choose=True: senza un profilo chiesto apposta, Chrome mostra "Chi usa Chrome?" (config os_chrome_scegli)."""
    chrome = find_chrome_exe()
    if not chrome:
        return False
    hint = (profile_hint or ("" if choose else (cfg or {}).get("chrome_profile")) or "").strip()
    prof_dir = find_chrome_profile(hint) if hint else ""
    cmd = [chrome]
    if prof_dir:
        cmd.append(f"--profile-directory={prof_dir}")
    if url:
        cmd.append(url)
    try:
        subprocess.Popen(cmd)
        log_fn(f"Chrome avviato ({prof_dir or 'default'}){': ' + url if url else ''}")
        return True
    except Exception as e:
        log_fn(f"Errore avvio Chrome: {e}")
        return False


def open_stream_window(url: str, cfg: dict, log_fn) -> bool:
    """Prime Video, Netflix & co. in una finestra di Kestra a sé (senza schede), una per richiesta."""
    try:
        import kestra_stream as ks
    except Exception:
        return False
    if not ks.is_stream_url(url):
        return False
    chrome = find_chrome_exe()
    browser = chrome or ks.find_edge_exe()
    if not browser:
        return False
    hint = ((cfg or {}).get("chrome_profile") or "").strip()
    prof_dir = find_chrome_profile(hint) if (chrome and hint) else ""
    try:
        subprocess.Popen(ks.stream_window_cmd(url, browser, prof_dir))
        log_fn(f"Finestra streaming di Kestra: {url}")
        return True
    except Exception as e:
        log_fn(f"Errore finestra streaming: {e}")
        return False


def open_url_smart(url: str, cfg: dict, log_fn) -> None:
    if open_stream_window(url, cfg, log_fn):
        return
    if (cfg or {}).get("chrome_profile") and open_in_chrome(url, cfg, log_fn):
        return
    webbrowser.open(url)


def play_youtube_first_video(query: str, log_fn, cfg: dict = None) -> None:
    """Cerca il video su YouTube, estrae il primo videoId e lo apre direttamente in riproduzione sul PC."""
    q = (query or "musica rilassante").strip()
    search_url = f"https://www.youtube.com/results?search_query={urllib.parse.quote(q)}"
    try:
        req = urllib.request.Request(
            search_url,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                "Accept-Language": "it-IT,it;q=0.9",
            },
        )
        with urllib.request.urlopen(req, timeout=8, context=ssl_context()) as resp:
            html = resp.read().decode("utf-8", errors="ignore")
        m = re.search(r'"videoId":"([a-zA-Z0-9_-]{11})"', html)
        if m:
            watch_url = f"https://www.youtube.com/watch?v={m.group(1)}&autoplay=1"
            log_fn(f"Avvio video YouTube: {q} ({watch_url})")
            open_url_smart(watch_url, cfg, log_fn)
            return
    except Exception as e:
        log_fn(f"Fallback ricerca YouTube ({e})")
    open_url_smart(search_url, cfg, log_fn)


def capture_and_upload_screen(cfg: dict, log_fn, title: str = "Schermo PC") -> None:
    """Cattura uno screenshot JPEG compresso dello schermo del PC usando .NET nativo e lo invia a Jarvis Cloud."""
    if os.name != "nt":
        return
    ps = (
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; "
        "$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; "
        "$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height); "
        "$g = [System.Drawing.Graphics]::FromImage($bmp); "
        "$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); "
        "$w = 1024; $h = [int]($b.Height * ($w / $b.Width)); "
        "$small = New-Object System.Drawing.Bitmap($bmp, $w, $h); "
        "$ms = New-Object System.IO.MemoryStream; "
        "$small.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg); "
        "[Convert]::ToBase64String($ms.ToArray())"
    )
    try:
        out = subprocess.check_output(
            ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps],
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=10,
        )
        b64 = out.decode("utf-8", errors="ignore").strip()
        if b64:
            api_call(cfg, "POST", "/devices/screen", {"image": b64, "title": title})
            log_fn("Screenshot dello schermo PC inviato in sovraimpressione.")
    except Exception as e:
        log_fn(f"Errore cattura schermo: {e}")


# Dischi dati: C: è quasi pieno, quindi i progetti vanno su D: o E: (G: è un SSD esterno, può mancare).
DATA_DRIVES = [Path(d) for d in ("D:/", "E:/", "G:/")]
REPO_DIR = Path(__file__).resolve().parent.parent


def projects_root() -> Path:
    """Dove Kestra scrive i progetti: il primo disco dati presente (mai C:), altrimenti accanto al repo."""
    for d in DATA_DRIVES:
        if d.exists():
            return d / "Progetti_Jarvis"
    return REPO_DIR.parent / "Progetti_Jarvis"


def find_project_path(project_name: str) -> Path:
    clean = (project_name or "Jarvis-Cast").strip()
    roots = [*DATA_DRIVES, Path.home(), Path.home() / "Desktop", Path.home() / "Documents", Path.home() / "Projects"]
    for r in roots:
        if not r.exists():
            continue
        cand = r / clean
        if cand.exists():
            return cand
        try:
            for sub in r.iterdir():
                if sub.is_dir() and clean.lower() in sub.name.lower():
                    return sub
        except Exception:
            pass
    return REPO_DIR


def run_antigravity_task(project: str, task_prompt: str, cfg: dict, log_fn) -> None:
    proj_path = find_project_path(project)
    log_fn(f"Avvio Antigravity su progetto '{proj_path}' — Task: {task_prompt}")
    # Copia il prompt del task negli appunti così è subito pronto anche per l'agente
    if task_prompt and os.name == "nt":
        try:
            subprocess.run(["clip"], input=task_prompt.encode("utf-16le"), check=False)
        except Exception:
            pass
    launched = False
    for cmd_name in ["antigravity", "agy", "code"]:
        try:
            subprocess.Popen(f'{cmd_name} "{proj_path}"', shell=True)
            launched = True
            break
        except Exception:
            pass
    if not launched and os.name == "nt":
        try:
            os.startfile(str(proj_path))
        except Exception:
            pass
    time.sleep(2.5)
    capture_and_upload_screen(cfg, log_fn, title=f"Antigravity • {proj_path.name}")


def write_and_run_project(project_name: str, args_json: str, cfg: dict, log_fn) -> None:
    """Scrive su disco sul PC i file generati dal sistema Multi-Agente di Jarvis (progetti multi-file e GUI) e li avvia."""
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", (project_name or "progetto").strip()).strip("-") or "progetto"
    base_dir = projects_root() / slug
    base_dir.mkdir(parents=True, exist_ok=True)
    try:
        data = json.loads(args_json or "{}")
        files = data.get("files") or []
        entry_html = None
        entry_py = None
        for f in files:
            rel = (f.get("path") or "").strip().lstrip("/\\")
            content = f.get("content") or ""
            if not rel or ".." in rel:
                continue
            dest = base_dir / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(content, encoding="utf-8")
            log_fn(f"Creato file: {dest}")
            if rel.endswith(".html") and entry_html is None:
                entry_html = dest
            elif rel.endswith(".py") and entry_py is None:
                entry_py = dest
        if entry_html is not None:
            webbrowser.open(str(entry_html))
        elif entry_py is not None:
            subprocess.Popen([sys.executable, str(entry_py)], cwd=str(base_dir))
        else:
            os.startfile(str(base_dir))
        time.sleep(2.0)
        capture_and_upload_screen(cfg, log_fn, title=f"Progetto {slug}")
    except Exception as e:
        log_fn(f"Errore scrittura progetto: {e}")


def execute_pc_command(cmd: dict, log_fn, cfg: dict = None) -> None:
    kind = (cmd.get("kind") or "open_app").lower()
    target = (cmd.get("target") or "").strip()
    args = (cmd.get("args") or "").strip()
    log_fn(f"Eseguo comando [{kind}]: {target}")

    if kind == "task" and target:
        # Kestra usa il PC passo passo (legge la finestra, clicca, scrive) come fa col telefono.
        if cfg:
            threading.Thread(target=run_task_and_report, args=(cmd, cfg, log_fn), daemon=True).start()
        return

    if kind == "montaggio":
        # Tavolo di montaggio con più agenti (kestra_montaggio.py): file e render solo su E:/D:.
        if cfg:
            threading.Thread(target=run_montaggio, args=(cmd, cfg, log_fn), daemon=True).start()
        return

    if kind == "social_publish" and target:
        # Post di Centro social: lo pubblica il browser del PC (Kestra Bridge); l'esito vero torna al server,
        # che in caso di errore passa al telefono.
        if cfg:
            threading.Thread(target=run_social_publish, args=(cmd, cfg, log_fn), daemon=True).start()
        return

    if kind == "montaggio_pubblica" and args:
        # "Pubblicalo su TikTok": l'agente del PC carica il video dal browser e chiede conferma prima di Pubblica.
        if cfg:
            from kestra_montaggio import obiettivo_pubblicazione
            task = {"id": cmd.get("id"), "kind": "task", "target": obiettivo_pubblicazione(target, args)}
            threading.Thread(target=run_task_and_report, args=(task, cfg, log_fn), daemon=True).start()
        return

    if kind == "write_project":
        if cfg:
            threading.Thread(target=write_and_run_project, args=(target, args, cfg, log_fn), daemon=True).start()
        return

    if kind == "capture_screen":
        if cfg:
            threading.Thread(target=capture_and_upload_screen, args=(cfg, log_fn), daemon=True).start()
        return

    if kind == "antigravity_task":
        if cfg:
            threading.Thread(target=run_antigravity_task, args=(target, args, cfg, log_fn), daemon=True).start()
        return

    if kind == "play_youtube" and target:
        threading.Thread(target=play_youtube_first_video, args=(target, log_fn, cfg), daemon=True).start()
        return

    if kind == "open_chrome_profile" and target:
        if args == "persist" and cfg is not None:
            cfg["chrome_profile"] = target
            save_config(cfg)
            log_fn(f"Profilo Chrome predefinito salvato: {target}")
        if not open_in_chrome("", cfg, log_fn, profile_hint=target):
            log_fn(f"Impossibile aprire Chrome con profilo '{target}'")
        return

    if kind == "open_url" and target:
        url = target if target.startswith(("http://", "https://")) else "https://" + target
        open_url_smart(url, cfg, log_fn)
        return

    if kind == "search_web" and target:
        search_web_target(target, log_fn)
        return

    if kind == "close_app" and target:
        close_app_target(target, log_fn)
        return

    if kind == "search_files" and target and os.name == "nt":
        q = urllib.parse.quote(target)
        os.startfile(f"search-ms:displayname=Ricerca%20{q}&crumb=System.Generic.String%3A{q}")
        return

    if kind == "type_text" and target and os.name == "nt":
        try:
            subprocess.run(["clip"], input=target.encode("utf-16le"), check=False)
            time.sleep(0.08)
            press_hotkey("ctrl+v")
        except Exception as e:
            log_fn(f"Errore scrittura testo: {e}")
        return

    if kind == "scroll" and os.name == "nt":
        delta = 520 if str(target).lower() == "up" else -520
        try:
            ctypes.windll.user32.mouse_event(0x0800, 0, 0, delta, 0)
        except Exception:
            press_hotkey("pageup" if delta > 0 else "pagedown")
        return

    if kind == "find_on_page" and target and os.name == "nt":
        try:
            press_hotkey("ctrl+f")
            time.sleep(0.12)
            subprocess.run(["clip"], input=target.encode("utf-16le"), check=False)
            time.sleep(0.08)
            press_hotkey("ctrl+v")
            time.sleep(0.1)
            press_hotkey("enter")
            time.sleep(0.15)
            press_hotkey("esc")
            if args == "open":
                time.sleep(0.08)
                press_hotkey("enter")
        except Exception as e:
            log_fn(f"Errore ricerca in pagina: {e}")
        return

    if kind == "hotkey" and target:
        press_hotkey(target)
        return

    if kind == "shell" and target:
        try:
            subprocess.Popen(target, shell=True)
        except Exception as e:
            log_fn(f"Errore comando shell: {e}")
        return

    if kind == "system":
        t = target.lower()
        if t == "lock" and os.name == "nt":
            ctypes.windll.user32.LockWorkStation()
        elif t in ("close", "close_tab"):
            press_hotkey("ctrl+w")
        elif t == "close_window":
            press_hotkey("alt+f4")
        elif t == "play_pause":
            press_media_key(0xB3)  # VK_MEDIA_PLAY_PAUSE
        elif t == "next_track":
            press_media_key(0xB0)  # VK_MEDIA_NEXT_TRACK
        elif t == "prev_track":
            press_media_key(0xB1)  # VK_MEDIA_PREV_TRACK
        elif t == "media_stop":
            press_media_key(0xB2)  # VK_MEDIA_STOP
        elif t == "vol_up":
            for _ in range(3):
                press_media_key(0xAF)  # VK_VOLUME_UP
        elif t == "vol_down":
            for _ in range(3):
                press_media_key(0xAE)  # VK_VOLUME_DOWN
        elif t == "mute":
            press_media_key(0xAD)  # VK_VOLUME_MUTE
        elif t == "shutdown" and os.name == "nt":
            subprocess.Popen(["shutdown", "/s", "/t", "10"], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        elif t == "restart" and os.name == "nt":
            subprocess.Popen(["shutdown", "/r", "/t", "10"], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        elif t == "sleep" and os.name == "nt":
            subprocess.Popen(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return

    if kind == "notify" and target:
        speak_tts(target)
        return

    if kind == "open_app" and target:
        low_t = target.strip().lower()
        if len(low_t) < 2 or low_t in STOPWORDS_APP:
            log_fn(f"Comando open_app ignorato (target non valido: '{target}')")
            return
        exe = COMMON_APPS.get(low_t, target)
        if exe.startswith(("http://", "https://")):
            open_url_smart(exe, cfg, log_fn)
            return
        if exe == "chrome":
            if open_in_chrome("", cfg, log_fn, choose=bool((cfg or {}).get("os_chrome_scegli", True))):
                return
        resolved = shutil.which(exe) or (exe if os.path.exists(exe) or ":" in exe else None)
        if not resolved or (exe == target and low_t not in COMMON_APPS):
            # Le app del menu Start (Claude, Blender, giochi...) non stanno nel PATH: si cercano nell'elenco vero del
            # PC e si apre con il controllo che la finestra arrivi. Prima "apri Claude" dal server finiva qui con
            # "non trovata" nel log e al telefono arrivava "fatto" (28/11).
            try:
                import kestra_os_comandi as comandi
                import kestra_app_catalogo as catalogo
                apps = local_apps(wait=4.0)
                what = next((real for real, bad in comandi.APP_ALIASES.items() if low_t in bad), low_t)
                app = comandi._best(what, apps, key=lambda a: a.get("name", "")) or \
                    comandi._best(what, apps, key=lambda a: a.get("name", ""), sound=True)
            except Exception as e:
                app, catalogo = None, None
                log_fn(f"Elenco app non disponibile: {e}")
            if app:
                log_fn(f"open_app '{target}' → {app.get('name')} ({app.get('id')})")
                res = catalogo.launch_checked(app, str((cfg or {}).get("chrome_profile") or ""), log=log_fn,
                                              say=lambda s: speak_tts(s))
                if res == "niente":
                    raise RuntimeError(f"{app.get('name')} non si è aperta")
                return
            url = catalogo.web_fallback(low_t) if catalogo else ""
            if url:
                open_url_smart(url, cfg, log_fn)
                return
        if not resolved:
            log_fn(f"App '{target}' non trovata sul PC (nessun popup aperto).")
            raise RuntimeError(f"App '{target}' non trovata sul PC")
        try:
            if os.name == "nt":
                os.startfile(resolved)
            else:
                subprocess.Popen([resolved])
        except Exception as e:
            log_fn(f"Impossibile aprire '{target}': {e}")


def pc_agent_ready() -> bool:
    """Il server lo usa per scegliere: clic veri nella finestra (agente passo passo) o scorciatoie alla cieca."""
    try:
        from kestra_pc_agent import agent_ready
        return agent_ready() or os.name == "nt"  # su Windows l'agente si installa da solo al primo compito
    except Exception:
        return False


def run_task_and_report(cmd: dict, cfg: dict, log_fn) -> None:
    """Compito passo passo sul PC; l'esito vero (fatto, domanda, errore) torna al server."""
    from kestra_pc_agent import run_pc_task
    res = run_pc_task(cmd.get("target", ""), cfg, log_fn, api_call, execute_pc_command,
                      lambda t: speak_tts(t) if cfg.get("speak", True) else None,
                      confirmed=(cmd.get("args") == "confirmed"))
    if not cmd.get("id"):
        return
    try:
        api_call(cfg, "POST", "/devices/result", {"id": cmd.get("id"), "ok": res.get("end") != "errore",
                                                   "error": "" if res.get("end") != "errore" else res.get("say", "")[:200],
                                                   "say": res.get("say", "")[:300], "end": res.get("end", ""),
                                                   "activeWindow": (get_pc_metrics() or {}).get("activeWindow", "")}, timeout=6)
    except Exception:
        pass


def bridge_ready() -> bool:
    """Il Bridge gira nel demone e l'estensione Chrome lo ha sentito negli ultimi 3 minuti."""
    try:
        import kestra_bridge_server
        return bool(kestra_bridge_server.STATE and kestra_bridge_server.STATE.extension_alive())
    except Exception:
        return False


def run_social_publish(cmd: dict, cfg: dict, log_fn) -> None:
    """Pubblica un post di Centro social dal browser del PC e riporta l'esito a /api/social/done."""
    import urllib.parse
    import kestra_bridge_server
    key, platform = cmd.get("args", ""), cmd.get("target", "")
    res = {"ok": False, "note": "post non trovato sul server", "clicked": False}
    try:
        q = urllib.parse.urlencode({"key": key, "platform": platform})
        post = api_call(cfg, "GET", f"/social/item?{q}", None, timeout=30)
        if post.get("video") and post.get("caption"):
            log_fn(f"Pubblico dal browser su {platform}: {post.get('title', '')}")
            res = kestra_bridge_server.publish_post_and_wait(kestra_bridge_server.STATE, post["video"], post["caption"], platform)
    except Exception as e:
        res = {"ok": False, "note": str(e)[:200], "clicked": False}
    log_fn(f"Esito pubblicazione dal browser ({platform}): {'ok' if res['ok'] else res['note']}")
    for attempt in range(3):
        try:
            api_call(cfg, "POST", "/social/done", {"key": key, "platform": platform, "ok": bool(res["ok"]),
                                                    "note": res.get("note", "")[:200], "via": "pc",
                                                    "clicked": bool(res.get("clicked")),
                                                    "verified": "browser" if res["ok"] else ""}, timeout=20)
            break
        except Exception:
            time.sleep(5 * (attempt + 1))


def run_montaggio(cmd: dict, cfg: dict, log_fn) -> None:
    """Monta il video chiesto a Kestra; l'esito vero (video pronto o errore) va al server da kestra_montaggio."""
    from kestra_montaggio import avvia_da_kestra
    avvia_da_kestra(cmd, cfg, log_fn, api_call, (lambda t: speak_tts(t)) if cfg.get("speak", True) else None)


def run_and_report(cmd: dict, log_fn, cfg: dict) -> None:
    """Esegue il comando e dice al server com'è andata: così Kestra non racconta di aver fatto ciò che è fallito."""
    ok, err = True, ""
    try:
        execute_pc_command(cmd, log_fn, cfg)
    except Exception as e:  # il comando è fallito: lo si riporta invece di tacere
        ok, err = False, str(e)[:200]
        log_fn(f"Comando non riuscito [{cmd.get('kind')}]: {err}")
    if not cmd.get("id") or (ok and (cmd.get("kind") or "").lower() in ("task", "montaggio_pubblica", "social_publish")):
        return  # il compito passo passo riporta da solo l'esito vero quando finisce
    try:
        api_call(cfg, "POST", "/devices/result", {"id": cmd.get("id"), "ok": ok, "error": err,
                                                   "activeWindow": (get_pc_metrics() or {}).get("activeWindow", "")}, timeout=6)
    except Exception:
        pass  # server non raggiungibile: il comando resta "consegnato"


# Certificati HTTPS. Su alcuni Windows 10 (es. un portatile poco aggiornato) Python legge dal sistema un
# certificato radice scaduto e ogni chiamata al server fallisce con "CERTIFICATE_VERIFY_FAILED: certificate has
# expired", mentre il browser funziona (Windows scarica da solo le radici nuove solo per il browser).
# Rimedio: l'elenco aggiornato di certifi; se manca, lo installa da solo una volta.
_SSL = {"ctx": None, "tried_install": False}


def ssl_context():
    if _SSL["ctx"] is None:
        try:
            import certifi  # elenco di certificati aggiornato, indipendente da Windows
            _SSL["ctx"] = ssl.create_default_context(cafile=certifi.where())
        except Exception:
            _SSL["ctx"] = ssl.create_default_context()
    return _SSL["ctx"]


def is_cert_error(e) -> bool:
    return "CERTIFICATE_VERIFY_FAILED" in str(getattr(e, "reason", "")) or "CERTIFICATE_VERIFY_FAILED" in str(e)


def fix_certificates() -> bool:
    """Installa certifi (una volta) e rifà il contesto. True se adesso c'è qualcosa di nuovo da riprovare."""
    try:
        import certifi  # noqa: F401  già presente: il problema è altrove (data e ora del PC?)
        return False
    except Exception:
        pass
    if _SSL["tried_install"]:
        return False
    _SSL["tried_install"] = True
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        py = Path(sys.executable).with_name("python.exe")
        subprocess.run([str(py) if py.exists() else sys.executable, "-m", "pip", "install", "--user", "--quiet", "certifi"],
                       creationflags=flags, timeout=120)
        import importlib
        importlib.invalidate_caches()
        import certifi  # noqa: F401
    except Exception:
        return False
    _SSL["ctx"] = None
    return True


def api_call(cfg: dict, method: str, path: str, payload: dict = None, timeout: float = 15) -> dict:
    base = cfg.get("server_url", "").strip().rstrip("/")
    token = cfg.get("server_token", "").strip()
    if not base or not token:
        raise RuntimeError("Configura URL e Token del server Jarvis.")
    if not base.startswith(("http://", "https://")):
        base = "https://" + base
    url = f"{base}/api{path}"
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        try:
            with urllib.request.urlopen(req, timeout=timeout, context=ssl_context()) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.URLError as e:
            if isinstance(e, urllib.error.HTTPError) or not is_cert_error(e) or not fix_certificates():
                raise
            with urllib.request.urlopen(req, timeout=timeout, context=ssl_context()) as resp:
                return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body_txt = ""
        try:
            body_txt = e.read().decode("utf-8", errors="ignore")
            err_obj = json.loads(body_txt)
            if err_obj.get("error"):
                raise RuntimeError(f"{err_obj['error']} (HTTP {e.code})")
        except RuntimeError:
            raise
        except Exception:
            pass
        raise RuntimeError(f"HTTP {e.code}: {e.reason}")


def open_jarvis_webapp(cfg: dict) -> None:
    base = cfg.get("server_url", "").strip().rstrip("/")
    if not base:
        return
    if not base.startswith(("http://", "https://")):
        base = "https://" + base
    if os.name == "nt":
        for edge in [
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        ]:
            if os.path.exists(edge):
                subprocess.Popen([edge, f"--app={base}", "--window-size=1100,820"])
                return
    webbrowser.open(base)


# ── Stile AetherOS / Kestra Bio-Sphere (65% violaceo crepuscolare / 35% verde bio-sintetico) ──
CY_BG = "#160B29"
CY_PANEL = "#1E0E38"
CY_NEON = "#62F0C8"
CY_VIOLA = "#B88FF7"
CY_LILLA = "#DCD0F8"
CY_TEXT = "#F4F1FC"
CY_MUTED = "#9D8ABF"
CY_ERR = "#FB7185"
CY_MONO = "Consolas"  # diventa "Cascadia Code" se è installato (vedi JarvisDesktopApp.__init__)


def cy_panel(root, title: str) -> tk.Frame:
    """Riquadro con barra bio-smeraldo a sinistra, filo lavanda e titolo tecnico; ritorna l'area interna."""
    outer = tk.Frame(root, bg=CY_BG, padx=14)
    outer.pack(fill="x", pady=(0, 10))
    tk.Label(outer, text=f"● {title}", font=(CY_MONO, 8, "bold"), fg=CY_LILLA, bg=CY_BG, anchor="w").pack(fill="x")
    box = tk.Frame(outer, bg=CY_PANEL, highlightbackground="#523B82", highlightthickness=1)
    box.pack(fill="x")
    tk.Frame(box, bg=CY_NEON, width=3).pack(side="left", fill="y")
    inner = tk.Frame(box, bg=CY_PANEL, padx=10, pady=8)
    inner.pack(side="left", fill="both", expand=True)
    return inner


def cy_button(parent, text: str, command, primary: bool = True, neon: bool = False) -> tk.Button:
    if neon:
        bg, fg, abg, afg = CY_NEON, "#091B16", "#8CF5D8", "#091B16"
    elif primary:
        bg, fg, abg, afg = CY_VIOLA, "#140A26", "#D2B6FF", "#140A26"
    else:
        bg, fg, abg, afg = "#140A26", CY_NEON, CY_NEON, "#091B16"
    return tk.Button(parent, text=text, command=command, font=(CY_MONO, 9, "bold"), bg=bg, fg=fg, activebackground=abg,
                     activeforeground=afg, relief="flat", bd=0, padx=12, pady=5, cursor="hand2",
                     highlightthickness=1, highlightbackground=CY_NEON if not primary or neon else CY_LILLA)


def cy_entry(parent, var, width=None, show=None, font=None) -> tk.Entry:
    kw = {"width": width} if width else {}
    if show:
        kw["show"] = show
    return tk.Entry(parent, textvariable=var, bg="#140A26", fg=CY_NEON, insertbackground=CY_NEON, relief="flat", bd=0,
                    highlightthickness=1, highlightbackground="#523B82", highlightcolor=CY_NEON,
                    selectbackground=CY_VIOLA, font=font or (CY_MONO, 9), **kw)


class JarvisDesktopApp:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.cfg = load_config()
        self.running = True
        self.online = False

        global CY_MONO
        try:
            from tkinter import font as tkfont
            if "Cascadia Code" in tkfont.families(root):
                CY_MONO = "Cascadia Code"
        except Exception:
            pass
        self.root.title("KESTRA // Desktop")
        self.root.geometry("680x560")
        self.root.configure(bg=CY_BG)

        # Testata: nome in font tecnico con l'ombra sfasata viola (glitch), filo neon sotto, stato a destra
        hdr = tk.Canvas(root, height=50, bg=CY_BG, highlightthickness=0)
        hdr.pack(fill="x")
        self.hdr = hdr
        self.status_lbl = tk.Label(hdr, text="○ IN ATTESA DI CONNESSIONE", font=(CY_MONO, 8, "bold"), fg=CY_NEON, bg=CY_BG)
        hdr.bind("<Configure>", lambda e: self._draw_header())
        self._draw_header()

        # Telemetria
        tele = cy_panel(root, "SISTEMA")
        self.tele_lbl = tk.Label(tele, text=f"PC: {socket.gethostname()} ({platform.system()} {platform.release()}) • RAM: --%", font=(CY_MONO, 9), fg=CY_NEON, bg=CY_PANEL)
        self.tele_lbl.pack(side="left")
        cy_button(tele, "APRI SFERA / WEB APP", lambda: open_jarvis_webapp(self.cfg), primary=False).pack(side="right")
        self.debug_btn = cy_button(tele, "● DEBUG", self.toggle_debug, primary=False)
        self.debug_btn.pack(side="right", padx=(0, 6))

        # Configurazione Server
        cfg_frame = cy_panel(root, "CONNESSIONE KESTRA CLOUD")
        tk.Label(cfg_frame, text="SERVER", fg=CY_MUTED, bg=CY_PANEL, font=(CY_MONO, 8, "bold")).grid(row=0, column=0, sticky="w")
        self.url_var = tk.StringVar(value=self.cfg.get("server_url", ""))
        cy_entry(cfg_frame, self.url_var, width=42).grid(row=0, column=1, padx=6, pady=3, sticky="ew", ipady=3)

        tk.Label(cfg_frame, text="TOKEN", fg=CY_MUTED, bg=CY_PANEL, font=(CY_MONO, 8, "bold")).grid(row=1, column=0, sticky="w")
        self.tok_var = tk.StringVar(value=self.cfg.get("server_token", ""))
        cy_entry(cfg_frame, self.tok_var, width=42, show="*").grid(row=1, column=1, padx=6, pady=3, sticky="ew", ipady=3)

        cy_button(cfg_frame, "SALVA E CONNETTI", self.save_and_connect).grid(row=0, column=2, rowspan=2, padx=4, sticky="ns", pady=3)
        cfg_frame.columnconfigure(1, weight=1)

        # Ascolto dal microfono del PC
        self.listen_var = tk.BooleanVar(value=bool(self.cfg.get("listen")))
        tk.Checkbutton(
            cfg_frame, text='Ascolta "Kestra" dal microfono del PC', variable=self.listen_var, command=self.toggle_listen,
            fg=CY_TEXT, bg=CY_PANEL, selectcolor="#000000", activebackground=CY_PANEL, activeforeground=CY_NEON,
            font=(CY_MONO, 9), highlightthickness=0, bd=0,
        ).grid(row=2, column=0, columnspan=3, sticky="w", pady=(6, 0))

        # Barra di comando diretta
        cmd_frame = tk.Frame(root, bg=CY_BG, padx=14)
        cmd_frame.pack(fill="x", pady=(0, 8))
        tk.Label(cmd_frame, text=">", font=(CY_MONO, 12, "bold"), fg=CY_NEON, bg=CY_BG).pack(side="left", padx=(0, 6))
        self.cmd_var = tk.StringVar()
        entry = cy_entry(cmd_frame, self.cmd_var, font=(CY_MONO, 10))
        entry.pack(side="left", fill="x", expand=True, ipady=6, padx=(0, 8))
        entry.bind("<Return>", lambda e: self.send_command())
        cy_button(cmd_frame, "INVIA ▸", self.send_command, neon=True).pack(side="right")

        # Logo animato di Kestra + registro attività
        mid = tk.Frame(root, bg=CY_BG, padx=14)
        mid.pack(fill="both", expand=True, pady=(0, 12))
        self.hud = tk.Canvas(mid, width=180, height=180, bg="#000000", highlightthickness=0)
        self.hud.pack(side="left", padx=(0, 10), anchor="n")
        self.hud_speed = 0.75
        logf = tk.Frame(mid, bg=CY_VIOLA, padx=1, pady=1)
        logf.pack(side="right", fill="both", expand=True)
        tk.Label(logf, text=" ▍ REGISTRO ", font=(CY_MONO, 8, "bold"), fg=CY_LILLA, bg="#120a1c", anchor="w").pack(fill="x")
        self.log_box = tk.Text(logf, bg="#000000", fg=CY_NEON, font=(CY_MONO, 9), relief="flat", bd=0, height=14, wrap="word",
                               insertbackground=CY_NEON, selectbackground=CY_VIOLA, padx=8, pady=6)
        self.log_box.pack(fill="both", expand=True)
        self.log("Kestra Desktop pronto. Chiudendo questa finestra il servizio continua in background.")

        self.root.protocol("WM_DELETE_WINDOW", self.on_close)
        self.draw_hud()
        self.thread = threading.Thread(target=self.heartbeat_loop, daemon=True)
        self.thread.start()
        # Il demone in background (ascolto dal microfono, HUD, comandi) scrive in jarvis_bg.log: le righe nuove
        # compaiono anche qui, così un errore dell'ascolto non resta invisibile.
        try:
            self.bg_pos = LOG_PATH.stat().st_size
        except Exception:
            self.bg_pos = 0
        self.root.after(2000, self.tail_bg_log)

    def tail_bg_log(self) -> None:
        if not self.running:
            return
        try:
            size = LOG_PATH.stat().st_size
            if size < self.bg_pos:
                self.bg_pos = 0
            if size > self.bg_pos:
                with open(LOG_PATH, "r", encoding="utf-8", errors="ignore") as f:
                    f.seek(self.bg_pos)
                    chunk = f.read()
                    self.bg_pos = f.tell()
                for line in chunk.splitlines()[-20:]:
                    line = line.strip()
                    if line:
                        msg = line.split("] ", 1)[-1]
                        self.log_box.insert("end", f"[sfondo] {msg}\n")
                self.log_box.see("end")
        except Exception:
            pass
        self._refresh_debug_btn()
        self.root.after(2000, self.tail_bg_log)

    def _apply_debug_btn(self, st: dict) -> None:
        if not self.running:
            return
        on = bool((st or {}).get("active"))
        sec = int((st or {}).get("elapsed") or 0)
        if on:
            mm, ss = divmod(sec, 60)
            self.debug_btn.configure(text=f"■ STOP DEBUG {mm}:{ss:02d}", bg=CY_ERR, fg="#ffffff", activebackground="#ff7be2", highlightbackground="#ffffff")
        else:
            self.debug_btn.configure(text="● DEBUG", bg="#000000", fg=CY_NEON, activebackground=CY_NEON, highlightbackground=CY_NEON)

    def _refresh_debug_btn(self) -> None:
        def work():
            try:
                import kestra_debug
                st = kestra_debug.daemon_call("status", port=DAEMON_PORT, timeout=0.6) or kestra_debug.status()
            except Exception:
                st = {"active": False, "elapsed": 0}
            self.root.after(0, lambda s=st: self._apply_debug_btn(s))
        threading.Thread(target=work, daemon=True).start()

    def toggle_debug(self) -> None:
        self.debug_btn.configure(text="… DEBUG")
        def work():
            try:
                import kestra_debug
                res = kestra_debug.daemon_call("toggle", port=DAEMON_PORT, timeout=8.0)
                if not res:
                    msg = kestra_debug.toggle(self.log)
                    res = {**kestra_debug.status(), "msg": msg}
                if res.get("msg"):
                    self.log(res["msg"])
                self.root.after(0, lambda s=res: self._apply_debug_btn(s))
            except Exception as e:
                self.log(f"Debug non disponibile: {e}")
                self.root.after(0, lambda: self._apply_debug_btn({"active": False, "elapsed": 0}))
        threading.Thread(target=work, daemon=True).start()

    def _draw_header(self) -> None:
        c = self.hdr
        c.delete("all")
        w = max(c.winfo_width(), 680)
        # titolo con l'alone sfasato (viola dietro, verde davanti), come il "glitch" della web app
        c.create_text(16, 25, text="KESTRA // DESKTOP", anchor="w", font=(CY_MONO, 15, "bold"), fill=CY_VIOLA)
        c.create_text(14, 24, text="KESTRA // DESKTOP", anchor="w", font=(CY_MONO, 15, "bold"), fill=CY_NEON)
        c.create_line(0, 48, w, 48, fill="#123d12")
        c.create_line(14, 48, 120, 48, fill=CY_NEON, width=2)
        c.create_polygon(w - 30, 48, w - 14, 48, w - 14, 32, fill="", outline=CY_VIOLA)
        c.create_window(w - 36, 24, window=self.status_lbl, anchor="e")

    def draw_hud(self) -> None:
        if not self.running:
            return
        c = self.hud
        c.delete("all")
        cx, cy = 90, 90
        # cornice ad angoli tagliati e scanline (stile cyberpunk), sotto al logo
        c.create_polygon(1, 1, 165, 1, 179, 15, 179, 179, 15, 179, 1, 165, outline="#1d5c12", fill="#000000")
        c.create_line(165, 1, 179, 15, fill=CY_NEON, width=2)
        c.create_line(1, 165, 15, 179, fill=CY_VIOLA, width=2)
        for yy in range(3, 178, 4):
            c.create_line(2, yy, 178, yy, fill="#050d05")
        t = time.time() * self.hud_speed

        def stepped(val, step_deg=22):
            i = math.floor(val)
            f = val - i
            m = (f / 0.35) ** 2 * (3 - 2 * (f / 0.35)) if f < 0.35 else 1.0
            return (i + m) * step_deg

        # Celle curve concentriche con caselle nodi figli che girano a scatti
        rings = [
            (36, 48, [(15, 70, 2), (125, 85, 2), (245, 75, 1)], 1.0, 1),
            (54, 68, [(40, 80, 3), (170, 90, 2), (290, 55, 2)], 1.35, -1),
            (73, 84, [(0, 65, 2), (110, 75, 2), (220, 85, 3)], 0.85, 1),
        ]
        for idx_r, (r_in, r_out, arcs, mult, d) in enumerate(rings):
            rot = stepped(t * mult, 20) * d
            r_mid = (r_in + r_out) / 2
            col = "#39ff14" if idx_r % 2 == 0 else "#a855f7"
            fill_c = "#061a06" if idx_r % 2 == 0 else "#160628"
            for start, span, kids in arcs:
                a0 = math.radians(start + rot)
                a1 = math.radians(start + span + rot)
                pts = []
                steps = 10
                for k in range(steps + 1):
                    ang = a0 + (a1 - a0) * (k / steps)
                    pts.extend([cx + math.cos(ang) * r_out, cy + math.sin(ang) * r_out])
                for k in range(steps, -1, -1):
                    ang = a0 + (a1 - a0) * (k / steps)
                    pts.extend([cx + math.cos(ang) * r_in, cy + math.sin(ang) * r_in])
                c.create_polygon(pts, outline=col, fill=fill_c, width=1.4)
                for j in range(kids):
                    ka = a0 + (a1 - a0) * ((j + 1) / (kids + 1))
                    kx = cx + math.cos(ka) * r_mid
                    ky = cy + math.sin(ka) * r_mid
                    c.create_rectangle(kx - 3, ky - 3, kx + 3, ky + 3, outline="#39ff14", fill="#4c1d95")

        c.create_oval(cx - 26, cy - 26, cx + 26, cy + 26, outline=CY_VIOLA, fill="#030204", width=2)
        # Simbolo pulito di Kestra a 3 punte
        c.create_line(cx - 12, cy - 3, cx, cy - 17, cx + 12, cy - 3, fill="#c084fc", width=1.8)
        c.create_line(cx - 12, cy - 3, cx - 8, cy + 4, cx - 8, cy + 16, fill="#c084fc", width=1.6)
        c.create_line(cx + 12, cy - 3, cx + 8, cy + 4, cx + 8, cy + 16, fill="#c084fc", width=1.6)
        c.create_line(cx - 12, cy - 3, cx + 8, cy + 16, fill="#c084fc", width=1.6)
        c.create_line(cx + 12, cy - 3, cx - 8, cy + 16, fill="#c084fc", width=1.6)
        c.create_line(cx - 8, cy + 4, cx, cy + 16, cx + 8, cy + 4, fill="#c084fc", width=1.6)
        c.create_line(cx - 3, cy - 10, cx - 3, cy - 6, fill="#39ff14", width=2)
        c.create_line(cx + 3, cy - 10, cx + 3, cy - 6, fill="#39ff14", width=2)
        c.create_line(cx, cy - 5, cx, cy - 1, fill="#39ff14", width=2)
        self.root.after(45, self.draw_hud)

    def on_close(self) -> None:
        self.running = False
        ensure_bg_daemon()
        self.root.destroy()

    def log(self, msg: str) -> None:
        ts = time.strftime("%H:%M:%S")
        self.root.after(0, lambda: (self.log_box.insert("end", f"[{ts}] {msg}\n"), self.log_box.see("end")))

    def save_and_connect(self) -> None:
        self.cfg["server_url"] = self.url_var.get().strip().rstrip("/")
        self.cfg["server_token"] = self.tok_var.get().strip()
        save_config(self.cfg)
        self.log("Configurazione salvata. Verifica connessione a Jarvis Cloud...")
        threading.Thread(target=self.ping_once, daemon=True).start()

    def toggle_listen(self) -> None:
        on = bool(self.listen_var.get())
        if on:
            try:
                import kestra_ascolto
                missing = kestra_ascolto.missing_dependencies()
            except Exception as e:
                missing = str(e)
            if missing:
                self.listen_var.set(False)
                messagebox.showinfo(
                    "Ascolto dal PC",
                    "Per ascoltare dal microfono servono alcuni componenti (una volta sola).\n\n"
                    "Fai doppio clic su Installa_Ascolto.bat nella cartella di Kestra Desktop, poi riattiva questa casella.\n\n"
                    f"Mancano: {missing}",
                )
                return
        self.cfg = load_config()
        self.cfg["listen"] = on
        save_config(self.cfg)
        ensure_bg_daemon()
        self.log("Ascolto dal microfono attivato: parte in background entro pochi secondi." if on else "Ascolto dal microfono disattivato.")

    def ping_once(self) -> None:
        try:
            pc_name = pc_label(self.cfg)
            plat = f"{platform.system()} {platform.release()}"
            res = api_call(
                self.cfg,
                "POST",
                "/devices/heartbeat",
                {
                    "id": pc_id(),
                    "form": pc_form(),
                    "kind": "desktop",
                    "name": pc_name,
                    "platform": plat,
                    "poll": not is_bg_running(),
                    "metrics": get_pc_metrics(),
                    "profiles": list_chrome_profiles(),
                    "agent": pc_agent_ready(),
                    "apps": ["Chrome", "Edge", "VS Code", "Esplora File", "PowerShell", "Blocco Note", "Calcolatrice", "Spotify"],
                },
            )
            self.online = True
            self.root.after(0, lambda: self.status_lbl.configure(text="● CONNESSO A KESTRA CLOUD", fg=CY_NEON))
            self.log("Connesso con successo a Jarvis Cloud! Il PC è online.")
            for cmd in res.get("commands") or []:
                run_and_report(cmd, self.log, self.cfg)
        except Exception as e:
            self.online = False
            self.root.after(0, lambda: self.status_lbl.configure(text="○ ERRORE DI CONNESSIONE", fg=CY_ERR))
            self.log(f"Connessione non riuscita: {e}")

    def send_command(self) -> None:
        text = self.cmd_var.get().strip()
        if not text:
            return
        self.cmd_var.set("")
        self.log(f"Tu: {text}")

        def work():
            try:
                out = api_call(self.cfg, "POST", "/chat", {"text": text, "session": "main", "source": "app", "deviceKind": "pc", "clientId": "desktop-app", "deviceId": pc_id()})
                reply = out.get("reply", "")
                model = out.get("model", "")
                self.log(f"Jarvis ({model}): {reply}")
                if self.cfg.get("speak", True):
                    speak_tts(reply)
            except Exception as e:
                self.log(f"Errore: {e}")

        threading.Thread(target=work, daemon=True).start()

    def heartbeat_loop(self) -> None:
        pc_name = pc_label(self.cfg)
        plat = f"{platform.system()} {platform.release()}"
        apps = ["Chrome", "Edge", "VS Code", "Esplora File", "PowerShell", "Blocco Note", "Calcolatrice", "Spotify"]
        last_err = None
        while self.running:
            metrics = get_pc_metrics()
            self.root.after(
                0,
                lambda m=metrics: self.tele_lbl.configure(
                    text=f"{pc_name} ({plat}) • RAM: {m['ram']}% • Attivo: {m['activeWindow'][:28] or 'Desktop'}"
                ),
            )
            if self.cfg.get("server_url") and self.cfg.get("server_token"):
                try:
                    res = api_call(
                        self.cfg,
                        "POST",
                        "/devices/heartbeat",
                        {
                            "id": pc_id(),
                            "form": pc_form(),
                            "kind": "desktop",
                            "name": pc_name,
                            "platform": plat,
                            "poll": not is_bg_running(),
                            "metrics": metrics,
                            "profiles": list_chrome_profiles(),
                            "agent": pc_agent_ready(),
                            "apps": apps,
                        },
                    )
                    if not self.online:
                        self.online = True
                        self.root.after(0, lambda: self.status_lbl.configure(text="● CONNESSO A KESTRA CLOUD", fg=CY_NEON))
                        self.log("PC registrato e connesso al sistema multi-dispositivo di Jarvis.")
                    for cmd in res.get("commands") or []:
                        run_and_report(cmd, self.log, self.cfg)
                    wait = poll_wait(res)
                    last_err = ""
                except Exception as e:
                    wait = 10
                    self.online = False
                    # Mai fermi in silenzio su "In attesa di connessione": il motivo si vede e finisce nel registro.
                    err = str(e)[:140] or e.__class__.__name__
                    if err != last_err:
                        last_err = err
                        self.log(f"Connessione al server non riuscita: {err}")
                        self.root.after(0, lambda m=err: self.status_lbl.configure(text=f"○ Errore: {m[:60]} (riprovo…)", fg=CY_LILLA))
            else:
                wait = 5
                if last_err != "token":
                    last_err = "token"
                    self.log("Manca l'indirizzo del server o il token: incollali e premi Salva e Connetti.")
                    self.root.after(0, lambda: self.status_lbl.configure(text="○ Manca il token: incollalo e premi Salva e Connetti", fg=CY_LILLA))
            time.sleep(wait)


def poll_wait(res) -> float:
    """Il server dice tra quanto richiedere: 2 secondi quando il Capo usa Kestra, di più quando è tutto fermo."""
    try:
        return min(30.0, max(2.0, float(res.get("nextPollMs") or 2000) / 1000))
    except (TypeError, ValueError, AttributeError):
        return 2.0


DAEMON_PORT = 47621
HUD_PORT = 47833
LOG_PATH = DIR / "jarvis_bg.log"
# Cambia a ogni aggiornamento del demone: la finestra riavvia un demone vecchio rimasto acceso.
def _code_version() -> str:
    """Impronta del codice del demone: cambia da sola a ogni aggiornamento della cartella (prima andava
    cambiata a mano e un demone vecchio, per esempio senza la correzione dei certificati, restava acceso)."""
    import hashlib
    h = hashlib.sha1()
    for name in ("jarvis_desktop.py", "kestra_ascolto.py", "kestra_pc_agent.py", "kestra_hud.py", "kestra_stream.py"):
        try:
            h.update((DIR / name).read_bytes())
        except Exception:
            pass
    return h.hexdigest()[:12]


DAEMON_VERSION = _code_version()
VERSION_PATH = DIR / "jarvis_bg.version"


def restart_old_daemon(force: bool = False) -> None:
    """Un demone avviato con il programma vecchio continua a girare con il codice vecchio: lo chiude (e con esso l'HUD)."""
    if not force:
        if not is_bg_running():
            return
        try:
            if VERSION_PATH.read_text(encoding="utf-8").strip() == DAEMON_VERSION:
                return
        except Exception:
            pass
    if os.name != "nt":
        return
    try:
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True, creationflags=flags, timeout=10).stdout
        targets = (f"127.0.0.1:{DAEMON_PORT}", f"127.0.0.1:{HUD_PORT}")
        pids = set()
        for line in out.splitlines():
            parts = line.split()
            if len(parts) >= 5 and parts[1] in targets and parts[3].upper() in ("LISTENING", "IN ASCOLTO"):
                pids.add(parts[-1])
        for pid in pids:
            subprocess.run(["taskkill", "/PID", pid, "/F"], capture_output=True, creationflags=flags, timeout=10)
        if pids:
            time.sleep(1.0)
    except Exception:
        pass


def is_bg_running() -> bool:
    try:
        with socket.create_connection(("127.0.0.1", DAEMON_PORT), timeout=0.25):
            return True
    except Exception:
        return False


def ensure_bg_daemon() -> None:
    if is_bg_running():
        return
    pyw = Path(sys.executable).with_name("pythonw.exe")
    exe = str(pyw) if pyw.exists() else sys.executable
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        subprocess.Popen([exe, str(Path(__file__).resolve()), "--bg"], cwd=str(DIR), creationflags=flags)
    except Exception:
        pass


def bg_log(msg: str) -> None:
    try:
        ts = time.strftime("%Y-%m-%d %H:%M:%S")
        with open(LOG_PATH, "a", encoding="utf-8") as f:
            f.write(f"[{ts}] {msg}\n")
    except Exception:
        pass
    dbg = sys.modules.get("kestra_debug")
    if dbg:
        dbg.note(msg)  # col debug acceso finisce anche nella trascrizione, al secondo giusto


HUD_STATE = DIR / "hud_state.json"


def hud_state(s: str) -> None:
    """Stato dell'ascolto per il logo dell'HUD (kestra_hud.py lo legge): WAITING, LISTENING, THINKING, SPEAKING."""
    try:
        tmp = HUD_STATE.with_suffix(".tmp")
        tmp.write_text(json.dumps({"s": s, "at": time.time()}), encoding="utf-8")
        os.replace(tmp, HUD_STATE)
    except Exception:
        pass


# ── Modalità sonno condivisa (Alessio 27/11/2026: "per fare dormire Kestra deve funzionare anche sul telefono e
# sul PC, serve un pulsante da schiacciare"). Lo stato vero sta sul server (/api/sonno): il pulsante dell'app,
# quello della Barra Start (socket del demone, "sonno:toggle") e la voce sul PC lo cambiano per tutti.
# Il demone lo riceve nel battito e lo applica all'ascolto (set_sleep) o, ad ascolto spento, al file kestra_dorme.flag.
SONNO_FLAG = DIR / "kestra_dorme.flag"
_SONNO = {"on": None, "at": 0, "listener": None, "dirty": None, "quiet_until": 0.0}


def sonno_locale() -> bool:
    lst = _SONNO["listener"]
    if lst is not None and getattr(lst, "alive", False):
        return bool(getattr(lst, "asleep", False))
    return SONNO_FLAG.exists()


def sonno_applica(on: bool) -> None:
    """Addormenta o sveglia Kestra su questo PC, senza avvisare il server (lo fa chi chiama, se serve)."""
    on = bool(on)
    _SONNO["on"] = on
    lst = _SONNO["listener"]
    if lst is not None and getattr(lst, "alive", False):
        if bool(getattr(lst, "asleep", False)) != on:
            lst.set_sleep(on, notify=False)
        return
    try:
        SONNO_FLAG.write_text("1") if on else (SONNO_FLAG.unlink() if SONNO_FLAG.exists() else None)
    except OSError:
        pass
    hud_state("SLEEP" if on else "WAITING")


def sonno_avvisa(on: bool) -> None:
    """Il PC ha cambiato stato (voce, battimani, Ctrl+Alt+K, pulsante della Barra Start): lo dice al server."""
    on = bool(on)
    _SONNO["on"] = on
    _SONNO["dirty"] = on
    _SONNO["quiet_until"] = time.time() + 10  # intanto il battito non deve riportare lo stato vecchio

    def work():
        try:
            res = api_call(load_config(), "POST", "/sonno", {"on": on, "by": pc_id()}, timeout=6)
            s = res.get("sonno") or {}
            if bool(s.get("on")) == on:
                _SONNO["at"] = max(_SONNO["at"], int(s.get("at") or 0))
                if _SONNO["dirty"] == on:
                    _SONNO["dirty"] = None
        except Exception as e:
            bg_log(f"Sonno: server non raggiungibile, riprovo al prossimo battito ({e}).")

    threading.Thread(target=work, daemon=True).start()


def sonno_dal_server(s) -> None:
    """Stato del sonno arrivato col battito: se un altro dispositivo l'ha cambiato, il PC si adegua."""
    if not isinstance(s, dict):
        return
    on, at = bool(s.get("on")), int(s.get("at") or 0)
    if _SONNO["dirty"] is not None:  # un cambio fatto qui non è ancora arrivato al server
        if on == _SONNO["dirty"]:
            _SONNO["dirty"] = None
            _SONNO["at"] = max(_SONNO["at"], at)
        elif time.time() > _SONNO["quiet_until"]:
            sonno_avvisa(_SONNO["dirty"])
        return
    if time.time() < _SONNO["quiet_until"] and at <= _SONNO["at"]:
        return
    if at > _SONNO["at"] or _SONNO["on"] is None:
        _SONNO["at"] = max(_SONNO["at"], at)
        if on != sonno_locale():
            bg_log("Kestra dorme (dal telefono o da un altro dispositivo)." if on else "Kestra è sveglia (dal telefono o da un altro dispositivo).")
            sonno_applica(on)
        else:
            _SONNO["on"] = on


def sonno_comando(raw: str) -> dict:
    """Socket del demone: sonno:status | sonno:on | sonno:off | sonno:toggle (pulsante della Barra Start)."""
    what = str(raw or "").strip().lower().split(":", 1)[-1]
    cur = sonno_locale()
    want = {"on": True, "off": False, "toggle": not cur}.get(what)
    if want is not None and want != cur:
        sonno_applica(want)
        sonno_avvisa(want)
        bg_log("Kestra dorme (pulsante sul PC)." if want else "Kestra è sveglia (pulsante sul PC).")
    return {"sonno": sonno_locale()}


def sonno_nuovo_ascolto(listener) -> None:
    """Ascolto appena (ri)acceso: parte sveglio, ma se Kestra dorme per tutti si riaddormenta subito."""
    _SONNO["listener"] = listener
    if listener is not None and _SONNO["on"]:
        listener.set_sleep(True, notify=False)


def manage_listener(listener, cfg: dict):
    """Accende o spegne l'ascolto dal microfono secondo la casella nella finestra (config "listen")."""
    want = bool(cfg.get("listen")) and bool(cfg.get("server_url")) and bool(cfg.get("server_token"))
    if listener and listener.alive and not want:
        listener.stop()
        if getattr(listener, "hotkey", None):
            listener.hotkey.stop()
        if getattr(listener, "debug_hotkey", None):
            listener.debug_hotkey.stop()
        bg_log("Ascolto dal microfono spento.")
        return None
    if want and not (listener and listener.alive):
        if listener and getattr(listener, "hotkey", None):
            listener.hotkey.stop()  # il tasto del vecchio ascolto si libera prima di registrarlo di nuovo
            if getattr(listener, "debug_hotkey", None):
                listener.debug_hotkey.stop()
            time.sleep(0.2)
        try:
            import kestra_ascolto
            missing = kestra_ascolto.missing_dependencies()
            if missing:
                bg_log(f"Ascolto non avviato: mancano {missing} (esegui Installa_Ascolto.bat).")
                cfg["listen"] = False
                save_config(cfg)
                return None

            def send(text, followup):
                payload = {"text": text, "session": "main", "source": "voice", "followup": followup, "deviceKind": "pc", "clientId": "desktop-voice", "deviceId": pc_id()}
                if kestra_ascolto.detect_pc_call():
                    payload["inCall"] = True
                return api_call(load_config(), "POST", "/chat", payload, timeout=60)

            def claim():
                # Ha sentito "Kestra": chiede al server se risponde il PC o un altro dispositivo (telefono).
                res = api_call(load_config(), "POST", "/voice/claim", {"deviceId": pc_id(), "kind": "desktop"}, timeout=3)
                return res.get("granted", True) is not False

            def release():
                api_call(load_config(), "POST", "/voice/release", {"deviceId": pc_id()}, timeout=3)

            def cloud_stt(wav_b64, prompt_text):
                return api_call(load_config(), "POST", "/transcribe", {"audioBase64": wav_b64, "mimeType": "audio/wav", "language": "it", "prompt": prompt_text}, timeout=10)

            # Soglia della voce (config "soglia_voce", 2.0-5.0, di base 3.0): più alta = serve parlare più forte.
            try:
                kestra_ascolto.THR_MULT = min(5.0, max(2.0, float(cfg.get("soglia_voce", kestra_ascolto.THR_MULT))))
            except (TypeError, ValueError):
                pass
            vocab_start()
            transcriber = kestra_ascolto.CloudTranscriber(cloud_stt, fallback_size=cfg.get("listen_model", "small"), log=bg_log)
            # Microfono dell'occhio XIAO: se listen_device = "occhio", o se il PC non ha nessun microfono e lo XIAO risponde
            import kestra_occhio
            mic_xiao = kestra_occhio.mic_source(cfg, kestra_ascolto.pc_has_mic)
            if mic_xiao:
                bg_log(f"Ascolto dal microfono dell'occhio XIAO ({mic_xiao.split('?')[0]}).")
            listener = kestra_ascolto.Listener(
                send=send, speak=lambda t: speak_tts(t, wait=True), log=bg_log, state=hud_state,
                claim=claim, release=release, local=local_command, stop_speak=stop_tts, fix=vocab_fix,
                in_call=kestra_ascolto.detect_pc_call,
                model_size=cfg.get("listen_model", "small"), device=None if mic_xiao else cfg.get("listen_device"),
                transcriber=transcriber, on_sleep=sonno_avvisa,
                stream_factory=(lambda cb: kestra_occhio.NetMicStream(mic_xiao, cb, log=bg_log)) if mic_xiao else None,
            )
            listener.start()
            sonno_nuovo_ascolto(listener)
            local_apps()  # l'elenco delle app si prepara subito, così il primo "apri ..." è già istantaneo
            # Sessione di lavoro: un tasto globale tiene Kestra sempre in ascolto (config "session_hotkey").
            listener.hotkey = kestra_ascolto.Hotkey(cfg.get("session_hotkey") or "ctrl+alt+k", listener.request_session_toggle, bg_log)
            listener.hotkey.start()
            # Debug: Ctrl+Alt+D accende/spegne la registrazione di schermo e trascrizione (config "debug_hotkey").
            listener.debug_hotkey = kestra_ascolto.Hotkey(cfg.get("debug_hotkey") or "ctrl+alt+d", debug_toggle, bg_log, what="Debug")
            listener.debug_hotkey.start()
        except Exception as e:
            bg_log(f"Ascolto non avviato: {e}")
            return None
    return listener


_VOCAB = {"v": None}


def vocab_start():
    """Vocabolario imparato (kestra_vocabolario.py): si carica, e ogni 10 minuti prende quello imparato dal telefono."""
    try:
        import kestra_vocabolario
    except Exception:
        return None
    if _VOCAB["v"] is None:
        _VOCAB["v"] = kestra_vocabolario.Vocab(
            push=lambda pairs: api_call(load_config(), "POST", "/vocab/learn", {"pairs": pairs}, timeout=8), log=bg_log)

        def sync():
            while True:
                try:
                    res = api_call(load_config(), "GET", "/vocab", timeout=8)
                    _VOCAB["v"].merge((res or {}).get("vocab"))
                except Exception:
                    pass
                time.sleep(600)
        threading.Thread(target=sync, daemon=True).start()
    return _VOCAB["v"]


def vocab_fix(text: str) -> str:
    v = _VOCAB["v"]
    return v.fix(text) if v else text


def local_command(text: str, woke: bool = True):
    """'Apri Steam', 'passa a WhatsApp': lo fa il PC all'istante, senza server né modello (Alessio, 24/11:
    "se dico apri ... app lo deve fare all'istante"). Con Kestra OS acceso decide lui (cartelle, "mi vedi?");
    senza, si aprono le app installate e si passa alle finestre aperte. None = la frase va a Kestra."""
    v = _VOCAB["v"]
    if v:
        # "quando dico cloud intendo Claude": si impara a mano (Alessio 25/11 sera)
        try:
            import kestra_vocabolario
            pair = kestra_vocabolario.parse_teach(text, woke)
        except Exception:
            pair = None
        if pair:
            v.add([pair])
            return {"reply": f"Ok: quando dici {pair[0]} capisco {pair[1]}."}
    out = _local_command(text, woke)
    if v:
        try:
            import kestra_ascolto
            # il comando è l'ultima frase di quello che ha sentito ("Non lo apre. Abre croma.")
            parts = [kestra_ascolto.normalize(p) for p in re.split(r"[.!?;:]+", text or "") if p.strip()]
            last = parts[-1] if parts else ""
            v.note_local(last, out is not None, any(kestra_ascolto.COMMAND_LIKE.match(p) for p in parts))
        except Exception:
            pass
    return out


def _local_command(text: str, woke: bool = True):
    dbg = debug_voice(text, woke)
    if dbg:
        return dbg
    out = kestra_os_command(text, woke)
    if out:
        return out
    return desktop_app_command(text)


def debug_voice(text: str, woke: bool = True):
    """'Kestra, avvia debug' / 'ferma debug': registra schermo e trascrizione in desktop/debug (kestra_debug.py)."""
    try:
        import kestra_os_comandi as comandi
        import kestra_debug
    except Exception:
        return None
    what = comandi.debug_command(text, woke)
    if what == "on":
        return {"reply": kestra_debug.start(bg_log)[1]}
    if what == "off":
        return {"reply": kestra_debug.stop()[1]}
    if what == "status":
        st = kestra_debug.status()
        if st.get("active"):
            m = int(st.get("elapsed", 0)) // 60
            return {"reply": f"Sì, il debug è acceso da {m} minut{'o' if m == 1 else 'i'}. Per chiuderlo di' ferma debug."}
        return {"reply": "No, il debug è spento. Di' avvia debug per accenderlo."}
    if what == "ask":
        # verbo non capito ("un po' di modalità debug"): mai al modello, che rispondeva "Chiusa" senza chiudere
        if kestra_debug.active():
            # debug PC 27/11: "Chiudi i debugg" col debug acceso → rispondeva come chiuderlo invece di chiuderlo.
            # Col debug già acceso, una frase corta col "debug" e il verbo storpiato vuol dire che hai finito.
            if re.search(r"\b(?:a+v+i|attiv|accend|inizi|parti|part)", comandi.norm(text)):
                return {"reply": kestra_debug.start(bg_log)[1]}  # "avia debug" col debug acceso: è già acceso
            return {"reply": kestra_debug.stop()[1]}
        return {"reply": kestra_debug.start(bg_log)[1]}
    return None


def debug_toggle():
    try:
        import kestra_debug
        msg = kestra_debug.toggle(bg_log)
        bg_log(f"Kestra: {msg}")
        speak_tts(msg, wait=False)
    except Exception as e:
        bg_log(f"Debug non disponibile: {e}")


_LOCAL_APPS = {"apps": None, "at": 0.0, "busy": False}


def _refresh_local_apps():
    try:
        import kestra_app_catalogo as catalogo
        _LOCAL_APPS["apps"] = catalogo.installed_apps() or []
        _LOCAL_APPS["at"] = time.time()
    except Exception as e:
        bg_log(f"Elenco app per i comandi veloci non riuscito: {e}")
        _LOCAL_APPS["apps"] = _LOCAL_APPS["apps"] or []
    finally:
        _LOCAL_APPS["busy"] = False


def local_apps(wait: float = 0.0) -> list:
    """App installate (cache 10 minuti, si rilegge in sottofondo: PowerShell può metterci qualche secondo)."""
    stale = _LOCAL_APPS["apps"] is None or time.time() - _LOCAL_APPS["at"] > 600
    if stale and not _LOCAL_APPS["busy"]:
        _LOCAL_APPS["busy"] = True
        t = threading.Thread(target=_refresh_local_apps, daemon=True)
        t.start()
        if _LOCAL_APPS["apps"] is None and wait:
            t.join(wait)
    return _LOCAL_APPS["apps"] or []


def desktop_app_command(text: str):
    try:
        import kestra_os_comandi as comandi
        import kestra_app_catalogo as catalogo
    except Exception:
        return None
    try:
        import kestra_finestre as fin
        wins = [{"id": int(h), "title": t[:80]} for h, t in fin.app_windows()][:14]
    except Exception:
        fin, wins = None, []
    c = comandi.parse(text, local_apps(wait=4.0), [], wins)
    if not c:
        # "apri tesi": non è un'app, forse un file con proprio quel nome
        try:
            import kestra_file
            parts = comandi.clauses(text)
            m = comandi.OPEN_RE.match(comandi.fix_heard(comandi.norm(parts[0] if parts else text)))
            if m and not comandi.KESTRA_OWN_RE.search(m.group(1)) and len(m.group(1)) >= 3:
                return kestra_file.strict_open(m.group(1), bg_log)
        except Exception as e:
            bg_log(f"Ricerca file non riuscita: {e}")
        return None
    if c["do"] in ("file_open", "file_find"):
        import kestra_file
        return kestra_file.do(c, bg_log)
    if c["do"] == "launch":
        name = c["app"].get("name", "")
        try:
            # si apre in un attimo e si controlla dopo che la finestra sia arrivata davvero (sennò il sito, o lo dice)
            threading.Thread(target=catalogo.launch_checked, daemon=True, kwargs=dict(
                app=c["app"], chrome_profile_name=str(load_config().get("chrome_profile") or ""), log=bg_log,
                say=lambda s: speak_tts(s))).start()
            return {"reply": f"Apro {name}."}
        except Exception as e:
            bg_log(f"Apertura veloce non riuscita ({name}): {e}")
            return None  # ci prova Kestra
    if c["do"] == "focus" and fin and c.get("win"):
        fin.focus(int(c["win"]["id"]))
        return {"reply": "Eccola."}
    if c["do"] == "click" and fin and fin.cursor_pos():
        fin.click(*fin.cursor_pos(), double=bool(c.get("double")))
        return {"reply": ""}
    if c["do"] == "close" and fin and c.get("win"):
        fin.close(int(c["win"]["id"]))
        return {"reply": "Chiusa."}
    return None  # cartelle, "mi vedi?", calibrazione: solo con Kestra OS


def kestra_os_command(text: str, woke: bool = True):
    """Chiede a Kestra OS (127.0.0.1:47840) se la frase è un comando del desktop. None se non è acceso o non lo è."""
    try:
        with socket.create_connection(("127.0.0.1", 47840), timeout=0.2):
            pass
    except OSError:
        return None
    try:
        req = urllib.request.Request("http://127.0.0.1:47840/os/comando", data=json.dumps({"text": text, "woke": woke}).encode("utf-8"),
                                     method="POST", headers={"Content-Type": "application/json"})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # locale: mai attraverso un proxy
        with opener.open(req, timeout=60) as r:
            out = json.loads(r.read().decode("utf-8") or "{}")
        return {"reply": out.get("reply", "")} if out.get("handled") else None
    except Exception as e:
        bg_log(f"Kestra OS non risponde al comando: {e}")
        return None


_HUD = {"warned": False, "mtime": 0.0}
HUD_LOG = DIR / "hud.log"


def manage_hud(proc, tried: float, cfg: dict):
    """Tiene acceso l'HUD di Kestra sopra lo schermo (config "hud", acceso di base se c'è pywebview)."""
    want = cfg.get("hud", True) and bool(cfg.get("server_url")) and bool(cfg.get("server_token"))
    hud_script = DIR / "kestra_hud.py"
    try:
        cur_mtime = hud_script.stat().st_mtime
    except Exception:
        cur_mtime = 0.0
    if proc is not None and proc.poll() is not None:
        # L'HUD si è chiuso da solo: il motivo (ultime righe di hud.log) compare nella finestra.
        try:
            tail = [l.strip() for l in HUD_LOG.read_text(encoding="utf-8", errors="ignore").splitlines() if l.strip()][-3:]
        except Exception:
            tail = []
        bg_log(f"HUD chiuso (codice {proc.returncode})" + (": " + " | ".join(tail)[:300] if tail else "") + ". Riprovo tra un minuto.")
        proc = None
    if proc is not None and proc.poll() is None:
        if not want:
            proc.terminate()
            bg_log("HUD spento.")
            return None, tried
        if cur_mtime and _HUD["mtime"] and cur_mtime != _HUD["mtime"]:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except Exception:
                proc.kill()
            bg_log("HUD aggiornato su disco: riavvio con la nuova versione.")
            proc = None
            tried = 0.0
        else:
            return proc, tried
    if not want or time.time() - tried < 60:
        return None, tried
    tried = time.time()
    try:
        import importlib
        import importlib.util
        importlib.invalidate_caches()
        if importlib.util.find_spec("webview") is None:
            if not _HUD["warned"]:
                _HUD["warned"] = True
                bg_log("HUD non avviato: manca pywebview. Avvia una volta Installa_HUD.bat in questa cartella, poi riapri Kestra Desktop.")
            return None, tried
        exe = sys.executable
        if exe.lower().endswith("python.exe") and os.path.exists(exe[:-10] + "pythonw.exe"):
            exe = exe[:-10] + "pythonw.exe"
        # Gli errori dell'HUD (pythonw non ha console) finiscono in hud.log e vengono riportati qui sotto.
        err = open(HUD_LOG, "w", encoding="utf-8")
        proc = subprocess.Popen([exe, str(hud_script)], cwd=str(DIR), stdout=err, stderr=err)
        _HUD["mtime"] = cur_mtime
        bg_log("HUD di Kestra acceso sopra lo schermo.")
        return proc, tried
    except Exception as e:
        bg_log(f"HUD non avviato: {e}")
        return None, tried


def run_background_daemon() -> None:
    """Demone silenzioso in background: tiene il PC connesso anche ad app chiusa e dopo il riavvio."""
    lock_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        lock_sock.bind(("127.0.0.1", DAEMON_PORT))
        lock_sock.listen(1)
    except OSError:
        return  # già attivo in background

    def _serve_ctl(conn):
        try:
            conn.settimeout(0.08)
            raw = conn.recv(128).decode("utf-8", errors="ignore").strip()
            if raw.startswith("sonno:"):
                conn.sendall(json.dumps(sonno_comando(raw)).encode("utf-8"))
            elif raw.startswith("debug:"):
                import kestra_debug
                out = kestra_debug.handle_daemon_command(raw, log=bg_log, speak=lambda t: speak_tts(t, wait=False))
                if out is not None:
                    conn.sendall(json.dumps(out, ensure_ascii=False).encode("utf-8"))
        except Exception:
            pass
        finally:
            try:
                conn.close()
            except Exception:
                pass

    def accept_loop():
        while True:
            try:
                conn, _ = lock_sock.accept()
                threading.Thread(target=_serve_ctl, args=(conn,), daemon=True).start()
            except Exception:
                break

    threading.Thread(target=accept_loop, daemon=True).start()
    try:
        VERSION_PATH.write_text(DAEMON_VERSION, encoding="utf-8")
    except Exception:
        pass
    bg_log("Demone Jarvis Desktop avviato in background.")
    bridge_srv = None
    try:
        import kestra_bridge_server
        bridge_srv, _ = kestra_bridge_server.start_bridge_thread()
        bg_log(f"Kestra Bridge attivo su 127.0.0.1:{kestra_bridge_server.BRIDGE_PORT}")
    except Exception as e:
        bg_log(f"Kestra Bridge non avviato: {e}")
    plat = f"{platform.system()} {platform.release()}"
    apps = ["Chrome", "Edge", "VS Code", "Esplora File", "PowerShell", "Blocco Note", "Calcolatrice", "Spotify"]

    last_err = ""
    listener = None
    hud_proc, hud_tried = None, 0.0
    while True:
        if _code_version() != DAEMON_VERSION:
            bg_log("Rilevato aggiornamento di Kestra Desktop su disco: riavvio il demone e l'HUD.")
            if hud_proc is not None and hud_proc.poll() is None:
                try:
                    hud_proc.terminate()
                    hud_proc.wait(timeout=3)
                except Exception:
                    try:
                        hud_proc.kill()
                    except Exception:
                        pass
            if listener and listener.alive:
                listener.stop()
            try:
                lock_sock.close()
            except Exception:
                pass
            if bridge_srv is not None:
                try:
                    bridge_srv.shutdown()
                    bridge_srv.server_close()
                except Exception:
                    pass
            pyw = Path(sys.executable).with_name("pythonw.exe")
            exe = str(pyw) if pyw.exists() else sys.executable
            flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NO_WINDOW", 0)
            try:
                subprocess.Popen([exe, str(Path(__file__).resolve()), "--bg"], cwd=str(DIR), creationflags=flags)
            except Exception:
                pass
            return
        cfg = load_config()
        listener = manage_listener(listener, cfg)
        _SONNO["listener"] = listener
        hud_proc, hud_tried = manage_hud(hud_proc, hud_tried, cfg)
        if cfg.get("server_url") and cfg.get("server_token"):
            try:
                res = api_call(
                    cfg,
                    "POST",
                    "/devices/heartbeat",
                    {
                        "id": pc_id(),
                        "form": pc_form(),
                        "kind": "desktop",
                        "name": pc_label(cfg),
                        "platform": plat,
                        "poll": True,
                        "metrics": get_pc_metrics(),
                        # Microfono del PC acceso: se stai usando il PC, il telefono lascia rispondere lui.
                        "listening": bool(listener and listener.alive),
                        "profiles": list_chrome_profiles(),
                        "agent": pc_agent_ready(),
                        # Chrome aperto con l'estensione Kestra Bridge: i post di Centro social si pubblicano prima da qui.
                        "bridge": bridge_ready(),
                        "apps": apps,
                    },
                )
                last_err = ""
                sonno_dal_server(res.get("sonno"))
                for cmd in res.get("commands") or []:
                    run_and_report(cmd, bg_log, cfg)
                wait = poll_wait(res)
            except Exception as e:
                wait = 10  # server irraggiungibile: niente raffica di tentativi
                err_s = str(e)
                if err_s != last_err:
                    last_err = err_s
                    bg_log(f"Errore heartbeat: {err_s}")
        else:
            wait = 5
        time.sleep(wait)


if __name__ == "__main__":
    try:
        if "--bg" in sys.argv:
            run_background_daemon()
        else:
            restart_old_daemon(force=True)
            ensure_bg_daemon()
            root = tk.Tk()
            app = JarvisDesktopApp(root)
            root.mainloop()
    except Exception:
        import traceback
        err_txt = traceback.format_exc()
        try:
            (DIR / "startup_error.log").write_text(err_txt, encoding="utf-8")
        except Exception:
            pass
        if "--bg" not in sys.argv and os.name == "nt":
            try:
                ctypes.windll.user32.MessageBoxW(
                    0,
                    f"Kestra Desktop non è riuscito ad avviarsi.\n\nDettaglio salvato in startup_error.log:\n\n{err_txt[-600:]}",
                    "Kestra Desktop - Errore avvio",
                    0x10,
                )
            except Exception:
                pass
        raise
