"""
Ascolto di "Kestra" dal microfono del PC.

Il telefono sul comodino non sente il Capo alla scrivania: qui ascolta il PC, con un microfono vicino.
- Riconoscimento offline sul PC (faster-whisper), con il nome "Kestra" suggerito al modello: è la cosa
  più vicina ad "aggiungere la parola al vocabolario", che il riconoscimento di Android non permette.
- Il modello lavora solo quando qualcuno parla (rilevatore di voce a energia), non di continuo.
- Si attiva solo se la frase chiama Kestra (stesse regole del telefono: il nome all'inizio, o alla fine
  di una frase breve; le storpiature solo in posizione di chiamata, mai "questa sera..." o "a destra").
- Dopo una risposta che aspetta una replica, ascolta qualche secondo senza bisogno del nome.

Dipendenze (una volta sola): Installa_Ascolto.bat, cioè  pip install faster-whisper sounddevice numpy
"""

import base64
import io
import os
import queue
import re
import threading
import time
import wave
from pathlib import Path

SR = 16000
FRAME = 480  # 30 ms
# Suggerimento per Whisper: italiano, i nomi che dice il Capo, e nessun comando dentro. Prima c'era "Kestra, metti la
# musica": quando Whisper ripete il suggerimento sul rumore (lo fa) partiva la musica da sola (portatile, 25/11).
PROMPT = "Ciao Kestra. Parliamo in italiano: Chrome, WhatsApp, Steam, Discord, la cartella dei giochi, la visione."
FOLLOW_S = 60.0  # minimo 1 minuto di ascolto garantito dopo ogni chiamata/risposta (fuori call, poi si spegne da sola)
CALL_FOLLOW_S = 15.0  # durante una call sul PC: finestra breve solo dopo "Kestra" da solo o una domanda esplicita di Kestra
WAKE_REPLIES = ("Dimmi, Capo.", "Eccomi, Capo.", "Ti ascolto, Capo.", "Sì, Capo?")

# ------------------------------------------------------------------ riconoscere la chiamata

STRICT = re.compile(
    r"\b(kestra|chestra|questra|cestra|khestra|keistra|kesra|kestre|kestro|kestrah|chestre|chestro|kestrà|kesztra|"
    r"chiestra|kiestra|kestar|chestar|kestera|kesstra)\b"
)
CALL_WORDS = {
    "ehi", "hey", "ei", "hei", "ciao", "ok", "okay", "senti", "ascolta", "scusa", "scusami", "allora", "oh", "dimmi",
    "per", "favore", "cortesia", "ora", "adesso", "dico", "sentimi", "buongiorno", "buonasera", "buonanotte", "grazie",
    "e", "ma", "dai",
}
GREETINGS = {"ehi", "hey", "ei", "hei", "ehy", "ciao"}
COMMON_NEAR = {"questa", "cesta"}
NEVER_NEAR = {"destra", "extra", "estra", "sestra", "castra", "vestra", "testra"}
NEAR_EXTRA = {"kester", "kestar", "kestrel", "kestral", "kestera", "kesterà"}
ABOUT = re.compile(r"\b(film|marvel|serie|personagg\w*|attore|attrice|cinema|videogioc\w*|gioco|fumett\w*|si chiama|chiamat\w*|chiamano)\b")
ABOUT_BEFORE = {"di", "su", "con", "a", "il", "la", "un", "una", "questo", "questa", "quel", "quella", "tipo", "come", "della", "sulla", "alla", "dalla"}


def normalize(s: str) -> str:
    s = (s or "").lower()
    s = re.sub(r"[^a-z0-9àèéìòóù ]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def phonetic(w: str) -> str:
    w = w.replace("ch", "k").replace("qu", "k").replace("kh", "k").replace("x", "ks").replace("c", "k").replace("h", "")
    w = w.replace("à", "a").replace("è", "e").replace("é", "e")
    return re.sub(r"(.)\1+", r"\1", w)


def distance(a: str, b: str) -> int:
    d = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(b) + 1):
            cur = d[j]
            d[j] = min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] != b[j - 1]))
            prev = cur
    return d[len(b)]


def _near(t: str) -> bool:
    if len(t) < 4:
        return False
    k = phonetic(t)
    return distance(k, "kestra") <= 1 or t in NEAR_EXTRA or k in NEAR_EXTRA


def _near_call(tokens):
    """Il nome storpiato detto per chiamare: all'inizio, dopo al massimo parole di richiamo."""
    for i in range(min(4, len(tokens))):
        if any(w not in CALL_WORDS for w in tokens[:i]):
            break
        t = tokens[i]
        greeted = i > 0 and tokens[i - 1] in GREETINGS
        if i + 1 < len(tokens) and phonetic(t + tokens[i + 1]) == "kestra":
            return i, i + 1
        if t in NEVER_NEAR:
            continue
        if t in COMMON_NEAR:
            if greeted or len(tokens) == 1:
                return i, i
            continue
        if _near(t):
            return i, i
    return None


def wake_command(text: str, strict_only: bool = False):
    """None se la frase non chiama Kestra; altrimenti il comando che segue il nome ("" se c'è solo il nome).
    Con strict_only=True (es. durante una call sul PC) accetta solo "Kestra" vero e chiaro, mai parole vicine come "questa"."""
    norm = normalize(text)
    if not norm:
        return None
    m = STRICT.search(norm)
    if not m:
        if strict_only:
            return None
        tokens = norm.split()
        r = _near_call(tokens)
        if r is None:
            return None
        after = " ".join(tokens[r[1] + 1:])
        return None if (ABOUT.search(norm) and after) else after
    before = norm[:m.start()].split()
    after = norm[m.end():].strip()
    about = bool(ABOUT.search(norm)) or (len(before) > 1 and before[-1] in ABOUT_BEFORE)
    if len(before) <= 3 and all(w in CALL_WORDS for w in before):
        return None if (about and after) else after
    if about:
        return None
    if not after and len(before) <= (6 if strict_only else 12):
        return " ".join(before)
    if strict_only:
        return None
    return " ".join(before + after.split()).strip()


def is_cancel(text: str) -> bool:
    return bool(re.fullmatch(
        r"(ok |okay |va bene |perfetto )?(basta( così)?|grazie( mille| kestra)?|a posto( così)?|stop|annulla|lascia stare|ho finito|niente|silenzio|taci|zitta|non ascoltare|sono in (?:call|chiamata|riunione))( kestra| grazie| capo)*",
        normalize(text),
    ))


# ------------------------------------------------------------------ rilevamento call sul PC (Windows)

CALL_TITLE_RE = re.compile(
    r"(?:\bmeet\s*[-–—]\s*[a-z]{3}-[a-z]{4}-[a-z]{3}\b|"
    r"\bgoogle meet\b|"
    r"\bzoom meeting\b|\briunione zoom\b|"
    r"\bvideochiamata\b|\bchiamata vocale\b|\bchiamata in corso\b|\bin chiamata\b|\bchiamata di gruppo\b|"
    r"\bvoice call\b|\bvideo call\b|\bjitsi meet\b|\bslack huddle\b|\bwebex meeting\b|"
    r"(?:\briunione\b|\bmeeting\b|\bchiamata\b|\bcall\b).*\bmicrosoft teams\b|"
    r"\bmicrosoft teams\b.*(?:\briunione\b|\bmeeting\b|\bchiamata\b|\bcall\b))",
    re.IGNORECASE,
)

# Processi che non indicano una call (Kestra stessa o servizi di sistema Windows)
_MIC_IGNORE = {
    "python.exe", "pythonw.exe", "py.exe", "speechruntime.exe", "explorer.exe",
    "rundll32.exe", "searchhost.exe", "shellexperiencehost.exe", "lockapp.exe", "sihost.exe",
}
_UWP_PROC_HINTS = {
    "msteams": ("ms-teams.exe", "teams.exe"),
    "whatsapp": ("whatsapp.exe",),
    "skype": ("skype.exe", "skypeapp.exe"),
    "telegram": ("telegram.exe",),
    "zoom": ("zoom.exe",),
    "discord": ("discord.exe",),
    "slack": ("slack.exe",),
    "webex": ("ciscocollabhost.exe", "webex.exe"),
    "phone": ("phoneexperiencehost.exe",),
    "chatgpt": ("chatgpt.exe",),
}
_CALL_CACHE = {"at": 0.0, "val": ""}


