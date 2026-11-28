#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Comandi a voce di Kestra OS, capiti sul PC senza passare dal server.

Perché (Alessio, 24/11/2026): "le app e la navigazione devono funzionare più che altro a voce, le mani sono per
manipolare quello che vedo". Aprire un'app, una cartella, cambiare finestra sono cose che il PC sa fare da solo:
qui si riconoscono in un attimo e senza modelli. Se la frase non è un comando chiaro del desktop si restituisce None
e va a Kestra come sempre (così "apri prime video su X" o "cerca..." restano al server).

parse(testo, app, cartelle, finestre) → {"do": ..., ...} oppure None. Solo logica, provata in test_kestra_os.py.
"""

import difflib
import re
import unicodedata

import kestra_file

POLITE = r"(?:per favore|per piacere|grazie|capo|subito|kestra|ehi|ok|okay|dai)"


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9' ]+", " ", s).replace("'", " ")
    s = re.sub(rf"\b{POLITE}\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


# Come "suona" un nome (Alessio 25/11 sera: "devi calcolare tutte le possibili storpiature delle applicazioni"):
# invece di una lista infinita di errori, si confronta il SUONO. Nomi inglesi detti in italiano e scritti da Whisper
# ("Cloud" per Claude, "croma" per Chrome, "breve" per Brave, "uotsap" per WhatsApp, "kitab" per GitHub) hanno
# lo stesso scheletro di consonanti: si uniscono i suoni simili (c/k/q/g, b/p, d/t, v/f, z/s), si tolgono h e
# doppie, si semplificano le vocali inglesi (ea→i, oo→u, au/ou→o) e la e finale muta.
_PHON = ((r"ph", "f"), (r"th", "t"), (r"sh", "s"), (r"sch", "sk"), (r"ck", "k"), (r"ch", "k"), (r"qu", "k"),
         (r"wh", "u"), (r"w", "u"), (r"y", "i"), (r"x", "ks"), (r"j", "g"), (r"ee", "i"), (r"ea", "i"), (r"ie", "i"),
         (r"oo", "u"), (r"au", "o"), (r"ou", "o"), (r"ow", "o"), (r"ai", "e"), (r"ay", "e"), (r"h", ""),
         (r"[cqg]", "k"), (r"b", "p"), (r"d", "t"), (r"v", "f"), (r"z", "s"))


def phonetic(s: str) -> str:
    t = re.sub(r"[^a-z]", "", norm(s))
    for a, b in _PHON:
        t = re.sub(a, b, t)
    t = re.sub(r"(.)\1+", r"\1", t)
    if len(t) > 3 and t.endswith("e"):
        t = t[:-1]
    return t


def skeleton(s: str) -> str:
    return re.sub(r"[aeiou]", "", phonetic(s))


def sounds_like(heard: str, name: str) -> float:
    """0..1: quanto il nome detto suona come il nome dell'app (o la sua ultima parola: "Blender 4.3" → blender)."""
    best = 0.0
    words = [w for w in norm(name).split() if not w.isdigit()]
    for cand in {" ".join(words), words[-1] if words else "", words[0] if words else ""}:
        a, b = phonetic(heard), phonetic(cand)
        if len(a) < 3 or len(b) < 3:
            continue
        r = difflib.SequenceMatcher(None, a, b).ratio()
        sa, sb = skeleton(heard), skeleton(cand)
        if len(sa) >= 3 and sa == sb and abs(len(a) - len(b)) <= 2:
            r = max(r, 0.86)
        best = max(best, r)
    return best


def _best(name: str, options: list, key=lambda o: o, min_ratio: float = 0.84, sound: bool = False):
    """L'opzione che corrisponde a TUTTO il nome detto (non a un pezzo): uguale, o quasi uguale (errori di ascolto)."""
    name = norm(name)
    if not name:
        return None
    best, score = None, 0.0
    for o in options:
        k = norm(key(o))
        if not k:
            continue
        if k == name:
            return o
        r = difflib.SequenceMatcher(None, name, k).ratio()
        # "word" per "Microsoft Word": il nome detto è l'ultima parola (o le ultime) del nome dell'app
        if len(name) >= 3 and (k.endswith(" " + name) or k.startswith(name + " ")):
            r = max(r, 0.9 if len(name) >= 4 else 0.86)
        if r > score:
            best, score = o, r
    if score < min_ratio and sound:
        # nessun nome scritto simile: si prova col suono (solo per i nomi delle app)
        for o in options:
            r = sounds_like(name, key(o))
            if r >= 0.84 and r > score:
                best, score = o, max(r, min_ratio)
    return best if score >= min_ratio else None


