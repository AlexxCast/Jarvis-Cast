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
import time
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


def chrome_cmd(wanted_profile: str = "", profile_dir: str = "", choose: bool = False) -> list:
    """choose=True (Alessio 27/11: "voglio scegliere ogni volta se apro un nuovo Google Chrome"): senza un profilo
    chiesto a voce o scelto nel menu, niente --profile-directory, così Chrome mostra "Chi usa Chrome?"."""
    exe = chrome_exe()
    if not exe:
        return []
    if choose and not str(wanted_profile or "").strip() and not str(profile_dir or "").strip():
        return [exe]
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


# App che sono anche un sito: se l'app del PC non si apre, Kestra apre il sito (Alessio 28/11: "quando cerco di
# aprire Claude dice apro Claude e poi non succede nulla"). Claude sul PC era la web app di Chrome del "Profile 2".
WEB_FALLBACK = {
    "claude": "https://claude.ai/new", "chatgpt": "https://chatgpt.com", "gemini": "https://gemini.google.com",
    "whatsapp": "https://web.whatsapp.com", "notion": "https://www.notion.so", "spotify": "https://open.spotify.com",
    "youtube music": "https://music.youtube.com", "telegram": "https://web.telegram.org", "discord": "https://discord.com/app",
    "instagram": "https://www.instagram.com", "gmail": "https://mail.google.com", "outlook": "https://outlook.live.com",
    "github": "https://github.com", "chrome remote desktop": "https://remotedesktop.google.com",
}


def web_fallback(name: str) -> str:
    n = re.sub(r"\s+", " ", str(name or "").lower()).strip()
    if n in WEB_FALLBACK:
        return WEB_FALLBACK[n]
    first = n.split(" ")[0] if n else ""
    return WEB_FALLBACK.get(first, "") if first in ("claude", "chatgpt", "gemini", "whatsapp", "notion", "spotify", "telegram", "discord") else ""


def is_chrome_web_app(app_id: str) -> bool:
    """Web app installata da Chrome (AppID "Chrome._crx_…" del menu Start)."""
    return "_crx_" in str(app_id or "").lower()


def shortcut_for(name: str, app_id: str = "", links: list = None) -> str:
    """Il collegamento .lnk del menu Start con quel nome: aprirlo è proprio quello che fa il clic nel menu Start
    (per le web app di Chrome lancia chrome_proxy.exe col profilo e l'app giusti). '' se non c'è."""
    n = str(name or "").strip().lower()
    if not n:
        return ""
    links = _start_menu_links() if links is None else links
    hits = [l for l in links if str(l.get("name", "")).strip().lower() == n and str(l.get("path", "")).lower().endswith(".lnk")]
    if is_chrome_web_app(app_id):
        hits.sort(key=lambda l: "chrome" not in str(l.get("folder", "")).lower())
    return hits[0]["path"] if hits else ""


def window_for(name: str, before: set, windows: list) -> int:
    """La finestra dell'app appena aperta: una NUOVA il cui titolo contiene il nome ("Claude" in "Nuova chat - Claude"),
    altrimenti una già aperta con quel nome (l'app era già lì: basta portarla davanti). windows = [(hwnd, titolo)]."""
    words = [w for w in re.split(r"[^a-z0-9]+", str(name or "").lower()) if len(w) >= 3 and not w.isdigit()]
    if not words:
        return 0
    def has(title):
        tl = str(title or "").lower()
        return any(re.search(rf"(?<![a-z0-9]){re.escape(w)}(?![a-z0-9])", tl) for w in words)
    new = [h for h, ttl in windows if h not in before and has(ttl)]
    if new:
        return new[0]
    old = [h for h, ttl in windows if h in before and has(ttl)]
    return old[0] if old else 0