def is_call_window_title(title: str) -> str:
    """Ritorna un'etichetta leggibile se il titolo della finestra indica una call/riunione attiva, altrimenti ''."""
    t = str(title or "").strip()
    if not t or not CALL_TITLE_RE.search(t):
        return ""
    low = t.lower()
    for name, key in (("Zoom", "zoom"), ("Teams", "teams"), ("Slack Huddle", "huddle"), ("Webex", "webex"),
                      ("Jitsi", "jitsi"), ("Google Meet", "meet"), ("Chiamata", "chiamata"), ("Call", "call")):
        if key in low:
            return name
    return "Call"


def _running_process_names() -> set:
    """Elenco dei processi attivi su Windows (minuscoli) via Toolhelp32: veloce (~1 ms), senza sottoprocessi."""
    if os.name != "nt":
        return set()
    try:
        import ctypes
        from ctypes import wintypes

        class PROCESSENTRY32W(ctypes.Structure):
            _fields_ = [
                ("dwSize", wintypes.DWORD),
                ("cntUsage", wintypes.DWORD),
                ("th32ProcessID", wintypes.DWORD),
                ("th32DefaultHeapID", ctypes.c_void_p),
                ("th32ModuleID", wintypes.DWORD),
                ("cntThreads", wintypes.DWORD),
                ("th32ParentProcessID", wintypes.DWORD),
                ("pcPriClassBase", ctypes.c_long),
                ("dwFlags", wintypes.DWORD),
                ("szExeFile", wintypes.WCHAR * 260),
            ]

        k32 = ctypes.windll.kernel32
        snap = k32.CreateToolhelp32Snapshot(0x2, 0)
        if snap in (-1, 0, ctypes.c_void_p(-1).value):
            return set()
        out = set()
        try:
            pe = PROCESSENTRY32W()
            pe.dwSize = ctypes.sizeof(PROCESSENTRY32W)
            if k32.Process32FirstW(snap, ctypes.byref(pe)):
                while True:
                    if pe.szExeFile:
                        out.add(pe.szExeFile.lower())
                    if not k32.Process32NextW(snap, ctypes.byref(pe)):
                        break
        finally:
            k32.CloseHandle(snap)
        return out
    except Exception:
        return set()


def _visible_window_titles() -> list:
    if os.name != "nt":
        return []
    try:
        import ctypes
        user32 = ctypes.windll.user32
        titles = []

        @ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
        def _cb(hwnd, _):
            if user32.IsWindowVisible(hwnd):
                n = user32.GetWindowTextLengthW(hwnd)
                if 2 <= n <= 220:
                    buf = ctypes.create_unicode_buffer(n + 1)
                    user32.GetWindowTextW(hwnd, buf, n + 1)
                    txt = buf.value.strip()
                    if txt:
                        titles.append(txt)
            return True

        user32.EnumWindows(_cb, 0)
        return titles
    except Exception:
        return []


def detect_mic_app_in_use(running_procs=None, entries=None) -> str:
    """Ritorna il nome dell'app che sta usando il microfono su Windows (esclusa Kestra/Python), oppure ''.
    entries (per test): lista di tuple (key_name, is_non_packaged, start_ts, stop_ts)."""
    if entries is None:
        if os.name != "nt":
            return ""
        entries = []
        try:
            import winreg
            base = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, base) as root:
                for i in range(winreg.QueryInfoKey(root)[0]):
                    sub = winreg.EnumKey(root, i)
                    if sub.lower() == "nonpackaged":
                        continue
                    try:
                        with winreg.OpenKey(root, sub) as sk:
                            st = int(winreg.QueryValueEx(sk, "LastUsedTimeStart")[0])
                            sp = int(winreg.QueryValueEx(sk, "LastUsedTimeStop")[0])
                            entries.append((sub, False, st, sp))
                    except OSError:
                        pass
                try:
                    with winreg.OpenKey(root, "NonPackaged") as npk:
                        for i in range(winreg.QueryInfoKey(npk)[0]):
                            sub = winreg.EnumKey(npk, i)
                            try:
                                with winreg.OpenKey(npk, sub) as sk:
                                    st = int(winreg.QueryValueEx(sk, "LastUsedTimeStart")[0])
                                    sp = int(winreg.QueryValueEx(sk, "LastUsedTimeStop")[0])
                                    entries.append((sub, True, st, sp))
                            except OSError:
                                pass
                except OSError:
                    pass
        except Exception:
            return ""
    if running_procs is None:
        running_procs = _running_process_names()
    procs = {p.lower() for p in (running_procs or ())}
    for key_name, non_pkg, start_ts, stop_ts in entries:
        if not start_ts or stop_ts != 0:
            continue
        low = str(key_name or "").lower()
        if "python" in low:
            continue
        if non_pkg:
            exe = low.replace("#", "/").rsplit("/", 1)[-1]
            if not exe or exe in _MIC_IGNORE:
                continue
            if procs and exe not in procs:
                continue  # app chiusa/crashata in passato con LastUsedTimeStop rimasto a 0
            return exe.removesuffix(".exe") if hasattr(exe, "removesuffix") else (exe[:-4] if exe.endswith(".exe") else exe)
        # App Store/UWP (es. MSTeams, WhatsAppDesktop): verifica che il processo corrispondente sia davvero in esecuzione
        for hint, candidates in _UWP_PROC_HINTS.items():
            if hint in low:
                if not procs or any(c in procs for c in candidates):
                    return hint
                break
    return ""


def detect_pc_call(force: bool = False) -> str:
    """Ritorna il nome dell'app/finestra se sul PC è attiva una call o un'altra app sta usando il microfono, altrimenti ''."""
    if os.name != "nt":
        return ""
    now = time.time()
    if not force and now - _CALL_CACHE["at"] < 2.0:
        return _CALL_CACHE["val"]
    found = detect_mic_app_in_use()
    if not found:
        for title in _visible_window_titles():
            found = is_call_window_title(title)
            if found:
                break
    _CALL_CACHE["at"] = now
    _CALL_CACHE["val"] = found
    return found


# Interrompere Kestra mentre parla (Alessio, 25/11: "posso interrompere Kestra mentre sta parlando: se dico Kestra
# fammi questo, subito deve aprire il mio comando anche se mi sta rispondendo"). Serve il nome, così la sua voce
# dalle casse non la interrompe da sola. "Kestra basta / zitta / stop" la fa solo tacere.
STOP_TALK = re.compile(r"(?:ok |okay |dai )?(?:basta|zitta|stop|fermati|silenzio|smettila|aspetta|taci|ferma)(?: un attimo| cosi| capo| grazie)*")


COMMAND_LIKE = re.compile(r"^(?:apri|aprei|abre|apre|cartella|cerca|cercami|trova|trovami|avvia|lancia|chiudi|passa|vai|mostra|riduci|ingrandisci|calibra|ferma|cambia|torna|metti)\b")

# Comandi che il PC non fa da solo ma Kestra sì (debug PC 26/11 sera): "Apri Prime Video" detto 4 volte senza il nome
# finiva in "Comando non riconosciuto" e non succedeva niente, perché i video e i siti di film sono di Kestra (server).
# Ora vanno a Kestra anche senza dire "Kestra". "Apri per invidio" è Prime Video detto male.
STREAM_HEARD = ((r"\b(?:per invidio|per in video|prim video|praim video|primo video|prime vidio|prime vide|prain video|praime video)\b", "prime video"),
                (r"\b(?:net flix|netflics|netfix)\b", "netflix"), (r"\b(?:you tube|iutub|iutube|yutub)\b", "youtube"))
KESTRA_REQUEST = re.compile(r"\b(?:apri|aprimi|metti|mettimi|vai su|vai a|guarda|avvia|fammi vedere|cerca)\s+(?:l |la |il |lo |su )?"
                            r"(?:prime(?: video)?|amazon prime|netflix|youtube|disney(?: plus)?|crunchyroll|twitch|spotify|raiplay|video)\b")


def fix_streams(t: str) -> str:
    for bad, good in STREAM_HEARD:
        t = re.sub(bad, good, t)
    return t