SEE_RE = re.compile(r"^(?:mi vedi|mi stai vedendo|mi riesci a vedere|riesci a vedermi|mi riconosci|chi sono|come sono|"
                    r"come mi vedi|descrivimi|com e il mio aspetto|che aspetto ho|come sto)(?: adesso| ora| oggi)?$")
CALIB_RE = re.compile(r"^(?:calibra|calibrare|regola|sistema)(?: la| le| il)? (?:visione|visiona|visioni|vision|visone|vista|webcam|telecamera|mani|gesti)$|^calibrazione$")
# "Chiudi calibra visione" (debug del portatile 25/11, detto 3 volte e mai capito): chiude la calibrazione.
CALIB_CLOSE_RE = re.compile(r"^(?:chiudi|esci da|ferma|basta)(?: la| il)? (?:calibra(?:zione)?|calibrare)(?: (?:la |le |il )?(?:visione|visiona|visioni|vision|visone|vista|webcam|mani|gesti))?$")
# "aprei", "aprimi", "aprire": come lo scrive il microfono (debug del portatile, 25/11: "Aprei Clip Studio Paint")
# "Clicchiamo su crom" (debug PC 27/11): cliccare su un'app = aprirla ("clicca su quello" resta il clic a voce)
OPEN_RE = re.compile(r"^(?:apri|aprei|aprii|aprimi|aprire|apra|apriamo|avvia|avviami|lancia|fai partire|metti|accendi|"
                     r"(?:clicca|clicchiamo|cliccare|cliccami|clicco|premi|schiaccia) (?:su|sopra))(?: l| la| il| lo| le| i| gli)? (.+)$")
FOLDER_RE = re.compile(r"^(?:(?:apri|mostra|fammi vedere|vai)(?: la| nella| alla| in)? )?cartella(?: delle| dei| degli| del| della| di)? (.+)$")
GOTO_RE = re.compile(r"^(?:passa a|vai su|vai a|torna a|torna su|mostrami|mostra|porta su|metti davanti)(?: l| la| il| lo)? (.+)$")
CLOSE_WIN_RE = re.compile(r"^chiudi(?: questa| la)? finestra$|^chiudila$|^chiudi questo$")
CLOSE_RE = re.compile(r"^chiudi(?: l| la| il| lo)? (.+)$")
MIN_RE = re.compile(r"^(?:riduci|minimizza|abbassa|nascondi)(?: la| questa)?(?: finestra)?$")
MAX_RE = re.compile(r"^(?:ingrandisci|massimizza|tutto schermo|schermo intero|a tutto schermo)(?: la| questa)?(?: finestra)?$")
DESK_RE = re.compile(r"^(?:mostra(?: il)? desktop|riduci tutto|minimizza tutto|torna al desktop|vai al desktop|desktop)$")
NEXT_RE = re.compile(r"^(?:finestra successiva|prossima finestra|cambia finestra|altra finestra)$")
PREV_RE = re.compile(r"^(?:finestra precedente|torna alla finestra di prima|finestra di prima)$")
# Selezione a voce (Alessio, 25/11: "la selezione deve essere a voce: gli dico seleziona quello e lo deve fare
# subito"): la mano indica, la voce clicca dove è il cursore. "apri quello" = doppio clic (apre l'icona).
SELECT_RE = re.compile(r"^(?:seleziona|selezionalo|selezionala|clicca|cliccalo|cliccala|clic|click|premi|premilo|scegli|prendi)(?: su| sopra)?(?: quello| questo| quella| questa| qui| qua| li| la| lì| là| questo qui| quello li)?$")
OPEN_THIS_RE = re.compile(r"^(?:apri|aprilo|aprila|doppio clic|doppio click)(?: quello| questo| quella| questa| qui| qua| li| la)?$")
CLOSE_FOLDER_RE = re.compile(r"^chiudi(?: la)? cartella$")
# "debug" come lo scrive il microfono: "di bug", "debag", "debbato", "debbug" (debug del portatile 26/11)
# debug PC 27/11: "Ferma de bag" (2 volte) e "Chiudi i debugg" non chiudevano
_DBG = r"(?:debug\w*|di bug|de bug|debag|dibag|debb\w*|de bag|di bag|de bagh?|debak|de back|the bug)"
DEBUG_ON_RE = re.compile(rf"^(?:avvia|attiva|accendi|inizia|fai partire|metti|apri|parti con)(?: il| la)? (?:modalita )?{_DBG}$|^(?:modalita )?debug$")
DEBUG_OFF_RE = re.compile(rf"^(?:ferma|stop|spegni|chiudi|finisci|termina|basta|fine|disattiva|salva)(?: il| la| col| i| lo| l)? (?:modalita )?{_DBG}$")


