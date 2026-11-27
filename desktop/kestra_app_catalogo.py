#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Catalogo delle app installate per Kestra OS: le trova e le mette da sola in cartelle per categoria.

Perché così (24/11/2026): Alessio vuole che il desktop di Kestra raggruppi le app in cartelle senza fare niente.
- Le app arrivano da `Get-StartApps` (PowerShell): è l'elenco del menu Start, con programmi classici e app dello
  Store insieme, e ognuna si apre con `explorer shell:AppsFolder\\<AppID>`. Se PowerShell non risponde si leggono
  i collegamenti .lnk/.url delle cartelle del menu Start.
- La categoria si decide in locale, a zero token: parole nel nome, nell'AppID e nella cartella del menu Start.
  Le app che nessuna regola riconosce vanno in "Altro". Se Alessio sposta un'app in un'altra cartella, la scelta
  resta salvata (kestra_os_cartelle.json) e vince sempre sulle regole.
- Disinstallatori, guide e pagine "Leggimi" non sono app: restano fuori.
"""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

DIR = Path(__file__).resolve().parent
OVERRIDES = DIR / "kestra_os_cartelle.json"

# Ordine = priorità: la prima categoria che riconosce l'app vince. (nome cartella, icona, parole)
CATEGORIES = [
    ("Kestra", "◆", ["kestra", "jarvis"]),
    ("Giochi", "🎮", ["steam", "epic games", "epicgames", "gog galaxy", "battle.net", "ubisoft", "uplay", "ea app", "origin", "riot",
                      "league of legends", "valorant", "minecraft", "xbox", "roblox", "fortnite", "game", "gioco", "giochi",
                      "rockstar", "playnite", "heroic", "doom", "solitaire", "solitario", "itch", "retroarch", "emulator",
                      "geforce", "nvidia app", "msi afterburner", "rivatuner", "steamid", "rungameid"]),
    ("Sviluppo", "⌨", ["visual studio", "vs code", "vscode", "code -", "pycharm", "intellij", "android studio", "python",
                       "idle", "git ", "git bash", "github", "node.js", "nodejs", "docker", "wsl", "ubuntu", "terminal",
                       "powershell", "cmd", "prompt dei comandi", "antigravity", "cursor", "windsurf", "sublime", "notepad++",
                       "arduino", "postman", "anaconda", "jupyter", "unity", "unreal", "godot", "wireshark",
                       "putty", "filezilla", "winscp", "jdk", "java", "eclipse", "matlab", "r studio", "rstudio", "claude"]),
    ("Internet", "🌐", ["chrome", "firefox", "edge", "opera", "brave", "vivaldi", "browser", "tor ", "internet",
                        "qbittorrent", "utorrent", "free download", "idm", "jdownloader"]),
    ("Social e chat", "💬", ["whatsapp", "telegram", "discord", "instagram", "facebook", "messenger", "signal", "skype",
                             "teams", "zoom", "slack", "tiktok", "twitter", " x ", "threads", "snapchat", "line", "viber",
                             "mail", "gmail", "posta", "thunderbird", "outlook"]),
    ("Studio e ufficio", "📚", ["word", "excel", "powerpoint", "onenote", "office", "access", "publisher", "libreoffice",
                                "openoffice", "acrobat", "adobe reader", "pdf", "foxit", "sumatra", "calibre", "kindle",
                                "notion", "obsidian", "evernote", "anki", "zotero", "mendeley", "todo", "to do", "calendario",
                                "calendar", "note", "sticky", "blocco note", "notepad", "wordpad", "calcolatrice",
                                "calculator", "geogebra", "wolfram", "mathtype", "latex", "texstudio", "miktex", "dizionario",
                                "traduttore", "translator", "deepl", "grammarly"]),
    ("Grafica e video", "🎨", ["photoshop", "illustrator", "premiere", "after effects", "lightroom", "indesign", "audition",
                               "creative cloud", "gimp", "inkscape", "krita", "paint", "canva", "figma", "davinci", "resolve",
                               "capcut", "shotcut", "kdenlive", "openshot", "obs", "streamlabs", "handbrake", "clipchamp",
                               "foto", "photos", "camera", "fotocamera", "snipping", "cattura", "screenshot", "sharex",
                               "greenshot", "irfan", "xnview", "affinity", "corel", "autocad", "fusion 360", "sketchup",
                               "blender", "clip studio", "procreate", "meshy", "comfyui", "stable diffusion"]),
    ("Musica e film", "🎵", ["spotify", "joytify", "music", "musica", "itunes", "apple music", "deezer", "tidal", "amazon music",
                             "vlc", "media player", "lettore multimediale", "film e tv", "movies", "netflix", "prime video",
                             "disney", "crunchyroll", "plex", "kodi", "jellyfin", "stremio", "audacity", "fl studio", "ableton",
                             "reaper", "cubase", "winamp", "foobar", "mpc-hc", "potplayer", "youtube", "twitch", "podcast"]),
    ("Vita quotidiana", "☀", ["mappe", "maps", "meteo", "weather", "orologio", "clock", "sveglia", "sveglie", "alarm",
                               "notizie", "news", "registratore", "recorder", "contatti", "people", "salute", "fitness",
                               "banca", "bank", "paypal", "amazon", "ebay", "vinted", "uber", "booking", "trenitalia",
                               "italo", "öbb", "oebb", "ryanair", "google keep", "family", "famiglia"]),
    ("Sistema", "⚙", ["impostazioni", "settings", "pannello di controllo", "control panel", "gestione attività", "task manager",
                      "esplora file", "file explorer", "explorer", "regedit", "editor del registro", "servizi", "services",
                      "gestione computer", "gestione disco", "disk", "pulizia", "cleanup", "defrag", "ccleaner", "7-zip",
                      "winrar", "zip", "driver", "realtek", "intel", "amd", "radeon", "msi center", "dragon center",
                      "armoury", "logitech", "razer", "corsair", "steelseries", "hp ", "dell", "lenovo", "asus", "acer",
                      "windows security", "sicurezza di windows", "defender", "antivirus", "avast", "avg", "norton",
                      "malwarebytes", "kaspersky", "bitdefender", "backup", "onedrive", "dropbox", "google drive",
                      "icloud", "anydesk", "teamviewer", "parsec", "remote desktop", "desktop remoto", "vpn", "nordvpn",
                      "protonvpn", "monitor risorse", "resource monitor", "visualizzatore eventi", "event viewer",
                      "strumenti", "tools", "utilità", "accessibility", "accessibilità", "magnifier", "lente",
                      "narratore", "narrator", "tastiera", "keyboard", "store", "microsoft store", "winget", "update",
                      "aggiornamento", "hwinfo", "cpu-z", "gpu-z", "crystaldisk", "speccy", "everything", "powertoys"]),
]
ICONS = {name: icon for name, icon, _ in CATEGORIES}
ICONS["Altro"] = "▣"
ORDER = [name for name, _, _ in CATEGORIES] + ["Altro"]

# Non sono app da mettere sul desktop.
JUNK = re.compile(r"\b(uninstall|disinstall|rimuovi|unins\d*|readme|leggimi|license|licenza|manual|manuale|guida|help|"
                  r"documentation|documentazione|release notes|changelog|what's new|website|sito web|homepage|"
                  r"support|supporto|feedback hub|getting started|introduzione)\b", re.I)


def _norm(s: str) -> str:
    return " " + re.sub(r"\s+", " ", str(s or "").lower().replace("_", " ")).strip() + " "


def is_junk(name: str) -> bool:
    return bool(JUNK.search(str(name or "")))


def categorize(name: str, app_id: str = "", folder: str = "", overrides: dict = None) -> str:
    """Cartella di un'app. Prima la scelta di Alessio, poi il nome, poi AppID e cartella del menu Start."""
    if overrides:
        o = overrides.get(app_id) or overrides.get(name)
        if o:
            return o
    # Il nome pesa più di tutto: "Steam" in un AppID di Discord non deve vincere.
    for text in (_norm(name), _norm(folder + " " + app_id)):
        for cat, _icon, words in CATEGORIES:
            for w in words:
                w = w.lower()
                # parole corte (cmd, idle, obs, line…) solo intere; le altre all'inizio di una parola
                # ("steam" trova "steamapps", ma "posta" non trova "im-posta-zioni")
                end = r"(?![a-z0-9])" if len(w.strip()) <= 4 else ""
                if re.search(r"(?<![a-z0-9])" + re.escape(w.strip()) + end, text):
                    return cat
    return "Altro"


