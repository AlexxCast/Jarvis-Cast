#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Kestra OS impara cosa ti serve e riorganizza lo schermo (26/11/2026, "Viola Lab").

Alessio: "deve essere modulare a piacere cosa mettere e adattabile: Kestra piano piano deve capire cosa mi serve e
riconfigurare la formazione oltre le richieste dirette".

Come funziona (tutto sul PC, nessun modello, zero token):
- Kestra OS annota cosa fai: app aperte (con la loro cartella), widget che tocchi, finestrelle della barra che apri.
- Ogni tanto `suggest` guarda gli ultimi 14 giorni:
  * se un'abitudine si ripete almeno 3 giorni diversi alla stessa ora (±1 ora) e il widget che la serve non c'è,
    propone di aggiungerlo ("di solito a quest'ora apri Joytify: metto il widget Musica?");
  * se un widget sta sullo schermo da 14 giorni e non l'hai mai toccato, propone di toglierlo.
- Rispondi Sì, No o "Sempre da sola" (da lì in poi le applica da sola e te lo dice). Un No vale 30 giorni.

Funzioni pure (senza file né orologio) provate in test_kestra_os.py; il file è desktop/os_abitudini.json.
"""

import json
import time
from pathlib import Path

DAY = 86400
WINDOW_DAYS = 14
MIN_DAYS = 3
NO_DAYS = 30
CORE = {"app", "kestra"}   # non si propone mai di toglierli

# Widget che Kestra OS sa mostrare: id → (titolo, descrizione). L'ordine è quello della galleria.
WIDGETS = {
    "app": ("App", "le tue cartelle"),
    "oggi": ("Oggi", "calorie e macro"),
    "agenda": ("Agenda", "prossimi impegni"),
    "spesa": ("Spesa", "la lista"),
    "musica": ("Musica", "play, avanti, volume"),
    "meteo": ("Meteo", "adesso e oggi"),
    "notizie": ("Notizie", "i fatti del giorno, video brevi"),
    "finestre": ("Finestre aperte", "passa da una all'altra"),
    "gesti": ("Gesti", "mani e webcam"),
    "sistema": ("Sistema", "CPU, RAM, batteria"),
}
DEFAULT_LAYOUT = {"L": ["app", "oggi"], "R": ["agenda", "finestre", "gesti"]}


def widget_for(ev: dict):
    """Quale widget serve a un'azione annotata (None = nessuno)."""
    k, v, f = ev.get("k"), str(ev.get("v") or "").lower(), str(ev.get("f") or "").lower()
    if k == "widget":
        return v if v in WIDGETS else None
    if k == "panel" and v == "audio":
        return "musica"
    if k == "app":
        if "musica" in f or any(w in v for w in ("joytify", "spotify", "music", "musica", "vlc", "deezer", "tidal")):
            return "musica"
        if any(w in v for w in ("meteo", "weather", "tempo")):
            return "meteo"
        if any(w in v for w in ("calendar", "calendario", "outlook", "agenda")):
            return "agenda"
        if any(w in v for w in ("task manager", "gestione attività", "monitoraggio risorse")):
            return "sistema"
    return None


def _minute_of_day(ts: float) -> int:
    t = time.localtime(ts)
    return t.tm_hour * 60 + t.tm_min


def _near(a: int, b: int, span=60) -> bool:
    d = abs(a - b)
    return min(d, 1440 - d) <= span


def normalize(layout) -> dict:
    """Disposizione valida: due colonne, solo widget conosciuti, niente doppioni."""
    out, seen = {"L": [], "R": []}, set()
    src = layout if isinstance(layout, dict) else {}
    for col in ("L", "R"):
        for w in src.get(col) or []:
            if w in WIDGETS and w not in seen:
                seen.add(w)
                out[col].append(w)
    if not seen:
        return {"L": list(DEFAULT_LAYOUT["L"]), "R": list(DEFAULT_LAYOUT["R"])}
    return out