# Debug del portatile 26/11: "Ci hanno detto chiudi modalità debug" (parole in più davanti) non era capito, il
# modello ha risposto "Chiusa, Capo" senza chiudere niente e il debug è andato avanti 15 minuti. Il comando si cerca
# anche in fondo alla frase, purché corta.
_DBG_WORD = rf"(?:modalita )?{_DBG}"
DEBUG_ON_TAIL = re.compile(rf"\b(?:avvia|attiva|accendi|inizia|fai partire|apri|parti con)(?: il| la)? {_DBG_WORD}$")
DEBUG_OFF_TAIL = re.compile(rf"\b(?:ferma|fermare|stop|spegni|chiudi|chiudere|finisci|termina|basta|disattiva|esci da|esci dalla|togli)(?: il| la| col| dalla| i| lo| l)? {_DBG_WORD}$")
DEBUG_ANY_TAIL = re.compile(rf"\b{_DBG_WORD}$")


# "Il debug è attivo, giusto?" (26/11): andava al modello, che rispondeva di non avere un debug.
DEBUG_STATUS_RE = re.compile(rf"\b{_DBG}\b.*\b(?:e|e gia|sta|ce l hai|hai)?\s*(?:attivo|attiva|acceso|accesa|partito|partita|in corso|registrando|va|funziona|spento|spenta)\b|"
                             rf"^(?:e|sei|stai)?\s*(?:attivo|acceso|registrando|in corso)?\s*(?:il |la )?(?:modalita )?{_DBG}$")
FILLER_TAIL = re.compile(r"(?: (?:allora|pure|adesso|ora|dai|su|ok|subito|per favore|grazie))+$")


def debug_command(text: str, woke: bool = True):
    """'avvia debug' → 'on', 'ferma debug' → 'off', 'boh modalità debug' (verbo non capito) → 'ask', altrimenti None.
    Senza "Kestra" non basta la parola "debug" da sola."""
    parts = [text] + clauses(text)
    for part in parts:
        t = FILLER_TAIL.sub("", norm(part))
        if t and len(t.split()) <= 8 and re.search(rf"\b{_DBG}\b", t) and DEBUG_STATUS_RE.search(t) and not DEBUG_ON_RE.match(t) \
                and not DEBUG_OFF_TAIL.search(t) and not DEBUG_ON_TAIL.search(t) and (woke or "giusto" in t or t.startswith(("e ", "il "))):
            return "status"
    for part in parts:
        t = FILLER_TAIL.sub("", norm(part))
        if not woke and t == "debug":
            continue
        if DEBUG_ON_RE.match(t):
            return "on"
        if DEBUG_OFF_RE.match(t):
            return "off"
    for part in parts:
        t = FILLER_TAIL.sub("", norm(part))
        if not t or len(t.split()) > 8:
            continue
        if DEBUG_OFF_TAIL.search(t):
            return "off"
        if DEBUG_ON_TAIL.search(t):
            return "on"
    for part in parts:
        t = FILLER_TAIL.sub("", norm(part))
        # "Un po' di modalità debug": c'è il debug ma il verbo è storpiato. Solo dopo "Kestra", e frase corta.
        if woke and t and len(t.split()) <= 5 and t != "debug" and DEBUG_ANY_TAIL.search(t):
            return "ask"
    return None


