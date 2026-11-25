#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Vocabolario che Kestra impara da sola sul PC (Alessio, 25/11/2026): "mappare gli errori frequenti così da aggiornare
il vocabolario e accettare anche questi termini, tipo 'Abre croma', 'Apricromo', in maniera automatica".

Un comando che non è andato ("abre croma") seguito entro 30 s da quello che va ("apri chrome") dà le coppie
sbagliato → giusto, se le parole si somigliano. Si salvano in desktop/vocabolario.json e vanno al server
(/api/vocab/learn), che le usa anche per il telefono; dal server arrivano quelle imparate dal telefono.
Stessa logica di server/src/vocabolario.js.
"""

import json
import re
import threading
import time
import unicodedata
from pathlib import Path

DIR = Path(__file__).resolve().parent
FILE = DIR / "vocabolario.json"
MISS_S = 30.0
MAX = 200
KEEP = {"il", "lo", "la", "le", "li", "gli", "i", "un", "una", "di", "da", "a", "in", "su", "per", "con", "e", "o",
        "che", "non", "mi", "ti", "si", "no", "ok", "dai", "poi", "ora", "kestra", "capo", "questo", "quello", "grazie"}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9' ]+", " ", s).replace("'", " ")
    return re.sub(r"\s+", " ", s).strip()


def similar(a: str, b: str) -> float:
    """1 - distanza di Levenshtein / lunghezza."""
    if not a or not b:
        return 0.0
    prev = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i]
        for j in range(1, len(b) + 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] != b[j - 1])))
        prev = cur
    return 1 - prev[-1] / max(len(a), len(b))


def learn_pairs(wrong: str, right: str) -> list:
    """[(sbagliato, giusto)] da un comando fallito e da quello riuscito subito dopo; [] se non si somigliano."""
    w, r = norm(wrong).split(), norm(right).split()
    if not w or not r or len(w) > 8 or len(r) > 8 or w == r:
        return []
    i = 0
    while i < len(w) and i < len(r) and w[i] == r[i]:
        i += 1
    j = 0
    while j < len(w) - i and j < len(r) - i and w[-1 - j] == r[-1 - j]:
        j += 1
    wd, rd = w[i:len(w) - j], r[i:len(r) - j]
    if not wd or not rd or len(wd) > 3 or len(rd) > 3:
        return []
    ok = lambda a, b: a != b and a not in KEEP and similar(a.replace(" ", ""), b.replace(" ", "")) >= 0.5
    if len(wd) == len(rd):
        pairs = [(a, b) for a, b in zip(wd, rd) if a != b]
        if pairs and all(ok(a, b) for a, b in pairs):
            return pairs
    a, b = " ".join(wd), " ".join(rd)
    return [(a, b)] if ok(a, b) else []


def fix_text(text: str, vocab: dict) -> str:
    """Corregge la frase col vocabolario ({sbagliato: {"to": giusto}}), solo parole intere."""
    out = str(text or "")
    for k in sorted((k for k, v in (vocab or {}).items() if k and isinstance(v, dict) and v.get("to")), key=len, reverse=True):
        pat = r"(?<![\w])" + r"[\s,]+".join(re.escape(p) for p in k.split()) + r"(?![\w])"
        out = re.sub(pat, vocab[k]["to"], out, flags=re.IGNORECASE)
    return out


class Vocab:
    """Il vocabolario del PC: fix(frase), miss/hit dei comandi locali per imparare, sync col server."""

    def __init__(self, path: Path = FILE, push=None, log=None):
        self.path, self.push, self.log = Path(path), push, log or (lambda m: None)
        self.lock = threading.Lock()
        self.miss = None  # (testo, quando)
        try:
            self.vocab = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(self.vocab, dict):
                self.vocab = {}
        except (OSError, ValueError):
            self.vocab = {}

    def fix(self, text: str) -> str:
        return fix_text(text, self.vocab) if self.vocab else text

    def _save(self):
        try:
            self.path.write_text(json.dumps(self.vocab, ensure_ascii=False, indent=1), encoding="utf-8")
        except OSError:
            pass

    def add(self, pairs, now=None, send=True):
        now = time.time() if now is None else now
        pairs = [(norm(a)[:40], norm(b)[:40]) for a, b in pairs]
        pairs = [(a, b) for a, b in pairs if a and b and a != b and a not in KEEP]
        if not pairs:
            return []
        with self.lock:
            for a, b in pairs:
                old = self.vocab.get(a) or {}
                self.vocab[a] = {"to": b, "n": (old.get("n", 1) + 1) if old.get("to") == b else 1, "at": int(now * 1000)}
            if len(self.vocab) > MAX:
                for k in sorted(self.vocab, key=lambda k: (self.vocab[k].get("n", 1), self.vocab[k].get("at", 0)))[:len(self.vocab) - MAX]:
                    del self.vocab[k]
            self._save()
        self.log("Imparato: " + ", ".join(f"'{a}' = '{b}'" for a, b in pairs))
        if send and self.push:
            threading.Thread(target=self._push, args=(pairs,), daemon=True).start()
        return pairs

    def _push(self, pairs):
        try:
            self.push([{"wrong": a, "right": b} for a, b in pairs])
        except Exception:
            pass

    def merge(self, server_vocab: dict):
        """Quello che ha imparato il telefono (dal server). Il PC tiene le sue se diverse."""
        if not isinstance(server_vocab, dict):
            return
        with self.lock:
            changed = False
            for k, v in server_vocab.items():
                if isinstance(v, dict) and v.get("to") and k not in self.vocab:
                    self.vocab[k] = v
                    changed = True
            if changed:
                self._save()

    def note_local(self, text: str, done: bool, command_like: bool, now=None):
        """Dopo ogni comando del PC: se non è andato lo ricorda; se va entro 30 s da uno fallito, impara."""
        now = time.time() if now is None else now
        if not command_like:
            return []
        if not done:
            self.miss = (text, now)
            return []
        miss, self.miss = self.miss, None
        if not miss or now - miss[1] > MISS_S:
            return []
        return self.add(learn_pairs(miss[0], text), now)
