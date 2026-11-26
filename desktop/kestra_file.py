#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Ricerca dei file per Kestra OS (Alessio, 26/11/2026: "deve esserci la ricerca file, non solo app; su Esplora file
deve essere integrato").

- "apri il file tesi" / "apri il documento preventivo" / "apri la foto mare": cerca il file e lo apre col suo programma.
  Se ce ne sono più di uno simili, apre Esplora file con la ricerca già fatta, così si sceglie.
- "cerca il file tesi" / "trova i documenti di fisica": apre Esplora file con la ricerca di Windows (search-ms).
- "apri tesi" (senza "file") dopo che nessuna app ha quel nome: si apre il file solo se il nome corrisponde bene.
- Nella barra "Cerca" di Kestra OS e nel Menu Start: sotto le app compaiono i file trovati (clic = apri,
  tasto destro / "mostra" = Esplora file con il file selezionato).

Come cerca: prima l'indice di Windows Search (lo stesso di Esplora file, istantaneo, tramite PowerShell e ADODB),
se non risponde un giro veloce nelle cartelle dell'utente e nei dischi D: ed E: (al massimo 2,5 s). Niente cache su
disco: tutto in memoria. Niente rete.
"""

import os
import re
import subprocess
import time
import unicodedata
from pathlib import Path

KIND_WORDS = {
    "file": None, "documento": None, "documenti": None, "doc": None,
    "pdf": (".pdf",), "foto": (".jpg", ".jpeg", ".png", ".heic", ".webp"), "immagine": (".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"),
    "immagini": (".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"),
    "presentazione": (".pptx", ".ppt", ".odp", ".key"), "slide": (".pptx", ".ppt", ".odp"),
    "foglio": (".xlsx", ".xls", ".csv", ".ods"), "excel": (".xlsx", ".xls", ".csv"), "word": (".docx", ".doc", ".odt", ".rtf"),
}
# "video", "canzone", "musica" restano a Kestra (i video SEMPRE nel suo player): qui solo se detto "nei file / sul pc".
_KIND = "|".join(sorted(KIND_WORDS, key=len, reverse=True))
_ART = r"(?: il| la| lo| l| i| le| gli| un| una| uno| mio| mia| miei| mie)*"
_NAME = r"(?: (?:di|del|della|dello|dei|delle|degli|su|sul|sulla|che si chiama|chiamato|chiamata|con nome|nome))?"
FILE_OPEN_RE = re.compile(rf"^(?:apri|aprimi|aprire|apra|mostrami|fammi vedere|fai vedere|vai al|vai alla){_ART} ({_KIND}){_NAME} (.+)$")
FILE_FIND_RE = re.compile(rf"^(?:cerca|cercami|trova|trovami|ricerca){_ART} ({_KIND}){_NAME} (.+)$")
FIND_PC_RE = re.compile(r"^(?:cerca|cercami|trova|trovami)(?: il| la| lo| l| i| le)? (.+?) (?:nei file|nel pc|sul pc|nel computer|sul computer|in esplora file|tra i file)$")
SKIP_DIRS = {"node_modules", ".git", "__pycache__", "appdata", "$recycle.bin", "system volume information", "windows",
             "program files", "program files (x86)", "programdata", ".venv", "venv", "site-packages", ".gradle", "build"}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def parse(t: str):
    """t già normalizzato (kestra_os_comandi.norm). → {"do": "file_open"|"file_find", "q", "ext"} o None."""
    t = re.sub(r"[.!?]+$", "", str(t or "").strip())
    m = FILE_OPEN_RE.match(t)
    if m:
        return {"do": "file_open", "q": m.group(2).strip(), "ext": KIND_WORDS.get(m.group(1))}
    m = FILE_FIND_RE.match(t)
    if m:
        return {"do": "file_find", "q": m.group(2).strip(), "ext": KIND_WORDS.get(m.group(1))}
    m = FIND_PC_RE.match(t)
    if m:
        return {"do": "file_find", "q": m.group(1).strip(), "ext": None}
    return None


def score(q: str, name: str) -> float:
    """Quanto il nome del file somiglia a quello detto (0..1). Si confronta il nome senza estensione."""
    import difflib
    qn, stem = norm(q), norm(Path(str(name)).stem)
    if not qn or not stem:
        return 0.0
    if stem == qn:
        return 1.0
    words = qn.split()
    if stem.startswith(qn):
        return 0.92
    if all(re.search(rf"\b{re.escape(w)}", stem) for w in words):
        return 0.85 - min(0.15, (len(stem) - len(qn)) / 200)
    if qn in stem:
        return 0.75
    return difflib.SequenceMatcher(None, qn, stem).ratio() * 0.8


def rank(q: str, paths: list, ext=None, limit: int = 20) -> list:
    """Percorsi ordinati dal più simile; quelli troppo diversi (sotto 0,5) restano fuori."""
    out = []
    for p in paths:
        if ext and Path(p).suffix.lower() not in ext:
            continue
        s = score(q, Path(p).name)
        if s >= 0.5:
            out.append((s, p))
    out.sort(key=lambda sp: (-sp[0], len(sp[1])))
    return [p for _, p in out[:limit]]


def roots() -> list:
    """Dove cercare senza indice: cartelle dell'utente e i dischi di lavoro D: ed E: (se ci sono)."""
    home = Path.home()
    out = [home / n for n in ("Desktop", "Documents", "Documenti", "Downloads", "Pictures", "Immagini", "Videos",
                              "Music", "OneDrive")]
    if os.name == "nt":
        out += [Path(f"{d}:\\") for d in "DE"]
    return [p for p in out if p.exists()]