# Cose che fa Kestra stessa (i video SEMPRE nel player di Kestra, i progetti, le liste): mai un'app di Windows.
KESTRA_OWN_RE = re.compile(r"\b(?:youtube|video|player|musica|canzone|playlist|progett\w*|lista|spesa|note|chat|impostazioni|calendario|agenda|timer|sveglia|promemoria|lezion\w*|ricett\w*)\b")


# Il microfono del portatile (25/11) scriveva i verbi "alla spagnola" o attaccati al nome: "Abre croma",
# "Abrekroma", "Apricromo", "A prestimo". Qui si rimettono a posto prima di capire il comando.
HEARD_VERB_RE = re.compile(r"^(?:abre|abri|abra|abrir|apre|apr|apply|aply|a pri|a pre|ah pri|hai pri)\b ?")
GLUED_RE = re.compile(r"^(?:apri|abre|abri|apre|apply|a pre|a pri)([a-z]{3,})$")
# Verbi che il microfono storpia in parole che da sole vogliono dire altro ("Adri Croma", debug 26/11): valgono
# "apri" solo se dopo c'è un nome di app conosciuto.
RISKY_VERBS = ("adri", "atri", "a dri", "ah dri", "abbri", "opri", "upri")
REAL_WORDS = {"le", "lo", "la", "li", "mi", "re", "rla", "rlo", "ti", "te", "ci", "rmi", "rti", "remo", "rete"}
# Nomi di app storpiati dal microfono → come si chiamano davvero (si prova il primo installato).
APP_ALIASES = {
    "chrome": ("croma", "cromo", "crome", "crom", "kroma", "kromo", "krome", "krom", "chroma", "cromi", "grome"),
    "steam": ("stim", "stimo", "stiim", "stem", "stima", "stin", "sti m", "estim", "estimo", "steem"),
    "whatsapp": ("uotsap", "wotsap", "watsap", "wasap", "whatsup", "whats app", "uatsap"),
    "discord": ("discorde", "discordo", "disc ord"),
    # debug del portatile 25/11 sera: "Apri Cloud" (Claude), "Apri breve" (Brave), "Apri i tab" / "Kitab" (GitHub)
    "claude": ("cloud", "clod", "clode", "claud", "klaud", "kloud", "cloude", "clot"),
    "brave": ("breve", "brev", "breive", "breiv", "bravo"),
    "github": ("kitab", "gitab", "ghitab", "git hub", "ghit hub", "i tab", "tab", "kit hub", "gi tab", "gitub", "github desktop"),
}
BROWSER_WORDS = ("internet", "il browser", "browser", "navigatore", "web", "internet explorer")
BROWSERS = ("google chrome", "chrome", "microsoft edge", "edge", "firefox", "opera", "brave")


def fix_heard(t: str) -> str:
    """Verbi e nomi storpiati dal microfono → italiano ("abre croma" → "apri chrome"). t è già normalizzato."""
    m = GLUED_RE.match(t)
    if m and m.group(1) not in REAL_WORDS and not t.startswith("aprile"):
        t = "apri " + m.group(1)
    elif HEARD_VERB_RE.match(t):
        t = HEARD_VERB_RE.sub("apri ", t, count=1).strip()
    else:
        for v in RISKY_VERBS:
            if t.startswith(v + " "):
                rest = t[len(v) + 1:]
                for real, bad in APP_ALIASES.items():
                    if rest == real or rest in bad:
                        return f"apri {real}"
    head, _, rest = t.partition(" ")
    if head in ("apri", "chiudi", "avvia", "lancia") and rest:
        for real, bad in APP_ALIASES.items():
            if rest in bad:
                return f"{head} {real}"
    return t


def _browser(what: str, apps: list):
    """"Apri internet" = il browser installato."""
    if what not in BROWSER_WORDS:
        return None
    for b in BROWSERS:
        a = _best(b, list(apps), key=lambda a: a.get("name", ""), min_ratio=0.9)
        if a:
            return a
    return None