def load_overrides() -> dict:
    try:
        d = json.loads(OVERRIDES.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def save_override(key: str, folder: str) -> dict:
    d = load_overrides()
    folder = str(folder or "").strip()[:40]
    if folder:
        d[str(key)] = folder
    else:
        d.pop(str(key), None)
    OVERRIDES.write_text(json.dumps(d, indent=2, ensure_ascii=False), encoding="utf-8")
    return d


def group(apps: list, overrides: dict = None) -> list:
    """[{name, id, folder?}] → [{name, icon, apps:[…]}] in ordine fisso, senza doppioni né cartelle vuote."""
    seen, by = set(), {}
    for a in apps:
        name = str(a.get("name") or "").strip()
        if not name or is_junk(name):
            continue
        key = name.lower()
        if key in seen:
            continue
        seen.add(key)
        cat = categorize(name, a.get("id", ""), a.get("folder", ""), overrides)
        by.setdefault(cat, []).append({**a, "name": name, "cat": cat})
    out = []
    for cat in ORDER + sorted(c for c in by if c not in ORDER):
        if by.get(cat):
            out.append({"name": cat, "icon": ICONS.get(cat, "▣"), "apps": sorted(by[cat], key=lambda x: x["name"].lower())})
    return out


# ── Windows ──
def _start_apps_powershell() -> list:
    ps = ("[Console]::OutputEncoding=[Text.Encoding]::UTF8; "
          "Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress")
    flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
    out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                         timeout=25, creationflags=flags)
    data = json.loads(out.stdout.decode("utf-8", errors="ignore") or "[]")
    if isinstance(data, dict):
        data = [data]
    return [{"name": d.get("Name", ""), "id": d.get("AppID", "")} for d in data if d.get("Name") and d.get("AppID")]