def walk_search(q: str, ext=None, budget_s: float = 2.5, limit: int = 20) -> list:
    """Giro veloce nelle cartelle (profondità massima 6), fermato dopo budget_s secondi."""
    qn = norm(q)
    words = qn.split()
    if not words:
        return []
    t0, found = time.time(), []
    for root in roots():
        stack = [(str(root), 0)]
        while stack and time.time() - t0 < budget_s:
            d, depth = stack.pop()
            try:
                with os.scandir(d) as it:
                    for e in it:
                        name = e.name
                        if name.startswith("."):
                            continue
                        try:
                            is_dir = e.is_dir(follow_symlinks=False)
                        except OSError:
                            continue
                        if is_dir:
                            if depth < 6 and name.lower() not in SKIP_DIRS:
                                stack.append((e.path, depth + 1))
                            continue
                        n = norm(name)
                        if any(w in n for w in words):
                            found.append(e.path)
            except OSError:
                continue
    return rank(q, found, ext, limit)


def index_search(q: str, ext=None, limit: int = 20, timeout: float = 4.0) -> list:
    """Indice di Windows Search (quello di Esplora file). [] se non c'è o non risponde."""
    if os.name != "nt":
        return []
    clean = re.sub(r"[^\w.\- ]", " ", str(q or ""))  # niente apici, $ o ` che rompono PowerShell o la query
    words = [w for w in clean.split() if len(w) >= 2][:4]
    if not words:
        return []
    like = " AND ".join(f"System.FileName LIKE '%{w}%'" for w in words)
    sql = (f"SELECT TOP 80 System.ItemPathDisplay FROM SYSTEMINDEX WHERE {like} "
           "AND System.ItemType <> 'Directory' ORDER BY System.DateModified DESC")
    ps = ("$c=New-Object -ComObject ADODB.Connection;"
          "$c.Open(\"Provider=Search.CollatorDSO;Extended Properties='Application=Windows';\");"
          f"$r=$c.Execute(\"{sql}\");"
          "while(-not $r.EOF){$r.Fields.Item(0).Value;$r.MoveNext()};$c.Close()")
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                             text=True, timeout=timeout, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:
        return []
    paths = [ln.strip() for ln in (out.stdout or "").splitlines() if ln.strip() and ":" in ln]
    return rank(q, paths, ext, limit)


def search(q: str, ext=None, limit: int = 20) -> list:
    """Indice di Windows, se no giro nelle cartelle."""
    return index_search(q, ext, limit) or walk_search(q, ext, limit=limit)


def search_items(q: str, limit: int = 8) -> list:
    """Per le barre di ricerca: [{"name", "path", "folder"}]."""
    return [{"name": Path(p).name, "path": p, "folder": str(Path(p).parent)} for p in search(q, limit=limit)]


def explorer_search_uri(q: str) -> str:
    """search-ms: Esplora file apre la sua ricerca con quella parola, nella cartella utente e su D: ed E:."""
    from urllib.parse import quote
    locs = [str(Path.home())] + [f"{d}:\\" for d in "DE" if os.name == "nt" and Path(f"{d}:\\").exists()]
    crumbs = "".join(f"&crumb=location:{quote(p, safe='')}" for p in locs)
    return f"search-ms:displayname={quote('Kestra: ' + q, safe='')}&query={quote(q, safe='')}{crumbs}"


def open_explorer_search(q: str) -> None:
    os.startfile(explorer_search_uri(q))  # type: ignore[attr-defined]


def reveal(path: str) -> None:
    """Esplora file aperto sulla cartella del file, con il file selezionato."""
    subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])


def open_file(path: str) -> None:
    os.startfile(os.path.normpath(path))  # type: ignore[attr-defined]


def do(c: dict, log=print) -> dict:
    """Esegue {"do": "file_open"|"file_find"} e torna {"reply"}. Mai errori verso chi chiama."""
    q, ext = c.get("q", ""), c.get("ext")
    try:
        if c["do"] == "file_find":
            open_explorer_search(q)
            return {"reply": f"Ecco la ricerca di «{q}» in Esplora file."}
        hits = search(q, ext, limit=5)
        if not hits:
            open_explorer_search(q)
            return {"reply": f"Non trovo un file «{q}»: ti apro la ricerca in Esplora file."}
        best = hits[0]
        clear = score(q, Path(best).name) >= 0.85 and (len(hits) == 1 or score(q, Path(hits[1]).name) < score(q, Path(best).name))
        if clear:
            open_file(best)
            return {"reply": f"Apro {Path(best).name}."}
        open_explorer_search(q)
        return {"reply": f"Ho trovato più file simili a «{q}»: te li mostro in Esplora file."}
    except Exception as e:
        log(f"File non aperto ({q}): {e}")
        return {"reply": f"Non riesco ad aprire «{q}»."}


def strict_open(name: str, log=print):
    """"Apri X" quando X non è un'app: apre il file solo se il nome è proprio quello (punteggio 1 o inizia così)."""
    hits = search(name, limit=3)
    sc = score(name, Path(hits[0]).name) if hits else 0.0
    if sc >= 0.99 or (sc >= 0.92 and len(norm(name)) >= 5):  # nome intero, o un inizio lungo ("tes" non basta)
        try:
            open_file(hits[0])
            return {"reply": f"Apro {Path(hits[0]).name}."}
        except Exception as e:
            log(f"File non aperto ({name}): {e}")
    return None