def suggest(data: dict, layout: dict, now: float):
    """La proposta più utile adesso, o None. data = contenuto di os_abitudini.json."""
    layout = normalize(layout)
    present = set(layout["L"]) | set(layout["R"])
    events = [e for e in (data.get("events") or []) if now - float(e.get("t", 0)) <= WINDOW_DAYS * DAY]
    noes = data.get("no") or {}
    since = data.get("since") or {}

    def refused(key):
        return now - float(noes.get(key, 0)) < NO_DAYS * DAY

    # 1) abitudine a quest'ora → aggiungi il widget che la serve
    mod = _minute_of_day(now)
    days = {}
    for e in events:
        w = widget_for(e)
        if not w or w in present or e.get("k") == "widget":
            continue
        if _near(_minute_of_day(float(e["t"])), mod):
            days.setdefault(w, set()).add(time.strftime("%Y-%m-%d", time.localtime(float(e["t"]))))
    best = sorted(((len(d), w) for w, d in days.items() if len(d) >= MIN_DAYS and not refused("add:" + w)), reverse=True)
    if best:
        n, w = best[0]
        col = "L" if len(layout["L"]) < len(layout["R"]) else "R"
        what = next((e for e in reversed(events) if widget_for(e) == w and e.get("k") == "app"), None)
        why = f"di solito a quest'ora apri {what['v']}" if what else "a quest'ora ti serve spesso"
        return {"id": "add:" + w, "op": "add", "widget": w, "col": col,
                "text": f"Ho notato che {why} ({n} giorni nelle ultime due settimane). Metto il widget {WIDGETS[w][0]}?"}

    # 2) widget mai toccato da 14 giorni → toglilo
    used = {e.get("v") for e in events if e.get("k") == "widget"}
    for col in ("R", "L"):
        for w in layout[col]:
            if w in CORE or w in used or refused("remove:" + w):
                continue
            if now - float(since.get(w, now)) >= WINDOW_DAYS * DAY:
                return {"id": "remove:" + w, "op": "remove", "widget": w, "col": col,
                        "text": f"Il widget {WIDGETS[w][0]} è lì da due settimane e non l'hai mai usato. Lo tolgo per lasciare spazio?"}
    return None


def apply(layout: dict, prop: dict) -> dict:
    layout = normalize(layout)
    w = prop.get("widget")
    if w not in WIDGETS:
        return layout
    for col in ("L", "R"):
        layout[col] = [x for x in layout[col] if x != w]
    if prop.get("op") == "add":
        col = prop.get("col") if prop.get("col") in ("L", "R") else "R"
        layout[col].insert(0 if col == "R" else len(layout[col]), w)
    return layout


def track_since(data: dict, layout: dict, now: float) -> dict:
    """Da quando ogni widget è sullo schermo (per sapere se è "lì da due settimane")."""
    since = {k: v for k, v in (data.get("since") or {}).items()}
    present = set(normalize(layout)["L"]) | set(normalize(layout)["R"])
    for w in present:
        since.setdefault(w, now)
    for w in list(since):
        if w not in present:
            since.pop(w)
    return {**data, "since": since}


class Store:
    """Il file delle abitudini (desktop/os_abitudini.json): eventi degli ultimi 30 giorni, no, date dei widget."""

    def __init__(self, path: Path):
        self.path = Path(path)
        try:
            self.data = json.loads(self.path.read_text(encoding="utf-8"))
        except Exception:
            self.data = {}

    def save(self):
        cut = time.time() - 30 * DAY
        self.data["events"] = [e for e in self.data.get("events") or [] if float(e.get("t", 0)) >= cut][-3000:]
        try:
            self.path.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass

    def add(self, kind: str, value: str, folder: str = ""):
        ev = {"t": time.time(), "k": kind, "v": str(value)[:80]}
        if folder:
            ev["f"] = str(folder)[:40]
        self.data.setdefault("events", []).append(ev)
        self.save()

    def refuse(self, pid: str):
        self.data.setdefault("no", {})[pid] = time.time()
        self.save()