def kestra_request(text: str):
    """La frase (o la sua ultima parte) è una richiesta chiara per Kestra senza il nome: il testo da mandarle, o None."""
    parts = [text] + [p for p in re.split(r"[.!?;:]+", str(text or "")) if p.strip()][::-1]
    for part in parts:
        t = fix_streams(normalize(part))
        if t and len(t.split()) <= 10 and KESTRA_REQUEST.search(t):
            return t[KESTRA_REQUEST.search(t).start():]
    return None


# "Sono in chiamata, non rispondere più" (debug del portatile, 25/11: l'ha dovuto dire due volte): Kestra tace
# e chiude l'ascolto senza nome finché non la richiami.
QUIET = re.compile(r"\b(?:sono (?:in|al) (?:chiamata|telefono)|non (?:rispondere|parlare) pi[uù]|stai zitta|resta zitta|fai silenzio|silenzio per favore)\b")


def is_quiet(text: str) -> bool:
    return bool(QUIET.search(normalize(text or "")))


def is_stop_talk(cmd: str) -> bool:
    return bool(STOP_TALK.fullmatch(normalize(cmd or "")))


def is_echo(heard: str, speaking: str) -> bool:
    """La frase sentita è la voce di Kestra stessa dalle casse (quasi tutte le parole sono nella sua risposta)."""
    h, s = normalize(heard).split(), set(normalize(speaking).split())
    if not h or not s:
        return False
    return sum(1 for w in h if w in s) / len(h) >= 0.75


# ------------------------------------------------------------------ sessione di lavoro

# Sessione di lavoro (Alessio, 24/11): un tasto (o "Kestra, sessione di lavoro") e Kestra resta sempre in ascolto,
# senza bisogno del nome, per un colloquio continuo. Si chiude col tasto, con "fine sessione" o dopo 20 minuti di silenzio.
SESSION_IDLE_S = 20 * 60
# Solo la frase intera e chiara (Alessio, 24/11/2026: "parte random la sessione di lavoro, non deve più succedere"):
# "sessione" da sola o "conversazione continua" non bastano più, serve "sessione di lavoro" o "modalità conversazione".
SESSION_ON = re.compile(r"(?:avvia |apri |inizia |attiva |facciamo |iniziamo |accendi )?(?:la |una )?(?:sessione di lavoro|modalit[aà] (?:conversazione|sessione|lavoro))( capo)?")
SESSION_OFF = re.compile(
    r"(?:ok |okay |va bene |perfetto )?(?:(?:chiudi|ferma|termina|fine|stop|basta(?: con)?|esci dalla) (?:la )?(?:sessione(?: di lavoro)?|modalit[aà] conversazione)|fine sessione|basta così per ora)( kestra| grazie| capo)*"
)


def is_session_on(text: str) -> bool:
    return bool(SESSION_ON.fullmatch(normalize(text)))


def is_session_off(text: str) -> bool:
    return bool(SESSION_OFF.fullmatch(normalize(text)))