def clauses(text: str) -> list:
    """Frasi di un pezzo sentito, dall'ultima alla prima. Il microfono taglia insieme quello che dici prima e il
    comando ("Non lo apre. Apri Antigravity."): il comando si cerca anche nella singola frase."""
    parts = [p.strip() for p in re.split(r"[.!?;:…]+", str(text or "")) if p.strip()]
    return list(reversed(parts)) if len(parts) > 1 else []


def parse(text: str, apps: list = (), folders: list = (), windows: list = ()):
    """apps = [{'name','id'}], folders = ['Giochi', ...], windows = [{'id','title'}]."""
    c = _parse_one(text, apps, folders, windows)
    if c:
        return c
    for part in clauses(text):
        c = _parse_one(part, apps, folders, windows)
        if c:
            return c
    return None


def _parse_one(text: str, apps: list = (), folders: list = (), windows: list = ()):
    t = fix_heard(norm(text))
    if not t or len(t.split()) > 8:
        return None
    if SEE_RE.match(t):
        return {"do": "see"}
    if CALIB_RE.match(t):
        return {"do": "calib"}
    if CALIB_CLOSE_RE.match(t):
        return {"do": "calib_close"}
    if t == "chiudi":
        return {"do": "close_bare"}
    f = kestra_file.parse(t)  # "apri il file tesi", "cerca il documento preventivo", "trova tesi nei file"
    if f:
        return f  # solo se c'è la calibrazione aperta (kestra_os.py), mai una finestra a caso
    if DESK_RE.match(t):
        return {"do": "desktop"}
    if NEXT_RE.match(t):
        return {"do": "cycle", "dir": 1}
    if PREV_RE.match(t):
        return {"do": "cycle", "dir": -1}
    if MIN_RE.match(t):
        return {"do": "minimize"}
    if MAX_RE.match(t):
        return {"do": "maximize"}
    if SELECT_RE.match(t):
        return {"do": "click"}
    if OPEN_THIS_RE.match(t) and (t in ("aprilo", "aprila") or t.split()[0] == "doppio" or len(t.split()) > 1):
        return {"do": "click", "double": True}
    if CLOSE_FOLDER_RE.match(t):
        return {"do": "close_folder"}
    if CLOSE_WIN_RE.match(t):
        return {"do": "close"}
    m = FOLDER_RE.match(t)
    if m:
        f = _best(m.group(1), list(folders), min_ratio=0.7)
        return {"do": "folder", "name": f} if f else None
    m = OPEN_RE.match(t)
    if m:
        what = m.group(1)
        what = next((real for real, bad in APP_ALIASES.items() if what in bad), what)  # "crom" → chrome
        if KESTRA_OWN_RE.search(what):
            return None
        a = _best(what, list(apps), key=lambda a: a.get("name", ""))
        if a:
            return {"do": "launch", "app": a}
        f = _best(re.sub(r"^(?:cartella )", "", what), list(folders), min_ratio=0.8)
        if f:
            return {"do": "folder", "name": f}
        a = _best(what, list(apps), key=lambda a: a.get("name", ""), sound=True) or _browser(what, apps)
        if a:
            return {"do": "launch", "app": a}
        a = None
        if a:
            return {"do": "launch", "app": a}
        w = _best(what, list(windows), key=lambda w: w.get("title", ""), min_ratio=0.8)
        return {"do": "focus", "win": w} if w else None
    m = GOTO_RE.match(t)
    if m:
        w = _window(m.group(1), windows)
        return {"do": "focus", "win": w} if w else None
    m = CLOSE_RE.match(t)
    if m:
        w = _window(m.group(1), windows)
        return {"do": "close", "win": w} if w else None
    return None


def _window(name: str, windows) -> dict:
    """Finestra aperta il cui titolo contiene il nome detto ("passa a whatsapp" → "WhatsApp")."""
    n = norm(name)
    if not n:
        return None
    for w in windows:
        title = norm(w.get("title", ""))
        if re.search(rf"\b{re.escape(n)}\b", title):
            return w
    return _best(n, list(windows), key=lambda w: w.get("title", ""), min_ratio=0.8)
