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

POLITE = r"(?:per favore|per piacere|grazie|capo|subito|kestra|ehi|ok|okay|dai)"


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9' ]+", " ", s).replace("'", " ")
    s = re.sub(rf"\b{POLITE}\b", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _best(name: str, options: list, key=lambda o: o, min_ratio: float = 0.84):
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
    return best if score >= min_ratio else None


SEE_RE = re.compile(r"^(?:mi vedi|mi stai vedendo|mi riesci a vedere|riesci a vedermi|mi riconosci|chi sono|come sono|"
                    r"come mi vedi|descrivimi|com e il mio aspetto|che aspetto ho|come sto)(?: adesso| ora| oggi)?$")
CALIB_RE = re.compile(r"^(?:calibra|calibrare|regola|sistema)(?: la| le| il)? (?:visione|vista|webcam|telecamera|mani|gesti)$")
OPEN_RE = re.compile(r"^(?:apri|avvia|lancia|fai partire|metti|accendi)(?: l| la| il| lo| le| i| gli)? (.+)$")
FOLDER_RE = re.compile(r"^(?:apri|mostra|fammi vedere|vai)(?: la| nella| alla| in)? cartella(?: delle| dei| degli| del| della| di)? (.+)$")
GOTO_RE = re.compile(r"^(?:passa a|vai su|vai a|torna a|torna su|mostrami|mostra|porta su|metti davanti)(?: l| la| il| lo)? (.+)$")
CLOSE_WIN_RE = re.compile(r"^chiudi(?: questa| la)? finestra$|^chiudila$|^chiudi questo$")
CLOSE_RE = re.compile(r"^chiudi(?: l| la| il| lo)? (.+)$")
MIN_RE = re.compile(r"^(?:riduci|minimizza|abbassa|nascondi)(?: la| questa)?(?: finestra)?$")
MAX_RE = re.compile(r"^(?:ingrandisci|massimizza|tutto schermo|schermo intero|a tutto schermo)(?: la| questa)?(?: finestra)?$")
DESK_RE = re.compile(r"^(?:mostra(?: il)? desktop|riduci tutto|minimizza tutto|torna al desktop|vai al desktop|desktop)$")
NEXT_RE = re.compile(r"^(?:finestra successiva|prossima finestra|cambia finestra|altra finestra)$")
PREV_RE = re.compile(r"^(?:finestra precedente|torna alla finestra di prima|finestra di prima)$")
CLOSE_FOLDER_RE = re.compile(r"^chiudi(?: la)? cartella$")
DEBUG_ON_RE = re.compile(r"^(?:avvia|attiva|accendi|inizia|fai partire|metti|apri|parti con)(?: il| la)? (?:modalita )?(?:debug|di bug|debag|debugging)$|^(?:modalita )?debug$")
DEBUG_OFF_RE = re.compile(r"^(?:ferma|stop|spegni|chiudi|finisci|termina|basta|fine|disattiva|salva)(?: il| la| col)? (?:modalita )?(?:debug|di bug|debag|debugging)$")


def debug_command(text: str, woke: bool = True):
    """'avvia debug' → 'on', 'ferma debug' → 'off', altrimenti None. Senza "Kestra" non basta la parola "debug" da sola."""
    t = norm(text)
    if not woke and t == "debug":
        return None
    if DEBUG_ON_RE.match(t):
        return "on"
    if DEBUG_OFF_RE.match(t):
        return "off"
    return None


# Cose che fa Kestra stessa (i video SEMPRE nel player di Kestra, i progetti, le liste): mai un'app di Windows.
KESTRA_OWN_RE = re.compile(r"\b(?:youtube|video|player|musica|canzone|playlist|progett\w*|lista|spesa|note|chat|impostazioni|calendario|agenda|timer|sveglia|promemoria|lezion\w*|ricett\w*)\b")


def parse(text: str, apps: list = (), folders: list = (), windows: list = ()):
    """apps = [{'name','id'}], folders = ['Giochi', ...], windows = [{'id','title'}]."""
    t = norm(text)
    if not t or len(t.split()) > 8:
        return None
    if SEE_RE.match(t):
        return {"do": "see"}
    if CALIB_RE.match(t):
        return {"do": "calib"}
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
        if KESTRA_OWN_RE.search(what):
            return None
        a = _best(what, list(apps), key=lambda a: a.get("name", ""))
        if a:
            return {"do": "launch", "app": a}
        f = _best(re.sub(r"^(?:cartella )", "", what), list(folders), min_ratio=0.8)
        if f:
            return {"do": "folder", "name": f}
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