def _start_menu_links() -> list:
    roots = [Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "Microsoft/Windows/Start Menu/Programs",
             Path(os.environ.get("APPDATA", "")) / "Microsoft/Windows/Start Menu/Programs"]
    out = []
    for root in roots:
        if not root.exists():
            continue
        for p in root.rglob("*"):
            if p.suffix.lower() in (".lnk", ".url"):
                rel = p.parent.relative_to(root).as_posix()
                out.append({"name": p.stem, "id": str(p), "folder": "" if rel == "." else rel, "path": str(p)})
    return out


def _folders_by_name() -> dict:
    """Nome app → cartella del menu Start (aiuta la categoria: "Giochi/…", "Strumenti di sistema/…")."""
    return {a["name"].lower(): a["folder"] for a in _start_menu_links() if a.get("folder")}


def installed_apps() -> list:
    if os.name != "nt":
        return []
    try:
        apps = _start_apps_powershell()
    except Exception:
        apps = []
    try:
        folders = _folders_by_name()
    except Exception:
        folders = {}
    if not apps:
        return _start_menu_links()
    for a in apps:
        a["folder"] = folders.get(a["name"].lower(), "")
    return apps


def is_chrome(app_id: str) -> bool:
    """Google Chrome vero (non le web app installate da Chrome, che hanno "_crx_" o stanno in "Chrome Apps")."""
    a = str(app_id or "").lower()
    return "chrome" in a and "_crx_" not in a and "chrome apps" not in a and "proxy" not in a and \
        (a in ("chrome", "google chrome") or a.endswith(("chrome.exe", "google chrome.lnk", "chrome.lnk")))


def chrome_exe() -> str:
    for base in (os.environ.get("PROGRAMFILES", r"C:\Program Files"), os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
                 os.environ.get("LOCALAPPDATA", "")):
        p = os.path.join(base, "Google", "Chrome", "Application", "chrome.exe") if base else ""
        if p and os.path.exists(p):
            return p
    return ""