MODS = {"ctrl": 0x2, "control": 0x2, "alt": 0x1, "shift": 0x4, "win": 0x8}
NAMED_KEYS = {"pause": 0x13, "pausa": 0x13, "scrolllock": 0x91, "insert": 0x2D, "ins": 0x2D, "space": 0x20, "spazio": 0x20,
              "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22}


def parse_hotkey(combo: str):
    """'ctrl+alt+k' → (modificatori, tasto virtuale) per RegisterHotKey di Windows; None se non valido."""
    parts = [p.strip().lower() for p in str(combo or "").split("+") if p.strip()]
    if not parts:
        return None
    mods, key = 0, parts[-1]
    for p in parts[:-1]:
        if p not in MODS:
            return None
        mods |= MODS[p]
    if len(key) == 1 and key.isalnum():
        vk = ord(key.upper())
    elif re.fullmatch(r"f([1-9]|1[0-9]|2[0-4])", key):
        vk = 0x70 + int(key[1:]) - 1
    elif key in NAMED_KEYS:
        vk = NAMED_KEYS[key]
    else:
        return None
    return mods | 0x4000, vk  # 0x4000 = MOD_NOREPEAT: tenerlo premuto non lo ripete


class Hotkey:
    """Tasto globale di Windows (funziona con qualunque finestra davanti), senza librerie in più."""

    def __init__(self, combo, on_press, log=print, what="Sessione di lavoro"):
        self.combo, self.on_press, self.log, self.what = combo, on_press, log, what
        self.thread = None
        self.thread_id = 0

    def start(self):
        parsed = parse_hotkey(self.combo)
        if not parsed:
            self.log(f"Tasto non valido per {self.what}: {self.combo!r} (esempi: ctrl+alt+k, f9, pause).")
            return False
        self.thread = threading.Thread(target=self._run, args=parsed, daemon=True)
        self.thread.start()
        return True

    def _run(self, mods, vk):
        try:
            import ctypes
            from ctypes import wintypes
            user32, kernel32 = ctypes.windll.user32, ctypes.windll.kernel32
        except Exception:
            return  # non è Windows
        self.thread_id = kernel32.GetCurrentThreadId()
        if not user32.RegisterHotKey(None, 1, mods, vk):
            self.log(f"Il tasto {self.combo} ({self.what}) è già usato da un altro programma: scegline un altro in config.json.")
            return
        self.log(f"{self.what}: premi {self.combo} per accendere o spegnere.")
        msg = wintypes.MSG()
        try:
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                if msg.message == 0x0312:  # WM_HOTKEY
                    try:
                        self.on_press()
                    except Exception as e:
                        self.log(f"Tasto sessione: {e}")
        finally:
            user32.UnregisterHotKey(None, 1)

    def stop(self):
        if self.thread_id:
            try:
                import ctypes
                ctypes.windll.user32.PostThreadMessageW(self.thread_id, 0x0012, 0, 0)  # WM_QUIT
            except Exception:
                pass


# ------------------------------------------------------------------ rilevatore di voce

# ── Modalità sonno (Alessio, 25/11/2026 sera) ──
# "Quando non devo interagire con lei: vai a dormire, e non risponde proprio finché non batto le mani almeno una
# volta e dico Kestra al lavoro / svegliati / è il momento di svegliarsi. Non basta Kestra: deve essere una frase."
# Dormendo non si trascrive niente (zero chiamate al server): si ascolta solo il battito di mani. Dopo il battito,
# per CLAP_WINDOW_S secondi si ascolta UNA frase: se è una frase di risveglio col nome si sveglia, se no torna a dormire.
SLEEP_RE = re.compile(r"^(?:(?:ora|adesso|ok|dai|puoi) )?(?:vai a dormire|vai a nanna|vai in pausa|mettiti a dormire|"
                      r"metti(?:ti)? in (?:modalit[aà] )?(?:sonno|pausa|riposo)|modalit[aà] (?:sonno|riposo)|dormi|buonanotte|"
                      r"buona notte|riposati|addormentati|vai a riposare|stacca)(?: un po| per ora| adesso| capo| grazie)*$")
WAKEUP_RE = re.compile(r"\b(?:svegliati|svegliate|sveglia ti|sveglia|si sveglia|risvegliati|al lavoro|a lavoro|si torna al lavoro|torniamo al lavoro|"
                       r"(?:[eè]|ed [eè]) (?:il momento|ora|l ora) di (?:svegliarsi|svegliarti|lavorare|tornare al lavoro)|"
                       r"torna (?:attiva|operativa|al lavoro|sveglia)|riprendi(?:amo)?|rimettiti al lavoro|buongiorno|"
                       r"si riparte|operativa|in piedi|attivati)\b")
WAKEUP_ALONE_RE = re.compile(r"^(?:ehi |dai |ok |su )?(?:svegliati|svegliate|sveglia ti|risvegliati|sveglia sveglia|"
                             r"(?:[eè] )?(?:il momento|ora) di svegliarsi|torna al lavoro|si torna al lavoro|torniamo al lavoro)\b")
CLAP_WINDOW_S = 8.0
SLEEP_CMD_MAX_S = 6.0  # dormendo si trascrivono solo frasi corte (i comandi): il resto è conversazione


def sleep_option(key: str, default: bool = True) -> bool:
    """Opzioni di Kestra OS per il sonno (config.json, poi config.local.json che vince): os_sonno_comandi, os_sonno_mani."""
    import json
    val = default
    base = Path(__file__).resolve().parent
    for name in ("config.json", "config.local.json"):
        try:
            d = json.loads((base / name).read_text(encoding="utf-8"))
            if isinstance(d, dict) and key in d:
                val = bool(d[key])
        except Exception:
            pass
    return val


def is_sleep(cmd: str) -> bool:
    return bool(SLEEP_RE.match(normalize(cmd or "")))


def is_wakeup(text: str) -> bool:
    """Frase di risveglio: il nome di Kestra E una frase da sveglia. "Kestra" da solo non basta."""
    cmd = wake_command(text or "")
    if cmd is not None:
        return bool(WAKEUP_RE.search(normalize(cmd)))
    # il nome capito male ("Questra, svegliati"): una parola che somiglia a Kestra + una frase di risveglio chiara
    t = normalize(text or "").split()
    return len(t) >= 2 and _like_kestra(t[0]) and bool(WAKEUP_ALONE_RE.match(" ".join(t[1:])))


def _like_kestra(w: str) -> bool:
    import difflib
    return len(w) >= 4 and difflib.SequenceMatcher(None, w, "kestra").ratio() >= 0.6


class ClapDetector:
    """Battito di mani: un colpo improvviso (il frame salta ad almeno 2,5 volte il precedente e ben sopra il rumore
    della stanza) che si spegne entro 150 ms. La voce dura di più. Il battito apre solo la finestra di ascolto:
    serve comunque la frase di risveglio, quindi meglio sentirne uno in più che perderne uno.
    Prima versione (#111) troppo severa sul portatile: chiedeva un picco enorme e lo spegnimento già nel frame dopo,
    ma un battito vero cade spesso a cavallo di due frame e la stanza fa un po' d'eco (Alessio: "non esce dalla sleep mode")."""

    def __init__(self, ratio=5.0, min_rms=500.0, min_peak=1800.0):
        self.noise = 150.0
        self.ratio, self.min_rms, self.min_peak = ratio, min_rms, min_peak
        self.prev = 0.0
        self.cand = None   # energie dei frame dal colpo in poi
        self.last = 0.0
        self.seen = None   # (rms, picco) dell'ultimo colpo: va nel debug per regolare le soglie
        self.rejected = None  # energie di un colpo scartato (troppo lungo): idem

    def push(self, frame, t=None) -> bool:
        import numpy as np
        t = time.time() if t is None else t
        x = frame.astype(np.float32)
        rms = float(np.sqrt(np.mean(x ** 2))) if len(x) else 0.0
        peak = float(np.max(np.abs(x))) if len(x) else 0.0
        if self.cand is not None:
            self.cand.append(rms)
            top = max(self.cand[:2])  # il colpo può cadere a cavallo di due frame
            self.prev = rms
            if len(self.cand) >= 2 and rms < top * 0.4:
                self.cand = None
                if t - self.last > 0.25:
                    self.last = t
                    return True
                return False
            if len(self.cand) > 5:  # dopo 150 ms ancora forte: è voce, musica, un rumore lungo
                self.rejected = [int(v) for v in self.cand]
                self.cand = None
            return False
        if rms > max(self.min_rms, self.noise * self.ratio) and peak > self.min_peak and rms > self.prev * 2.5:
            self.cand = [rms]
            self.seen = (int(rms), int(peak))
            self.prev = rms
            return False
        self.noise = self.noise * 0.98 + min(rms, self.noise * 2) * 0.02
        self.prev = rms
        return False


# Quanto deve superare il rumore della stanza la voce per contare (config "soglia_voce", 2.0-5.0).
THR_MULT = 3.0
THR_MIN = 180.0


def voice_like(frame) -> bool:
    """Il frame sembra voce e non un tasto della tastiera, un clic, un colpo (Alessio 25/11: "mette come risposta
    anche il digitare sulla tastiera"). La voce ha l'energia tra 100 e 3800 Hz, con armoniche (spettro non piatto)
    e distribuita nei 30 ms; un tasto è un colpo di pochi millisecondi a banda larga, spostato sugli acuti."""
    import numpy as np
    x = frame.astype(np.float32)
    if not len(x):
        return False
    # colpo: quasi tutta l'energia in un pezzetto di 5 ms
    sub = x[: len(x) // 80 * 80].reshape(-1, 80)
    e = (sub ** 2).mean(axis=1)
    if e.mean() <= 0 or e.max() / e.mean() > 4.0:
        return False
    p = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2
    f = np.fft.rfftfreq(len(x), 1.0 / SR)
    band = (f >= 100) & (f <= 3800)
    tot = p.sum()
    if tot <= 0 or p[band].sum() / tot < 0.6:
        return False
    pb = p[band] + 1e-9
    flat = float(np.exp(np.mean(np.log(pb))) / np.mean(pb))
    return flat < 0.35


class Segmenter:
    """Taglia il flusso del microfono in frasi: soglia di energia che segue il rumore di fondo della stanza.
    Contano solo i frame che sembrano voce (voice_like): la tastiera e i colpi non aprono né allungano una frase."""

    def __init__(self, start_frames=4, end_frames=25, max_s=15.0, preroll=10):
        self.noise = 120.0
        self.start_frames, self.end_frames = start_frames, end_frames
        self.max_frames = int(max_s * SR / FRAME)
        self.preroll = preroll
        self.reset()

    def reset(self):
        self.recent = []      # ultimi frame prima della voce
        self.loud = []        # 1/0 degli ultimi frame
        self.buf = None
        self.quiet = 0
        self.voiced = 0

    def push(self, frame):
        """frame: array int16 di FRAME campioni. Ritorna l'audio di una frase finita (float32) o None."""
        import numpy as np
        rms = float(np.sqrt(np.mean(frame.astype(np.float32) ** 2))) if len(frame) else 0.0
        thr = max(THR_MIN, self.noise * THR_MULT)
        loud = rms > thr
        if self.buf is None:
            self.noise = self.noise * 0.97 + min(rms, self.noise * 3) * 0.03 if not loud else self.noise
            self.recent = (self.recent + [frame])[-self.preroll:]
            self.loud = (self.loud + [1 if loud and voice_like(frame) else 0])[-6:]
            if sum(self.loud) >= self.start_frames:
                self.buf = list(self.recent)
                self.quiet = 0
                self.voiced = sum(self.loud)
            return None
        self.buf.append(frame)
        if rms > thr * 0.8 and voice_like(frame):
            self.quiet = 0
            self.voiced += 1
        else:
            self.quiet += 1
        if self.quiet >= self.end_frames or len(self.buf) >= self.max_frames:
            audio = np.concatenate(self.buf).astype(np.float32) / 32768.0
            voiced = self.voiced
            self.reset()
            if voiced < 10:  # meno di 0,3 s di voce: un colpo, una porta
                return None
            return audio
        return None


# ------------------------------------------------------------------ ascolto

def missing_dependencies() -> str:
    missing = []
    for mod in ("numpy", "sounddevice", "faster_whisper"):
        try:
            __import__(mod)
        except Exception:
            missing.append(mod.replace("_", "-"))
    return " ".join(missing)


# Frasi che Whisper inventa sul silenzio o sul rumore (debug del portatile 25/11: 13 "Grazie." in 6 minuti).
GHOSTS = {"grazie", "grazie a tutti", "grazie per la visione", "grazie per l attenzione", "grazie per aver guardato",
          "sottotitoli", "sottotitoli creati dalla comunita amara org", "iscriviti al canale", "alla prossima",
          "musica", "music", "applausi", "ehm", "mmh", "uh"}
# Sotto questa sicurezza (media di avg_logprob) la frase è capita male: niente azioni senza il nome.
LOW_CONF = -1.0


def is_ghost(text: str) -> bool:
    n = normalize(text)
    if not n or n in GHOSTS or n.startswith("sottotitoli a cura") or n == "kestra ehi kestra":
        return True
    # "Sottotitoli e revisione a cura di QTSS" (debug del portatile 26/11, 3 volte sul rumore): firme dei sottotitoli
    # dei video con cui Whisper è stato addestrato, mai dette da Alessio.
    if re.match(r"^(?:sottotitoli|sottotitolato|revisione|traduzione|sottotitoli e revisione)\b.*\ba cura di\b", n) or "qtss" in n.split() or "amara org" in n:
        return True
    # Pezzo del suggerimento ripetuto da Whisper sul rumore ("parliamo in italiano chrome whatsapp")
    return len(n.split()) >= 3 and f" {n} " in f" {normalize(PROMPT)} "


def low_confidence(info) -> bool:
    """info = transcriber.last: {"engine", "conf", "nospeech"}. True se Whisper era poco sicuro."""
    if not isinstance(info, dict):
        return False
    c, ns = info.get("conf"), info.get("nospeech")
    return (c is not None and c < LOW_CONF) or (ns is not None and ns > 0.6 and (c is None or c < -0.6))


class WhisperTranscriber:
    def __init__(self, size="small"):
        from faster_whisper import WhisperModel
        self.model = WhisperModel(size, device="cpu", compute_type="int8")
        self.last = {}

    def __call__(self, audio) -> str:
        # Frasi corte (i comandi): beam più largo, costa poco e sbaglia meno ("Abre croma" col beam 1).
        short = len(audio) < 16000 * 4
        segs, _ = self.model.transcribe(
            audio, language="it", initial_prompt=PROMPT, beam_size=5 if short else 1, vad_filter=False,
            condition_on_previous_text=False, without_timestamps=True,
        )
        out, lps, ns = [], [], []
        for s in segs:
            # Rumore scambiato per voce: Whisper a volte "inventa" il testo del suggerimento.
            if s.no_speech_prob > 0.6 or s.avg_logprob < -1.1:
                continue
            out.append(s.text)
            lps.append(s.avg_logprob)
            ns.append(s.no_speech_prob)
        text = " ".join(out).strip()
        self.last = {"engine": "locale", "conf": round(sum(lps) / len(lps), 2) if lps else None,
                     "nospeech": round(max(ns), 2) if ns else None}
        return "" if is_ghost(text) else text


VIRTUAL_IN = re.compile(r"mappatore suoni|sound mapper|driver di acquisizione suoni primario|primary sound|cable|vb-audio|voicemeeter|virtual|stereo mix|missaggio stereo|what u hear|loopback|wave link|nvidia broadcast", re.I)
REAL_MIC = re.compile(r"micro|mic\b|mic |headset|cuffi|auricolar|array|webcam|camera|usb audio|realtek", re.I)


def pick_input_device(devices, default_idx, default_hostapi=None):
    """Microfono vero da usare. Il 25/11 Windows dava come microfono predefinito "CABLE Output (VB-Audio)",
    un cavo virtuale che porta l'audio del PC e non la voce: Kestra sentiva suoni ma nessuna parola.
    devices = sd.query_devices() (lista di dict). Ritorna l'indice, o None per lasciare quello di Windows."""
    devs = list(devices or [])
    try:
        cur = devs[default_idx] if default_idx is not None and default_idx >= 0 else None
    except (IndexError, TypeError):
        cur = None
    if cur and not VIRTUAL_IN.search(str(cur.get("name", ""))):
        return None  # il predefinito è già un microfono vero
    host = default_hostapi if default_hostapi is not None else (cur.get("hostapi") if cur else None)
    cands = [(i, d) for i, d in enumerate(devs)
             if d.get("max_input_channels", 0) > 0 and not VIRTUAL_IN.search(str(d.get("name", "")))]
    if not cands:
        return None
    cands.sort(key=lambda c: (0 if REAL_MIC.search(str(c[1].get("name", ""))) else 1,
                              0 if host is None or c[1].get("hostapi") == host else 1, c[0]))
    return cands[0][0]


def pc_has_mic() -> bool:
    """Il PC ha almeno un microfono vero (non un cavo virtuale)? Se no, l'ascolto può usare quello dell'occhio XIAO."""
    import sounddevice as sd
    return any(d.get("max_input_channels", 0) > 0 and not VIRTUAL_IN.search(str(d.get("name", "")))
               for d in sd.query_devices())


def audio_to_wav_bytes(audio, sr: int = SR) -> bytes:
    """Converte un array numpy (float32 [-1,1] o int16) in un file WAV PCM 16-bit mono."""
    import numpy as np
    arr = np.asarray(audio)
    if arr.dtype != np.int16:
        arr = np.clip(arr, -1.0, 1.0)
        arr = (arr * 32767.0).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(arr.tobytes())
    return buf.getvalue()


class CloudTranscriber:
    """Trascrive via server (/api/transcribe → Groq whisper-large-v3-turbo, gratis e 10x più preciso in italiano).
    Se il server è irraggiungibile o in errore, ripiega automaticamente su faster-whisper locale."""

    def __init__(self, call_fn, fallback_size="small", log=None):
        self.call_fn = call_fn
        self.fallback_size = fallback_size
        self.log = log or (lambda m: None)
        self._local = None
        self._logged_cloud = False
        self.last = {}

    def _get_local(self):
        if self._local is None:
            self.log(f"Ascolto: ripiego sul modello vocale locale '{self.fallback_size}'...")
            self._local = WhisperTranscriber(self.fallback_size)
        return self._local

    def __call__(self, audio) -> str:
        try:
            wav_b64 = base64.b64encode(audio_to_wav_bytes(audio)).decode("ascii")
            res = self.call_fn(wav_b64, PROMPT)
            if isinstance(res, dict) and "text" in res and not res.get("error"):
                if not self._logged_cloud:
                    self._logged_cloud = True
                    self.log(f"Ascolto HD attivo ({res.get('model') or 'groq:whisper-large-v3-turbo'}).")
                text = str(res.get("text") or "").strip()
                conf = res.get("confidence") if isinstance(res.get("confidence"), dict) else {}
                self.last = {"engine": res.get("model") or "cloud", "conf": conf.get("avgLogprob"), "nospeech": conf.get("noSpeech")}
                return "" if is_ghost(text) else text
            if not self._logged_cloud:
                self.log(f"Ascolto cloud non disponibile ({(res or {}).get('error') if isinstance(res, dict) else 'nessuna risposta'}), uso il modello locale.")
        except Exception as e:
            self.log(f"Ascolto cloud non disponibile ({e}), uso il modello locale.")
        local = self._get_local()
        text = local(audio)
        self.last = dict(getattr(local, "last", {}) or {}, engine="locale")
        return text


def _debug_note(text, info=None):
    """Col debug acceso ogni frase sentita (anche senza "Kestra") va nella trascrizione, con chi l'ha trascritta
    (cloud o modello locale) e quanto era sicuro: così si vede se è il microfono o la trascrizione."""
    import sys
    dbg = sys.modules.get("kestra_debug")
    if dbg:
        how = ""
        if isinstance(info, dict) and info:
            how = f" [{info.get('engine') or '?'}, sicurezza {info.get('conf')}, silenzio {info.get('nospeech')}]"
        dbg.note((f"Microfono ha sentito: {text!r}" if text else "Microfono: suono senza parole capite") + how)


class Listener:
    """Thread che ascolta il microfono e parla con Kestra. send(text, followup) → risposta del server."""

    def __init__(self, send, speak, log, model_size="small", device=None, transcriber=None, stream_factory=None, state=None,
                 claim=None, release=None, local=None, stop_speak=None, in_call=None, fix=None, on_sleep=None):
        self.send, self.speak, self.log = send, speak, log
        # on_sleep(dorme) quando Kestra si addormenta o si sveglia qui (voce, battimani, Ctrl+Alt+K): il demone lo dice
        # al server, così dorme anche sul telefono (modalità sonno condivisa, 27/11/2026).
        self.on_sleep = on_sleep
        # fix(testo) → testo corretto col vocabolario imparato ("abre croma" → "apri chrome", kestra_vocabolario.py)
        self.fix = fix
        # in_call() → nome dell'app/call se sul PC c'è una chiamata attiva (Meet, Teams, Discord, Zoom, ...), altrimenti "".
        self.in_call = in_call
        self._last_call = ""
        # stop_speak() zittisce subito la voce: con questo si può interrompere Kestra mentre parla ("Kestra, …").
        self.stop_speak = stop_speak
        self.barge_frames = queue.Queue(maxsize=2000)
        # Diagnosi del microfono (Alessio 25/11: "non funziona" e nel registro non c'era nessuna frase sentita):
        # livello massimo e frasi tagliate, scritti ogni tanto nel registro.
        self._lvl = {"max": 0.0, "since": time.time(), "phrases": 0, "texts": 0, "reported": 0.0, "first": True}
        self._barged = None
        self._barge_stop = threading.Event()
        # local(text) → {"reply": ...} se il PC fa la cosa da solo ("apri Steam", "passa a WhatsApp"): subito,
        # senza chiedere il microfono al server e senza modello. None = va a Kestra come sempre.
        self.local = local
        # claim() → True se questo PC può rispondere (il server sceglie un solo dispositivo tra PC e telefono);
        # release() a fine conversazione. Se il server non risponde si risponde comunque (meglio due voci che nessuna).
        self.claim = claim
        self.release = release
        self.holding = False
        # state(s): WAITING / LISTENING / THINKING / SPEAKING, per l'animazione del logo dell'HUD
        self.state = state or (lambda s: None)
        self.model_size, self.device = model_size, device
        self.transcriber = transcriber
        self.stream_factory = stream_factory
        self.frames = queue.Queue(maxsize=2000)
        self.stop_event = threading.Event()
        self.thread = None
        self.follow_until = 0.0
        self.awaiting = False
        self.speaking = False
        self._wake_idx = 0
        self.session = False
        self.session_last = 0.0
        self.asleep = False        # modalità sonno: niente risposte finché non batti le mani e dici "Kestra, svegliati"
        try:  # all'avvio Kestra è sveglia: via il segnale rimasto da prima
            (Path(__file__).resolve().parent / "kestra_dorme.flag").unlink()
        except OSError:
            pass
        self.clap_until = 0.0
        self._clap = ClapDetector()
        self._toggle = threading.Event()

    def start(self):
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def stop(self):
        self.stop_event.set()

    def request_session_toggle(self):
        """Dal tasto (altro thread): la sessione si accende o spegne nel thread dell'ascolto."""
        self._toggle.set()

    def set_session(self, on: bool, why: str = ""):
        if on == self.session:
            return
        self.session = on
        self.session_last = time.time()
        self.awaiting = False
        self.follow_until = 0.0
        msg = ("Sessione di lavoro attiva, Capo: ti ascolto senza bisogno del nome. Per chiudere ripremi il tasto o di' fine sessione."
               if on else (why or "Sessione di lavoro chiusa, Capo."))
        self.log(f"Kestra: {msg}")
        self._say(msg)
        self.state("LISTENING" if on else "WAITING")

    def _say(self, msg):
        self._drain_barge()
        self._barged = None
        self._barge_stop.clear()
        mon = None
        if self.stop_speak:
            mon = threading.Thread(target=self._barge_loop, args=(msg,), daemon=True)
        self.speaking = True
        self.state("SPEAKING")
        if mon:
            mon.start()
        try:
            self.speak(msg)
        except Exception:
            self._beep()
        finally:
            self._barge_stop.set()
            if mon:
                mon.join(1.0)
            self._drain()
            self.speaking = False
        barged, self._barged = self._barged, None
        if barged:
            self._after_barge(barged)

    def _drain_barge(self):
        while True:
            try:
                self.barge_frames.get_nowait()
            except queue.Empty:
                return

    def _barge_loop(self, speaking_text):
        """Mentre Kestra parla ascolta lo stesso: se sente "Kestra …" (non la sua voce) la zittisce subito."""
        seg = Segmenter(max_s=6.0)
        while not self._barge_stop.is_set():
            try:
                frame = self.barge_frames.get(timeout=0.1)
            except queue.Empty:
                continue
            audio = seg.push(frame)
            if audio is None:
                continue
            try:
                text = self.transcriber(audio)
            except Exception:
                continue
            if not text or self._barge_stop.is_set():
                continue
            text = self._fixed(text)
            cmd = wake_command(text, strict_only=bool(self._last_call))
            in_session_stop = self.session and is_stop_talk(normalize(text))
            if (cmd is None and not in_session_stop) or is_echo(text, speaking_text):
                continue
            self._barged = text
            self.log(f"Interrotta: {text}")
            try:
                self.stop_speak()
            except Exception:
                pass
            return

    def _after_barge(self, text):
        """Dopo l'interruzione: "Kestra basta" → silenzio e ascolto; "Kestra, fammi questo" → si fa subito."""
        cmd = wake_command(text)
        cmd = normalize(text) if cmd is None else cmd
        if not cmd or is_stop_talk(cmd):
            # solo il nome o "basta": tace e ascolta la frase dopo, senza il solito "Dimmi, Capo"
            if not self.session:
                self.awaiting = True
                self.follow_until = time.time() + FOLLOW_S
            self.state("LISTENING")
            return
        if self.session:
            self._handle_session(None, text=cmd)
        else:
            self.handle(None, text=text)

    def _check_call(self) -> str:
        """Verifica se sul PC è attiva una call: all'inizio della call chiude subito eventuali finestre di ascolto aperto."""
        if not self.in_call:
            return ""
        try:
            cur = str(self.in_call() or "").strip()
        except Exception:
            cur = ""
        if cur != self._last_call:
            if cur:
                self.log(f"Chiamata attiva sul PC ({cur}): resto silenziosa e rispondo solo se dici chiaramente 'Kestra'.")
                if not self.session and self.follow_until and not self.speaking:
                    self.follow_until = 0.0
                    self.awaiting = False
                    self._idle()
            else:
                self.log("Chiamata terminata sul PC: torno all'ascolto normale.")
            self._last_call = cur
        return cur

    def _do_local(self, cmd, claim=True, session=False, woke=True, in_call=False, asleep=False) -> bool:
        """Comando del desktop fatto subito sul PC. Il microfono si prende sul server in sottofondo,
        così il telefono non risponde alla stessa frase, ma l'app si apre senza aspettare."""
        if not self.local:
            return False
        if not cmd or self.speaking:
            return False
        try:
            out = self.local(cmd, woke)
        except Exception as e:
            self.log(f"Comando locale non riuscito: {e}")
            out = None
        if not out:
            return False
        if claim and self.claim:
            threading.Thread(target=self._claim, daemon=True).start()
        if asleep:
            # Kestra dorme: fa il comando del PC ma resta zitta e addormentata
            self.log(f"Comando mentre dorme: {cmd} ({out.get('reply', '')})")
            self.state("SLEEP")
            return True
        self.log(f"Tu (voce): {cmd}" if woke else f"Comando diretto: {cmd}")
        reply = out.get("reply", "")
        if reply:
            self.log(f"Kestra: {reply}")
            self._say(reply)
        if not woke:
            self.state("LISTENING" if self.session or time.time() < self.follow_until else "WAITING")
            return True
        if in_call and not session:
            # In call esegue il comando richiesto con "Kestra" ma torna subito silenziosa.
            self.awaiting = False
            self.follow_until = 0.0
            self._idle()
            return True
        if not session:
            self.awaiting = False
            self.follow_until = time.time() + FOLLOW_S
        self.state("LISTENING")
        return True

    def _claim(self) -> bool:
        if not self.claim:
            return True
        try:
            ok = self.claim()
        except Exception:
            ok = True
        ok = ok is not False
        self.holding = ok
        return ok

    def _release(self):
        if not self.holding:
            return
        self.holding = False
        if self.release:
            try:
                self.release()
            except Exception:
                pass

    def _idle(self):
        """Fine conversazione: logo in attesa e microfono restituito agli altri dispositivi."""
        self.state("WAITING")
        self._release()

    def _check_follow_timeout(self, now=None) -> bool:
        """Chiude da sola l'ascolto quando scade il minuto minimo senza nuove richieste."""
        now = time.time() if now is None else now
        if self.follow_until and now > self.follow_until and not self.speaking:
            self.follow_until = 0.0
            self.awaiting = False
            self._idle()
            return True
        return False

    @property
    def alive(self):
        return bool(self.thread and self.thread.is_alive())

    def _report_mic(self, now=None):
        """Ogni tanto scrive nel registro se il microfono sente qualcosa: senza, "non funziona" non si capisce."""
        now = time.time() if now is None else now
        lv = self._lvl
        wait = 45 if lv["first"] else 600
        if now - lv["since"] < wait:
            return
        mx = lv["max"]
        msg = (f"Microfono: livello massimo {int(mx)} negli ultimi {int(now - lv['since'])} s, "
               f"{lv['phrases']} frasi sentite, {lv['texts']} con parole capite.")
        if mx < 300:
            msg += " Quasi silenzio: forse Windows usa il microfono sbagliato (Impostazioni › Audio › Input) o è muto."
        elif lv["phrases"] and not lv["texts"]:
            msg += " Sente la voce ma non capisce le parole: microfono lontano o troppo basso."
        self.log(msg)
        lv.update({"max": 0.0, "since": now, "phrases": 0, "texts": 0, "first": False})

    def _open_stream(self):
        if self.stream_factory:
            return self.stream_factory(self._on_audio)
        import sounddevice as sd
        try:
            # Elenco dei microfoni nel registro: per sceglierne uno basta listen_device in config.json (numero o nome).
            names = [f"{i}: {d.get('name', '?')}" for i, d in enumerate(sd.query_devices()) if d.get("max_input_channels", 0) > 0]
            self.log("Microfoni del PC: " + " | ".join(names)[:900])
            default_in = sd.default.device[0]
            if self.device is None and pick_input_device(sd.query_devices(), default_in) is not None:
                self.log(f"Attenzione: il microfono di Windows è \"{sd.query_devices(default_in).get('name', '?')}\", "
                         "un cavo virtuale: se la tua voce non passa di lì, scegli il microfono vero (listen_device).")
        except Exception:
            pass
        try:
            dev = sd.query_devices(self.device if self.device is not None else sd.default.device[0])
            self.log(f"Microfono in uso: {dev.get('name', '?')}")
        except Exception:
            pass
        return sd.InputStream(samplerate=SR, channels=1, dtype="int16", blocksize=FRAME, device=self.device,
                              callback=lambda data, n, t, status: self._on_audio(data[:, 0].copy()))

    def _on_audio(self, frame):
        try:
            import numpy as np
            rms = float(np.sqrt(np.mean(frame.astype(np.float32) ** 2))) if len(frame) else 0.0
            if rms > self._lvl["max"]:
                self._lvl["max"] = rms
        except Exception:
            pass
        if self.speaking:
            # La sua voce non va nell'ascolto normale; con l'interruzione attiva la si ascolta a parte, solo per "Kestra …".
            if self.stop_speak:
                try:
                    self.barge_frames.put_nowait(frame)
                except queue.Full:
                    pass
            return
        try:
            self.frames.put_nowait(frame)
        except queue.Full:
            pass

    def run(self):
        if self.transcriber is None:
            self.log(f"Ascolto: carico il modello vocale '{self.model_size}' (la prima volta lo scarica, qualche minuto)...")
            try:
                self.transcriber = WhisperTranscriber(self.model_size)
            except Exception as e:
                self.log(f"Ascolto non avviato: {e}")
                return
        seg = Segmenter()
        while not self.stop_event.is_set():
            try:
                stream = self._open_stream()
            except Exception as e:
                self.log(f"Microfono non disponibile ({e}). Riprovo tra 30 secondi.")
                self.stop_event.wait(30)
                continue
            self.log('Ascolto attivo: chiama "Kestra" dal PC.')
            try:
                with stream:
                    while not self.stop_event.is_set():
                        if self._toggle.is_set():
                            self._toggle.clear()
                            self._on_toggle()
                            seg.reset()
                        if self.session and time.time() - self.session_last > SESSION_IDLE_S and not self.speaking:
                            self.set_session(False, "Chiudo la sessione di lavoro, Capo: non ti sento da un po'.")
                        if not self.speaking:
                            self._check_call()
                        if not self.session and seg.buf is None:
                            self._check_follow_timeout()
                        self._report_mic()
                        try:
                            frame = self.frames.get(timeout=0.5)
                        except queue.Empty:
                            continue
                        if self.asleep and self._clap.push(frame):
                            self.clap_until = time.time() + CLAP_WINDOW_S
                            self.log("Battito di mani: ti ascolto per la frase di risveglio.")
                            _debug_note(f"Battito di mani sentito {self._clap.seen}: aspetto la frase di risveglio.")
                            self.state("LISTENING")
                        if self.asleep and self._clap.rejected:
                            _debug_note(f"Colpo forte ma non battito (energie {self._clap.rejected}).")
                            self._clap.rejected = None
                        audio = seg.push(frame)
                        if audio is not None:
                            self._lvl["phrases"] += 1
                            # quando è iniziata la frase: vale la finestra di ascolto di quel momento, anche se
                            # la trascrizione finisce dopo (Whisper sul processore può metterci qualche secondo)
                            self.handle(audio, started=time.time() - len(audio) / SR)
                            seg.reset()
                        elif not self.session and seg.buf is None:
                            self._check_follow_timeout()
            except Exception as e:
                self.log(f"Ascolto interrotto ({e}). Riparto tra 5 secondi.")
                self.stop_event.wait(5)

    def _drain(self):
        while True:
            try:
                self.frames.get_nowait()
            except queue.Empty:
                return

    def _on_toggle(self):
        """Ctrl+Alt+K. Mentre dorme la sveglia a mano (se il battito non lo sente), se no sessione di lavoro."""
        if self.asleep:
            self.set_sleep(False, "Eccomi, Capo. Si torna al lavoro.")
        else:
            self.set_session(not self.session)

    def set_sleep(self, on: bool, why: str = "", notify: bool = True):
        """Dorme / si sveglia. Dormendo i gesti di Kestra OS si fermano (file kestra_dorme.flag).
        notify=False quando il cambio arriva da fuori (pulsante sul telefono, Barra Start): non si rimanda al server."""
        changed = self.asleep != bool(on)
        self.asleep = bool(on)
        if notify and changed and self.on_sleep:
            try:
                self.on_sleep(self.asleep)
            except Exception as e:
                self.log(f"Sonno: non riesco ad avvisare gli altri dispositivi ({e}).")
        self.clap_until = 0.0
        flag = Path(__file__).resolve().parent / "kestra_dorme.flag"
        try:
            flag.write_text("1") if on else (flag.unlink() if flag.exists() else None)
        except OSError:
            pass
        if on:
            self.session = False
            self.follow_until = 0.0
            self.awaiting = False
        self.log("Kestra dorme: battimani + \"Kestra, svegliati\" per svegliarla." if on else "Kestra è sveglia.")
        _debug_note("Modalità sonno accesa." if on else "Modalità sonno spenta: sveglia.")
        if why:
            self._say(why)
        self.state("SLEEP" if on else "WAITING")

    def _handle_asleep(self, audio, started, text=None):
        """Dormendo: dopo un battito di mani conta la frase di risveglio. Se in Kestra OS è acceso "comandi a voce
        mentre dorme" (os_sonno_comandi, Alessio 26/11: "quando Kestra dorme l'apertura file a voce deve funzionare
        se attivato"), le frasi corte si trascrivono e i comandi chiari del PC (apri app/file, cartelle, finestre)
        si fanno lo stesso, in silenzio. Nient'altro: niente domande, niente server, Kestra resta addormentata."""
        clapped = started <= self.clap_until or time.time() <= self.clap_until
        commands = sleep_option("os_sonno_comandi") and self.local is not None
        short = audio is None or len(audio) <= 16000 * SLEEP_CMD_MAX_S
        if not clapped and not (commands and short):
            return  # niente battito: non si ascolta niente (nemmeno si trascrive)
        info = None
        if text is None:
            try:
                text = self.transcriber(audio)
            except Exception as e:
                self.log(f"Trascrizione non riuscita: {e}")
                text = ""
            info = getattr(self.transcriber, "last", None)
        _debug_note(text, info)
        text = self._fixed(text)
        if not clapped:
            if text and not low_confidence(info) and any(COMMAND_LIKE.match(normalize(p)) for p in re.split(r"[.!?;:]+", text)):
                self._do_local(text, claim=False, woke=False, asleep=True)
            return
        if text and is_wakeup(text):
            self.set_sleep(False, "Eccomi, Capo. Si torna al lavoro.")
            self.follow_until = time.time() + FOLLOW_S
            self.state("LISTENING")
            return
        self.log(f"Dormo ancora (serve \"Kestra, svegliati\" dopo il battito): {normalize(text)[:60]}")
        self.state("SLEEP")

    def handle(self, audio, started=None, text=None):
        started = time.time() if started is None else started
        if self.asleep:
            return self._handle_asleep(audio, started, text=text)
        if self.session:
            return self._handle_session(audio, text=text)
        call_app = self._check_call()
        in_follow = started < self.follow_until
        if in_follow:
            self.state("THINKING")  # ha sentito la domanda: la sta capendo
        if text is None:
            try:
                text = self.transcriber(audio)
            except Exception as e:
                self.log(f"Trascrizione non riuscita: {e}")
                text = ""
            info = getattr(self.transcriber, "last", None)
        else:
            info = None
        _debug_note(text, info)
        text = self._fixed(text)
        if text:
            self._lvl["texts"] += 1
        if not text:
            if in_follow:
                self.log("Ascolto: non ho capito la frase, ripeti pure.")
                self.state("LISTENING")
            return
        cmd = wake_command(text, strict_only=bool(call_app))
        if cmd is None and not in_follow:
            # In chiamata sul PC niente comandi locali senza il nome: evita di aprire/chiudere finestre parlando in call.
            if call_app:
                return
            # Frase capita male (microfono debole, rumore): meglio non fare niente che aprire cose a caso.
            if low_confidence(info):
                self.log(f"Capito male, non faccio niente (senza nome): {normalize(text)[:80]}")
                return
            # Senza "Kestra": i comandi chiari del PC (apri app, cartelle, finestre, calibra visione, debug) partono
            # lo stesso, subito. Kestra serve per le domande (Alessio, 25/11).
            # Il testo con la punteggiatura: il comando può essere l'ultima frase ("Non lo apre. Apri Chrome.").
            if self._do_local(text, claim=False, woke=False):
                return
            cmd = kestra_request(text)
            if not cmd:
                if any(COMMAND_LIKE.match(normalize(p)) for p in re.split(r"[.!?;:]+", text)):
                    # Sembrava un comando del PC ma non si è trovato cosa aprire: lo si scrive, per capire perché.
                    self.log(f"Comando non riconosciuto (senza nome): {normalize(text)[:80]}")
                return
            self.log(f"Richiesta per Kestra (senza nome): {cmd}")
        if (cmd or in_follow) and is_sleep(cmd if cmd else text):
            self.set_sleep(True, "Vado a dormire, Capo. Batti le mani e dimmi Kestra, svegliati.")
            return
        if cmd and is_session_on(cmd):
            self.set_session(True)
            return
        quick = cmd if cmd else (normalize(text) if in_follow and cmd is None else "")
        if quick and not is_cancel(quick) and self._do_local(quick, claim=not in_follow, in_call=bool(call_app)):
            return
        if (cmd or in_follow) and is_quiet(cmd if cmd else text):
            self.log("Kestra: resto in silenzio finché non mi chiami.")
            self.awaiting = False
            self.follow_until = 0.0
            self._idle()
            return
        if not in_follow and not self._claim():
            # Il telefono (o un altro dispositivo) sta già rispondendo, oppure il Capo è al telefono: qui si tace.
            self.log("Ascolto: risponde un altro dispositivo, resto in silenzio.")
            self.state("WAITING")
            return
        if not in_follow:
            self.state("THINKING")
        followup = cmd is None and in_follow and not self.awaiting
        if cmd is None:
            cmd = fix_streams(normalize(text))
        if (in_follow and is_cancel(text)) or (cmd and is_cancel(cmd)):
            self.awaiting = False
            self.follow_until = 0.0
            self._idle()
            return
        if not cmd:
            # Solo il nome: risponde con una frase standard ("Dimmi, Capo.", "Eccomi, Capo.", ...) e resta in ascolto.
            # In call finestra breve (15 s) solo per raccogliere il comando; fuori call almeno 1 minuto (60 s).
            self.log(f"Sentito: {text}")
            wake_msg = WAKE_REPLIES[self._wake_idx % len(WAKE_REPLIES)]
            self._wake_idx += 1
            self.log(f"Kestra: {wake_msg}")
            self._say(wake_msg)
            wait_s = CALL_FOLLOW_S if call_app else FOLLOW_S
            self.awaiting = True
            self.follow_until = time.time() + wait_s
            self.state("LISTENING")
            self.log(f"Ascolto: ti sento per {int(wait_s)} secondi, fai pure la domanda.")
            return
        if followup and is_cancel(cmd):
            self.awaiting = False
            self.follow_until = 0.0
            self._idle()
            return
        prev_awaiting = self.awaiting
        prev_follow_until = self.follow_until
        self.log(f"Tu (voce): {cmd}")
        self.state("THINKING")
        try:
            out = self.send(cmd, followup) or {}
        except Exception as e:
            self.log(f"Kestra non risponde: {e}")
            if call_app:
                self.follow_until = 0.0
                self.awaiting = False
                self._idle()
                return
            # Fuori call non spegne l'ascolto prima dello scadere del minuto minimo garantito.
            self.awaiting = prev_awaiting if in_follow else False
            self.follow_until = prev_follow_until if in_follow else (time.time() + FOLLOW_S)
            if time.time() < self.follow_until:
                self.state("LISTENING")
            else:
                self.follow_until = 0.0
                self.awaiting = False
                self._idle()
            return
        if out.get("ignored"):
            # Rumore/TV o frase non rivolta a Kestra: in call chiude subito; fuori call resta fino allo scadere del minuto.
            if call_app:
                self.follow_until = 0.0
                self.awaiting = False
                self._idle()
                return
            self.awaiting = prev_awaiting
            self.follow_until = prev_follow_until
            if time.time() < self.follow_until:
                self.state("LISTENING")
            else:
                self.follow_until = 0.0
                self.awaiting = False
                self._idle()
            return
        reply = out.get("reply", "")
        if reply:
            self.log(f"Kestra: {reply}")
            self._say(reply)
        elif not out.get("expectReply"):
            self.log("Kestra: nessuna risposta dal server.")
        # In call: resta silenziosa dopo la risposta (finestra breve solo se Kestra ha fatto una domanda diretta).
        # Fuori call: a prescindere dalla risposta, resta in ascolto almeno 1 minuto (poi si spegne da sola).
        self.awaiting = False
        if call_app:
            if out.get("expectReply"):
                self.follow_until = time.time() + CALL_FOLLOW_S
                self.state("LISTENING")
            else:
                self.follow_until = 0.0
                self._idle()
        else:
            self.follow_until = time.time() + FOLLOW_S
            self.state("LISTENING")

    def _fixed(self, text):
        if not text or not self.fix:
            return text
        try:
            out = self.fix(text)
        except Exception:
            return text
        if out != text:
            _debug_note(f"corretto col vocabolario: {out}")
        return out

    def _handle_session(self, audio, text=None):
        """In sessione ogni frase va a Kestra, senza il nome. Il server scarta quello che non è per lei (TV, altre persone)."""
        self.state("THINKING")
        if text is None:
            try:
                text = self.transcriber(audio)
            except Exception as e:
                self.log(f"Trascrizione non riuscita: {e}")
                text = ""
        _debug_note(text, getattr(self.transcriber, "last", None))
        text = self._fixed(text)
        cmd = wake_command(text)
        if cmd is None:
            cmd = normalize(text)
        if not cmd or is_cancel(cmd):
            self.state("LISTENING")
            return
        self.session_last = time.time()
        if is_sleep(cmd):
            self.set_session(False)
            self.set_sleep(True, "Vado a dormire, Capo. Batti le mani e dimmi Kestra, svegliati.")
            return
        if is_session_off(cmd):
            self.set_session(False)
            return
        if is_session_on(cmd):
            self.state("LISTENING")
            return
        if self._do_local(cmd, claim=False, session=True):
            self.session_last = time.time()
            return
        self.log(f"Tu (sessione): {cmd}")
        try:
            out = self.send(cmd, True) or {}
        except Exception as e:
            self.log(f"Kestra non risponde: {e}")
            self.state("LISTENING")
            return
        reply = "" if out.get("ignored") else out.get("reply", "")
        if reply:
            self.log(f"Kestra: {reply}")
            self._say(reply)
        self.session_last = time.time()
        self.state("LISTENING")

    def _beep(self):
        try:
            import winsound
            winsound.Beep(880, 120)
        except Exception:
            pass