def launch_checked(app: dict, chrome_profile_name: str = "", profile_dir: str = "", log=print, say=None,
                   wait_s: float = 9.0, windows_fn=None, focus_fn=None, open_url=None, sleep=time.sleep,
                   choose_profile: bool = False) -> str:
    """Apre l'app e CONTROLLA che si sia aperta davvero: se entro qualche secondo non c'è la sua finestra, apre il
    sito (Claude → claude.ai) e, se non c'è nemmeno quello, lo dice invece di far finta di niente.
    Restituisce "app", "gia_aperta", "sito" o "niente". Da chiamare in un thread: aspetta la finestra."""
    name = str((app or {}).get("name") or "")
    app_id = str((app or {}).get("id") or "")
    if not name:  # app senza nome (non in elenco): niente da controllare
        launch(app_id, chrome_profile_name, profile_dir, choose_profile=choose_profile)
        return "app"
    if windows_fn is None or focus_fn is None:
        import kestra_finestre as fin
        windows_fn = windows_fn or fin.app_windows
        focus_fn = focus_fn or fin.focus
    url0 = web_fallback(name)
    if url0 and name.lower() in _rotte():
        # già vista non aprirsi (Alessio 28/11: "non si apriva nemmeno se lo cliccavo io"): subito il sito, senza
        # aspettare. Se il collegamento cambia (app reinstallata) si riprova l'app.
        if _rotte().get(name.lower()) == _lnk_stamp(name, app_id):
            log(f"{name}: l'app del PC non si apre, vado diretta al sito {url0}")
            (open_url or _open_url_chrome)(url0, chrome_profile_name, profile_dir)
            return "sito"
    before_list = windows_fn()
    before = {h for h, _ in before_list}
    already = window_for(name, set(), before_list)
    try:
        launch(app_id, chrome_profile_name, profile_dir, name=name, choose_profile=choose_profile)
    except Exception as e:
        log(f"Apertura di {name} non riuscita: {e}")
    steps = max(1, int(wait_s / 0.5))
    for _ in range(steps):
        sleep(0.5)
        h = window_for(name, before, windows_fn())
        if h and (h not in before or h == already):
            try:
                focus_fn(h)
            except Exception:
                pass
            return "app" if h not in before else "gia_aperta"
    url = web_fallback(name)
    if url:
        log(f"{name}: nessuna finestra dopo {wait_s:.0f} s, apro il sito {url}")
        _segna_rotta(name, _lnk_stamp(name, app_id))
        try:
            (open_url or _open_url_chrome)(url, chrome_profile_name, profile_dir)
            return "sito"
        except Exception as e:
            log(f"Anche il sito di {name} non si apre: {e}")
    log(f"{name}: lanciata ma nessuna finestra si è aperta.")
    if say:
        say(f"{name} non si è aperta. Provo di nuovo se me lo chiedi, oppure aprila dal menu Start.")
    return "niente"


ROTTE = Path(__file__).resolve().parent / "os_app_rotte.json"


def _rotte() -> dict:
    try:
        d = json.loads(ROTTE.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _segna_rotta(name: str, stamp: str) -> None:
    try:
        d = _rotte()
        d[name.lower()] = stamp
        ROTTE.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass


def _lnk_stamp(name: str, app_id: str = "") -> str:
    """Impronta del collegamento: cambia se l'app viene reinstallata (allora si riprova ad aprirla)."""
    try:
        lnk = shortcut_for(name, app_id) if os.name == "nt" else ""
        return f"{app_id}|{int(os.path.getmtime(lnk))}" if lnk else app_id
    except Exception:
        return app_id


def _open_url_chrome(url: str, chrome_profile_name: str = "", profile_dir: str = "") -> None:
    cmd = chrome_cmd(chrome_profile_name, profile_dir)
    if cmd:
        subprocess.Popen(cmd + ["--new-window", url])  # noqa: S603
    else:
        import webbrowser
        webbrowser.open(url)


def launch(app_id: str, chrome_profile_name: str = "", profile_dir: str = "", name: str = "",
           choose_profile: bool = False) -> None:
    """Apre un'app dell'elenco: AppID del menu Start oppure percorso di un collegamento. profile_dir = cartella del
    profilo Chrome scelto nel menu (vince su quello del config). choose_profile=True (config os_chrome_scegli): senza
    un profilo scelto, Chrome mostra "Chi usa Chrome?"."""
    app_id = str(app_id or "")
    if not app_id:
        return
    if os.name != "nt":
        raise RuntimeError("Solo su Windows")
    if is_chrome(app_id):
        cmd = chrome_cmd("" if choose_profile else chrome_profile_name, profile_dir, choose=choose_profile)
        if cmd:
            subprocess.Popen(cmd)  # noqa: S603 (chrome.exe installato; col profilo niente "Chi usa Chrome?", senza lo chiede)
            return
    if is_chrome_web_app(app_id) and name:
        # Web app di Chrome (Claude): "explorer shell:AppsFolder\Chrome._crx_…" a volte non apre nulla e non dà
        # errori; il collegamento del menu Start invece è quello che usa il clic vero.
        lnk = shortcut_for(name, app_id)
        if lnk:
            os.startfile(lnk)  # noqa: S606
            return
    if os.path.exists(app_id):
        os.startfile(app_id)  # noqa: S606 (collegamento del menu Start dell'utente)
    else:
        subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + app_id])


def catalog() -> list:
    return group(installed_apps(), load_overrides())


if __name__ == "__main__":
    json.dump(catalog(), sys.stdout, indent=1, ensure_ascii=False)