def chrome_profile(local_state: dict, wanted: str = "") -> str:
    """Cartella del profilo con cui aprire Chrome: quello scelto in config (nome o cartella), altrimenti l'ultimo
    usato, altrimenti Default. Debug PC 26/11 sera: ogni "apri Chrome" mostrava "Chi usa Chrome?" e il Capo doveva
    scegliere il profilo a mano."""
    info = (local_state or {}).get("profile", {}) or {}
    cache = info.get("info_cache", {}) or {}
    w = str(wanted or "").strip().lower()
    if w:
        near = ""
        for d, i in cache.items():
            names = [n for n in [str(d).lower()] + [str(i.get(k, "")).lower() for k in ("name", "gaia_name", "user_name", "shortcut_name")] if n]
            if w in names:
                return d
            if not near and any(w in n or (len(n) >= 3 and n in w) for n in names):
                near = d
        if near:
            return near
    last = str(info.get("last_used") or "")
    if last and (not cache or last in cache):
        return last
    return "Default"


def chrome_local_state() -> dict:
    try:
        p = os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\User Data\Local State")
        if os.path.exists(p):
            with open(p, encoding="utf-8", errors="ignore") as f:
                return json.load(f)
    except Exception:
        pass
    return {}


def chrome_cmd(wanted_profile: str = "", profile_dir: str = "") -> list:
    exe = chrome_exe()
    if not exe:
        return []
    state = chrome_local_state()
    cache = ((state.get("profile") or {}).get("info_cache") or {})
    d = profile_dir if profile_dir and (not cache or profile_dir in cache) else chrome_profile(state, wanted_profile)
    return [exe, f"--profile-directory={d}"]


def chrome_profiles(local_state: dict = None) -> list:
    """Gli account di Chrome per sceglierli all'apertura (Alessio 27/11: "quando apro Google da Start non mi dà la
    selezione degli account, mi apre direttamente con l'accesso"): [{'dir', 'name', 'email'}], l'ultimo usato per
    primo. Chrome non ha un comando per aprire la sua finestra "Chi usa Chrome?" se è già aperto, quindi la scelta la
    fa Kestra OS e poi apre Chrome col profilo scelto."""
    state = chrome_local_state() if local_state is None else (local_state or {})
    info = state.get("profile", {}) or {}
    cache = info.get("info_cache", {}) or {}
    last = str(info.get("last_used") or "")
    out = []
    for d, i in cache.items():
        i = i or {}
        if i.get("is_ephemeral") or i.get("is_omitted_from_profile_list"):
            continue
        name = str(i.get("gaia_given_name") or i.get("name") or i.get("gaia_name") or d).strip()
        out.append({"dir": d, "name": name, "email": str(i.get("user_name") or "").strip()})
    out.sort(key=lambda p: (p["dir"] != last, p["dir"] != "Default", p["name"].lower()))
    return out


def launch(app_id: str, chrome_profile_name: str = "", profile_dir: str = "") -> None:
    """Apre un'app dell'elenco: AppID del menu Start oppure percorso di un collegamento. profile_dir = cartella del
    profilo Chrome scelto nel menu (vince su quello del config)."""
    app_id = str(app_id or "")
    if not app_id:
        return
    if os.name != "nt":
        raise RuntimeError("Solo su Windows")
    if is_chrome(app_id):
        cmd = chrome_cmd(chrome_profile_name, profile_dir)
        if cmd:
            subprocess.Popen(cmd)  # noqa: S603 (chrome.exe installato, col profilo: niente "Chi usa Chrome?")
            return
    if os.path.exists(app_id):
        os.startfile(app_id)  # noqa: S606 (collegamento del menu Start dell'utente)
    else:
        subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + app_id])


def catalog() -> list:
    return group(installed_apps(), load_overrides())


if __name__ == "__main__":
    json.dump(catalog(), sys.stdout, indent=1, ensure_ascii=False)
