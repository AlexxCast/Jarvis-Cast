#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Gesti delle mani per Kestra OS: dai 21 punti di ogni mano (MediaPipe) agli eventi che muovono le finestre.

Logica pura, senza webcam né Windows, così si prova con i test (test_kestra_os.py).

Gesti (24/11/2026, richiesta di Alessio: "ingrandire e rimpicciolire video ecc. con le mani e spostarli"):
- indice alzato: il puntatore verde di Kestra segue il dito sullo schermo;
- pizzico (pollice + indice) e muovi: afferri la finestra sotto il puntatore e la sposti;
- due pizzichi in fretta: la finestra va a tutto schermo (o torna com'era);
- pizzico con tutte e due le mani: allontanale per ingrandire la finestra, avvicinale per rimpicciolirla;
- mano aperta ferma per un secondo: Kestra ascolta (come dire "Kestra");
- pugno chiuso fermo: la finestra sotto il puntatore si riduce a icona;
- mano aperta che scorre veloce a destra o a sinistra: passa alla finestra successiva/precedente.
La soglia del pizzico ha l'isteresi (si chiude sotto 0,33, si apre sopra 0,5 della grandezza della mano), così
la presa non salta per un tremolio.
"""

import math
import time

WRIST, THUMB_TIP, INDEX_MCP, INDEX_PIP, INDEX_TIP, MIDDLE_MCP = 0, 4, 5, 6, 8, 9
FINGERS = ((8, 6), (12, 10), (16, 14), (20, 18))  # (punta, falange) di indice, medio, anulare, mignolo

PINCH_ON, PINCH_OFF = 0.33, 0.5
PALM_HOLD_S, FIST_HOLD_S = 1.0, 0.7
GRAB_HOLD_S = 0.15     # pugno tenuto un attimo prima di prendere la finestra (niente prese per sbaglio)
RELEASE_HOLD_S = 0.25  # dopo il clic il puntatore resta fermo ancora un attimo
DOUBLE_PINCH_S = 0.45
SWIPE_SPEED = 1.6      # larghezze di schermo al secondo
# Puntatore fermo e preciso (Alessio, 24/11/2026: "la mano non corrisponde esattamente al cursore"): filtro One Euro,
# molto morbido quando la mano è quasi ferma (niente tremolio), pronto quando si muove veloce (niente ritardo).
EURO_MIN_CUTOFF, EURO_BETA, EURO_D_CUTOFF = 1.2, 6.0, 1.0
CLICK_BACK_S = 0.15    # il clic va dove era il puntatore poco prima di chiudere le dita (chiudendole la mano si sposta)
# Dal debug del portatile (Alessio, 25/11/2026): "chiudendo il pugno la nocca va sopra e il pallino scatta";
# "la selezione deve essere a voce, le mani per prendere, trascinare e allargare"; "deve riconoscere quando sono
# gesti voluti e non il gesticolare". Quindi:
ENGAGE_S = 0.45        # la mano comanda solo dopo essere stata alzata e tenuta quasi ferma un attimo
ENGAGE_STILL = 0.05    # quanto si può muovere in quell'attimo (frazione di schermo)
DISENGAGE_S = 0.6      # sparita (o giù) per così tanto: torna libera di gesticolare
GRAB_HOLD_S_VOLUTO = 0.35
# Selezione voluta (Alessio, 25/11/2026: "il pizzico si confonde; deve esserci gesto E stare fermo, tipo cliccare e
# tenere premuto, non solo stare fermo perché uno magari sta pensando"): punti col dito indice (si accende solo il
# contorno), poi pieghi l'indice come per premere un pulsante e tieni: l'anello si riempie e a 0,5 s seleziona
# (clic), se tieni fino a 1,2 s apre (doppio clic). Se ti muovi o apri la mano prima, non succede niente.
# Il pugno che parte dalla mano APERTA invece prende la finestra: la forma di prima dice cosa vuoi.
# Alessio 26/11 sera: "faccio così e si chiude, deve essere istantaneo" (era il clic che non andava). Resta "gesto +
# tenere" come chiesto il 25/11 (niente clic per sbaglio), ma la tenuta scende da 0,5 a 0,25 s e basta piegare
# l'indice (anche con le altre dita non chiuse del tutto). Tenendolo piegato ~1 s apre (doppio clic).
# Debug PC 27/11: "per far partire la selezione fai che devo stare fermo così sopra quello per mezzo secondo, un po' di
# più": la tenuta torna a 0,5 s (come dice anche la guida dei gesti) e per aprire 1,2 s. os_calib "tieni" la regola.
SELECT_HOLD_S = 0.5
OPEN_HOLD_S = 1.2
# Debug del portatile 26/11: "quando faccio così dovrebbe premere, ogni tanto lo fa ogni tanto no: deve essere
# proprio in linea la mano". Piegando l'indice la mano si sposta un po': si tollera di più.
PRESS_MOVE = 0.06      # quanto può muoversi la mano mentre premi (frazione di schermo), oltre si annulla
PRESS_GRACE_S = 0.25   # mentre premi, la mano può "sfarfallare" fuori dal pugno per così tanto senza annullare
# Rotellina "a joystick" (26/11: "voglio fare così e scorre piano piano, anche se faccio così piano piano; non è
# fluente, scatta"): alzate le due dita, il punto di partenza è lo zero. Mano un po' più su = scorre piano verso su,
# più su = più veloce; giù uguale. Tenendo la mano lì continua a scorrere, liscio, a ogni fotogramma.
SCROLL_ZERO = 0.025    # zona morta attorno al punto di partenza (frazione di schermo): lì non scorre
SCROLL_RATE = 45.0     # scatti al secondo per un'altezza di schermo oltre la zona morta (0,1 = ~3,4 scatti/s, lento)
SCROLL_MAX = 18.0      # scatti al secondo al massimo
SCROLL_STEP = 1 / 12   # si manda la rotellina a pezzetti di 1/12 di scatto (10 su 120): scorrimento liscio
# Debug PC 26/11 sera: "su, giù, destra, sinistra, come devo fare per andare in basso? è scomodissimo". La rotellina a
# joystick (spostare la mano dal punto di partenza e TENERLA lì) non si capiva. Ora, di base, con le due dita alzate
# la pagina scorre mentre muovi la mano e si ferma quando la mano si ferma: mano giù = vai giù, mano su = vai su,
# come prima. Per andare avanti a lungo: abbassi la mano, chiudi le dita, la rialzi e ripeti (come la rotellina).
# Il joystick resta con os_calib "scorri": "joystick".
SCROLL_DRAG_GAIN = 22.0  # scatti della rotellina per un'altezza di schermo di movimento della mano
SCROLL_GRACE_S = 0.3     # le due dita "sfarfallano" (mano inclinata): lo scorrimento non si interrompe per così poco
# Scatto veloce = pulizia (debug PC 26/11 sera: "se faccio così con la mano sulla cartella me lo deve chiudere, proprio
# chiudere. Scatto veloce. Significa pulizia"): mano aperta che parte sopra una finestra o una cartella e scatta di
# lato, veloce. Solo di lato: abbassare il braccio per riposare (movimento in giù) non chiude niente.
FLICK_SPEED = 2.4        # schermi al secondo
FLICK_DIST = 0.22        # quanto deve spostarsi in quell'attimo (frazione di schermo)
FLICK_WINDOW_S = 0.25
FLICK_COOLDOWN_S = 1.2
STABLE_S = 0.12        # una forma conta come "di prima" se è stata tenuta almeno così
RELEASE_GRACE_S = 0.12 # la presa si lascia solo se la mano resta aperta un attimo (il pugno che "tremola" non la fa cadere)
MARGIN = 0.15          # la parte centrale dell'inquadratura copre tutto lo schermo (si arriva ai bordi senza sforzo)


def _d(a, b) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _d3(a, b) -> float:
    """Distanza anche in profondità (z di MediaPipe) quando c'è. Debug del portatile 25/11 sera: puntando il dito
    verso lo schermo l'indice "si accorcia" nell'immagine e sembrava piegato, così stare fermi a puntare selezionava.
    Con la profondità un dito puntato verso la webcam resta lungo."""
    if len(a) > 2 and len(b) > 2:
        return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)
    return _d(a, b)


def hand_size(lm) -> float:
    return max(1e-4, _d(lm[WRIST], lm[MIDDLE_MCP]))


def pinch_ratio(lm) -> float:
    return _d(lm[THUMB_TIP], lm[INDEX_TIP]) / hand_size(lm)


def is_fist(lm) -> bool:
    """Pugno: medio, anulare e mignolo piegati e anche l'indice chiuso verso il palmo (nel pizzico l'indice resta fuori)."""
    w = lm[WRIST]
    curled = all(_d3(lm[tip], w) < _d3(lm[pip], w) for tip, pip in FINGERS[1:])
    return curled and _d3(lm[INDEX_TIP], w) < _d3(lm[INDEX_MCP], w) * 1.05


def fingers_up(lm) -> int:
    """Quante dita (escluso il pollice) sono distese: la punta è più lontana dal polso della sua falange."""
    w = lm[WRIST]
    return sum(1 for tip, pip in FINGERS if _d3(lm[tip], w) > _d3(lm[pip], w) * 1.12)


def two_up(lm) -> bool:
    """Indice e medio distesi, anulare e mignolo piegati (la "V"): scorre dentro la finestra. Debug PC 27/11: la V
    vera aveva spesso anulare e mignolo "mezzi su" (rapporto 1,0-1,12) e diventava "altro": basta che siano chiaramente
    meno distesi di indice e medio."""
    w = lm[WRIST]
    r = [_d3(lm[tip], w) / max(1e-6, _d3(lm[pip], w)) for tip, pip in FINGERS]
    if not (r[0] > 1.12 and r[1] > 1.12):
        return False
    top = min(r[0], r[1])
    return r[2] < 1.15 and r[3] < 1.15 and r[2] < top - 0.12 and r[3] < top - 0.12


def scroll_speed(off: float) -> float:
    """Scatti della rotellina al secondo per la mano spostata di off (frazione di schermo) dal punto di partenza."""
    a = abs(off) - SCROLL_ZERO
    if a <= 0:
        return 0.0
    return math.copysign(min(SCROLL_MAX, a * SCROLL_RATE), off)


DEFAULT_AREA = (MARGIN, MARGIN, 1 - MARGIN, 1 - MARGIN)


def to_screen(p, area=DEFAULT_AREA) -> tuple:
    """Punto della webcam (0..1, già specchiato) → punto dello schermo (0..1). area = (x0, y0, x1, y1) della webcam
    che copre tutto lo schermo: di base la parte centrale, oppure quella segnata con "calibra visione"."""
    x0, y0, x1, y1 = area
    f = lambda v, a, b: max(0.0, min(1.0, (v - a) / max(0.05, b - a)))
    return f(p[0], x0, x1), f(p[1], y0, y1)


def settings_from(calib: dict) -> dict:
    """Le regolazioni salvate da "calibra visione" (config os_calib) → parametri dei gesti, sempre in un intervallo sano."""
    c = calib if isinstance(calib, dict) else {}
    hand = "Left" if str(c.get("mano", "")).lower().startswith("sin") else "Right"
    try:
        x0, y0, x1, y1 = (float(v) for v in c.get("area") or DEFAULT_AREA)
        if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1 and x1 - x0 >= 0.15 and y1 - y0 >= 0.15):
            raise ValueError
        area = (x0, y0, x1, y1)
    except Exception:
        area = DEFAULT_AREA
    clamp = lambda v, lo, hi, d: max(lo, min(hi, float(v))) if isinstance(v, (int, float)) else d
    return {"dominant": hand, "area": area, "pinch_on": clamp(c.get("pizzico"), 0.2, 0.5, PINCH_ON),
            "min_cutoff": clamp(c.get("fluidita"), 0.4, 4.0, EURO_MIN_CUTOFF),
            # il pizzico che clicca e lo scorrimento a mano aperta si possono riaccendere, di base sono spenti
            "pinch_click": bool(c.get("clic_pizzico", False)), "swipe": bool(c.get("scorrimento", False)),
            "scroll_mode": "joystick" if str(c.get("scorri", "")).lower().startswith("joy") else "drag",
            "flick": c.get("scatto", True) is not False,
            "select_hold": clamp(c.get("tieni"), 0.2, 1.5, SELECT_HOLD_S)}


class Euro:
    """Filtro One Euro su un valore (Casiez 2012): taglio basso da fermi, alto in movimento."""

    def __init__(self, min_cutoff=None):
        self.x = self.dx = self.t = None
        self.min_cutoff = EURO_MIN_CUTOFF if min_cutoff is None else min_cutoff

    @staticmethod
    def _a(cutoff, dt):
        r = 2 * math.pi * cutoff * dt
        return r / (r + 1)

    def __call__(self, x, t):
        if self.x is None or t <= self.t:
            self.x, self.dx, self.t = x, 0.0, t
            return x
        dt = min(0.2, t - self.t)
        dx = (x - self.x) / dt
        self.dx += self._a(EURO_D_CUTOFF, dt) * (dx - self.dx)
        self.x += self._a(self.min_cutoff + EURO_BETA * abs(self.dx), dt) * (x - self.x)
        self.t = t
        return self.x


class Hand:
    def __init__(self, min_cutoff=None):
        self.pinch = False
        self.pos = None          # puntatore morbido sullo schermo (0..1)
        self.shape = None        # 'palm' | 'fist' | 'point' | None
        self.shape_since = 0.0
        self.fired = False       # il gesto tenuto fermo è già partito
        self.hist = []           # (t, x) per lo scorrimento
        self.trail = []          # (t, pos) dell'ultimo istante, per il punto del clic
        self.fx, self.fy = Euro(min_cutoff), Euro(min_cutoff)
        self.prev_shape = None
        self.frozen = None       # punto del clic, fermato quando le dita si chiudono
        self.frozen_until = 0.0
        self.no_click = False    # pizzico usato per lo zoom
        self.grabbing = False    # pugno: finestra presa
        self.offset = None       # nocca - polso a mano aperta: il puntatore non salta quando la mano si chiude
        self.engaged = False     # mano alzata apposta per comandare (non gesticolare)
        self.calm = []           # (t, pos) per capire se è ferma
        self.last_seen = 0.0
        self.stable = None       # ultima forma tenuta almeno STABLE_S (palm, point, ...)
        self.origin = None       # forma stabile prima del pugno: 'point' = premi (selezione), altrimenti presa
        self.press = None        # {"t0", "pos", "stage"} indice piegato per selezionare
        self.open_since = None   # da quando la mano è aperta durante una presa


class Gestures:
    """feed(mani, t) → lista di eventi (dict con 'type'). mani = [{'lm': [(x,y),…21], 'side': 'Left'|'Right'}].

    Mano dominante (Alessio, 24/11/2026: "se impostato per mancino o destrorso, la mano dominante controlla il cursore,
    l'altra serve solo per ingrandire o azioni specifiche"): cursore, clic, prendi e sposta, pugno solo dalla mano
    dominante; l'altra fa lo zoom insieme a lei (due pizzichi) e lo scorrimento fra le finestre."""

    def __init__(self, settings: dict = None):
        self.configure(settings or {})
        self.hands = {}
        self.last_pinch_end = -9.0
        self.zoom0 = None
        self.zooming = False
        self.last_swipe = -9.0
        self.last_flick = -9.0

    def configure(self, settings: dict) -> None:
        self.dominant = settings.get("dominant", "Right")
        self.area = settings.get("area", DEFAULT_AREA)
        self.pinch_on = settings.get("pinch_on", PINCH_ON)
        self.pinch_off = max(self.pinch_on + 0.1, PINCH_OFF)
        self.min_cutoff = settings.get("min_cutoff", EURO_MIN_CUTOFF)
        self.pinch_click = settings.get("pinch_click", False)
        self.swipe_on = settings.get("swipe", False)
        self.engage_s = settings.get("engage_s", ENGAGE_S)
        self.grab_hold = settings.get("grab_hold", GRAB_HOLD_S_VOLUTO)
        self.press_select = settings.get("press_select", True)
        self.select_hold = settings.get("select_hold", SELECT_HOLD_S)
        self.open_hold = max(self.select_hold + 0.3, settings.get("open_hold", OPEN_HOLD_S))
        self.release_grace = settings.get("release_grace", RELEASE_GRACE_S)
        self.scroll_mode = settings.get("scroll_mode", "drag")
        self.flick_on = settings.get("flick", True)
        for st in getattr(self, "hands", {}).values():
            st.fx.min_cutoff = st.fy.min_cutoff = self.min_cutoff

    def is_dominant(self, key: str) -> bool:
        return not self.dominant or str(key).startswith(self.dominant) or str(key).startswith("h")

    def _shape(self, lm) -> str:
        n = fingers_up(lm)
        if pinch_ratio(lm) < self.pinch_on:
            return "pinch"
        if n >= 4:
            return "palm"
        if n == 0:
            # Debug 26/11: "mi prende il pugno chiuso troppo spesso, anche se non è chiuso". Una mano rilassata o
            # mezza chiusa non ha dita distese ma non è un pugno: il pugno lo decide solo is_fist.
            return "fist" if is_fist(lm) else "other"
        if n == 1 and _d3(lm[INDEX_TIP], lm[WRIST]) > _d3(lm[INDEX_PIP], lm[WRIST]) * 1.12:
            return "point"
        if n == 2 and two_up(lm):
            return "two"
        return "other"

    def feed(self, hands: list, t: float = None) -> list:
        """Gesti separati (Alessio, 24/11/2026: "pizzicando il cursore si sposta e il clic non sempre parte:
        disaccoppia il pizzico dal cliccare e dallo spostare le finestre"):
        - pizzico (pollice + indice) e lascia = SOLO clic, nel punto dove era il puntatore quando le dita si sono
          chiuse; mentre pizzichi il puntatore resta fermo, e un attimo dopo aver lasciato pure;
        - pugno chiuso e muovi = prendi e sposta la finestra sotto il puntatore; mano aperta = la lasci;
        - due mani che pizzicano = zoom; mano aperta veloce = finestra dopo / prima."""
        t = time.time() if t is None else t
        ev = []
        seen = set()
        for i, h in enumerate(hands[:2]):
            lm = h.get("lm") or []
            if len(lm) < 21:
                continue
            key = h.get("side") or f"h{i}"
            if key in seen:
                key = f"{key}{i}"
            seen.add(key)
            st = self.hands.setdefault(key, Hand(self.min_cutoff))
            if t - st.last_seen > DISENGAGE_S:
                st.engaged, st.calm = False, []
            st.last_seen = t
            fist = is_fist(lm)
            # puntatore: la nocca dell'indice, filtrata (One Euro). Chiudendo la mano (pugno, pizzico) la nocca sale:
            # allora si usa il polso, che resta fermo, più la distanza nocca-polso misurata a mano aperta.
            w, k = lm[WRIST], lm[INDEX_MCP]
            closing = fist or pinch_ratio(lm) < self.pinch_off
            if not closing:
                st.offset = (k[0] - w[0], k[1] - w[1])
            anchor = (w[0] + st.offset[0], w[1] + st.offset[1]) if (closing and st.offset) else k
            raw = to_screen(anchor, self.area)
            st.pos = (st.fx(raw[0], t), st.fy(raw[1], t))
            st.trail = [(ht, hp) for ht, hp in st.trail if t - ht < 0.4] + [(t, st.pos)]
            # mano voluta: alzata e quasi ferma per un attimo (chi gesticola parlando non la tiene ferma)
            st.calm = [(ht, hp) for ht, hp in st.calm if t - ht <= self.engage_s] + [(t, st.pos)]
            if not st.engaged:
                span = st.calm[-1][0] - st.calm[0][0]
                xs, ys = [p[0] for _, p in st.calm], [p[1] for _, p in st.calm]
                if span >= self.engage_s * 0.9 and max(xs) - min(xs) < ENGAGE_STILL and max(ys) - min(ys) < ENGAGE_STILL:
                    st.engaged = True
            r = pinch_ratio(lm)
            was = st.pinch
            # indice piegato (la punta non è più lontana dal polso della falange): basta questo per premere, anche
            # se medio, anulare e mignolo non sono chiusi del tutto (debug 26/11: "ogni tanto lo fa, ogni tanto no")
            st.index_down = _d3(lm[INDEX_TIP], lm[WRIST]) < _d3(lm[INDEX_PIP], lm[WRIST]) * 1.05
            # Debug PC 27/11 ("vedete, lo prendo come pugno"): piegando l'indice per selezionare il pollice ci va
            # sopra e sembrava un pizzico; poi dal "pizzico" al pugno la forma di prima non era più "punta" e la
            # selezione diventava una presa. Con l'indice piegato non è mai un pizzico: è la pressione.
            st.pinch = not fist and not st.index_down and (r < self.pinch_on if not was else r < self.pinch_off)
            shape = "pinch" if st.pinch else "fist" if fist else self._shape(lm)
            if shape == "pinch" and not st.pinch:
                shape = "other"  # _shape vede il pizzico, ma con l'indice piegato è una pressione
            st.open_hand = not fist and fingers_up(lm) >= 3
            if shape == "two":
                st.two_seen = t
            if shape != st.shape:
                # il pizzico è di passaggio come pugno e "altro": non cancella la forma di prima (punta / mano aperta)
                if st.shape and st.shape not in ("fist", "other", "pinch") and t - st.shape_since >= STABLE_S:
                    st.stable = st.shape  # la forma appena lasciata era tenuta: conta come "di prima"
                if shape in ("fist", "other") and st.shape not in ("fist", "other"):
                    st.origin = st.stable
                st.prev_shape, st.shape, st.shape_since, st.fired = st.shape, shape, t, False
            st.hist = [(ht, hx) for ht, hx in st.hist if t - ht < 0.35] + [(t, st.pos[0])]
            if st.pinch and not was:  # dita chiuse: il punto del clic è dove era il puntatore poco prima
                st.frozen = next((hp for ht, hp in st.trail if ht >= t - CLICK_BACK_S), st.pos)
            if was and not st.pinch:
                st.frozen_until = t + RELEASE_HOLD_S  # aprendo le dita la mano si sposta: il puntatore aspetta
        for key in list(self.hands):
            if key not in seen and t - self.hands[key].last_seen > DISENGAGE_S:
                st = self.hands.pop(key)
                if self.is_dominant(key) and getattr(st, "grabbing", False):
                    ev.append({"type": "grab_end", "hand": key})
        # zoom: tutte e due le mani chiuse (pizzico o pugno) e alzate apposta; allargale o avvicinale
        pinching = [k for k, s in self.hands.items() if k in seen and (s.pinch or s.shape == "fist") and s.engaged]
        # due mani che pizzicano: zoom della finestra (la distanza fra le mani fa la scala)
        if len(pinching) == 2:
            a, b = (self.hands[k].pos for k in pinching)
            dist = max(0.02, _d(a, b))
            mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            if not self.zooming:
                self.zooming, self.zoom0 = True, dist
                for st in self.hands.values():
                    st.no_click = True  # il pizzico usato per lo zoom non diventa un clic
                ev.append({"type": "zoom_start", "x": mid[0], "y": mid[1]})
            else:
                ev.append({"type": "zoom", "scale": dist / self.zoom0, "x": mid[0], "y": mid[1]})
        elif self.zooming:
            self.zooming = False
            ev.append({"type": "zoom_end"})
        primary = next((k for k in self.hands if self.is_dominant(k) and k in seen and self.hands[k].engaged), None)
        if primary is not None:
            st = self.hands[primary]
            frozen = getattr(st, "frozen", None)
            hold = frozen and (st.pinch or t < getattr(st, "frozen_until", 0))
            x, y = frozen if hold else st.pos
            if st.press and st.press.get("stage", 0) >= 0:
                x, y, hold = st.press["pos"][0], st.press["pos"][1], True  # mentre premi il puntatore resta fermo
            elif getattr(st, "scroll_at", None) is not None:
                x, y, hold = st.scroll_at[0], st.scroll_at[1], True  # rotellina: il puntatore non si muove
            ev.insert(0, {"type": "cursor", "x": x, "y": y, "pinch": st.pinch, "shape": st.shape, "hand": primary,
                          "held": bool(hold)})
        for key, st in self.hands.items():
            if key not in seen or not st.engaged:
                continue
            if not self.is_dominant(key):
                if not self.zooming and self.swipe_on:
                    self._swipe(st, key, t, ev)  # l'altra mano: solo lo scorrimento fra le finestre
                continue
            # clic col pizzico (spento di base: si seleziona a voce, "seleziona quello")
            if not st.pinch and st.shape_since == t and st.prev_shape == "pinch":
                if self.pinch_click and not getattr(st, "no_click", False) and not self.zooming:
                    x, y = getattr(st, "frozen", None) or st.pos
                    ev.append({"type": "click", "x": x, "y": y, "hand": key})
                st.no_click = False
            if self.zooming:
                continue
            grabbing = getattr(st, "grabbing", False)
            # Due dita (indice e medio) alzate = rotellina del mouse (Alessio 25/11 sera: "lo scorrimento deve
            # funzionare come la rotellina"): il puntatore resta fermo dove hai alzato le due dita, la mano su = su,
            # giù = giù, a piccoli scatti morbidi (un quarto di scatto della rotellina alla volta). Una zona morta
            # ferma il tremolio: tenendo la mano ferma non scorre.
            scrolling = getattr(st, "scroll_at", None) is not None
            # Debug PC 27/11: "la mano può essere anche così o così, deve essere sempre riconosciuta": partito lo
            # scorrimento con la V, continua anche se la mano si apre o le dita cambiano (mano aperta, tre dita).
            # Finisce con pugno, pizzico, dito puntato o mano sparita.
            keep_scroll = scrolling and self.scroll_mode == "drag" and st.shape in ("palm", "other") and not st.index_down
            if scrolling and not keep_scroll and st.shape != "two" and st.shape not in ("fist", "pinch") and not grabbing \
                    and t - getattr(st, "two_seen", -9.0) < SCROLL_GRACE_S:
                continue  # le due dita sfarfallano un attimo: si resta nello scorrimento, fermo
            if (st.shape == "two" or keep_scroll) and not grabbing and st.press is None and self.scroll_mode == "drag":
                if t - st.shape_since >= STABLE_S or scrolling:
                    if not scrolling:
                        st.scroll_at = st.trail[0][1] if st.trail else st.pos
                        st.scroll_ref = st.pos[1]
                        st.scroll_acc = 0.0
                    # mano giù = rotellina giù (negativo), mano su = rotellina su
                    want = (st.scroll_ref - st.pos[1]) * SCROLL_DRAG_GAIN
                    n = int(want / SCROLL_STEP)
                    if n:
                        st.scroll_ref -= n * SCROLL_STEP / SCROLL_DRAG_GAIN
                        x, y = st.scroll_at
                        ev.append({"type": "scroll", "notches": round(n * SCROLL_STEP, 4), "x": x, "y": y, "hand": key,
                                   "mode": "drag"})
                continue
            if st.shape == "two" and not grabbing and st.press is None:
                if t - st.shape_since >= STABLE_S:
                    if getattr(st, "scroll_at", None) is None:
                        st.scroll_at = st.trail[0][1] if st.trail else st.pos
                        st.scroll_zero = st.pos[1]  # dove hai alzato le due dita = fermo
                        st.scroll_t = t
                    dt = min(0.2, max(0.0, t - (getattr(st, "scroll_t", None) or t)))
                    st.scroll_t = t
                    off = st.scroll_zero - st.pos[1]  # mano più su del punto di partenza = positivo = su
                    speed = scroll_speed(off)
                    st.scroll_acc = getattr(st, "scroll_acc", 0.0) + speed * dt
                    n = int(st.scroll_acc / SCROLL_STEP)
                    if n:
                        st.scroll_acc -= n * SCROLL_STEP
                        x, y = st.scroll_at
                        ev.append({"type": "scroll", "notches": round(n * SCROLL_STEP, 4), "x": x, "y": y, "hand": key,
                                   "speed": round(speed, 2)})
                continue
            if getattr(st, "scroll_at", None) is not None:
                st.scroll_end_t = t  # appena finito di scorrere: la mano che si riapre non è uno "scatto"
            st.scroll_at = None
            st.scroll_y, st.scroll_acc = None, 0.0
            # indice piegato dopo aver puntato: premi e tieni per selezionare (mai una presa)
            if self.press_select and not grabbing and self._press(st, key, t, ev):
                continue
            # pugno partito dalla mano aperta: prendi e sposta
            if st.shape == "fist" and not grabbing and st.origin != "point" and t - st.shape_since >= self.grab_hold:
                st.grabbing, st.open_since = True, None
                ev.append({"type": "grab_start", "x": st.pos[0], "y": st.pos[1], "hand": key})
            elif grabbing and st.shape == "fist":
                st.open_since = None
                ev.append({"type": "grab_move", "x": st.pos[0], "y": st.pos[1], "hand": key})
            elif grabbing:
                # si lascia solo con la mano aperta per un attimo: un fotogramma storto non fa cadere la finestra
                st.open_since = st.open_since if st.open_since is not None else t
                if t - st.open_since >= self.release_grace or st.shape == "palm" and t - st.open_since >= self.release_grace / 2:
                    st.grabbing = False
                    st.grab_end_t = t  # la finestra lanciata non è anche uno "scatto"
                    vx, vy = self._velocity(st, t)
                    ev.append({"type": "grab_end", "hand": key, "vx": vx, "vy": vy})
                else:
                    ev.append({"type": "grab_move", "x": st.pos[0], "y": st.pos[1], "hand": key})
            if self.swipe_on:
                self._swipe(st, key, t, ev)
            elif self.flick_on and not st.grabbing and st.press is None:
                self._flick(st, key, t, ev)
        return ev

    def _flick(self, st, key, t, ev) -> None:
        """Scatto veloce di lato a mano aperta: chiude quello che c'era sotto la mano quando è partita."""
        if not getattr(st, "open_hand", False) or t - self.last_flick < FLICK_COOLDOWN_S \
                or t - getattr(st, "grab_end_t", -9.0) < 0.8 or t - getattr(st, "scroll_end_t", -9.0) < 0.8:
            return
        pts = [(ht, hp) for ht, hp in st.trail if t - ht <= FLICK_WINDOW_S]
        if len(pts) < 3:
            return
        (t0, a), (t1, b) = pts[0], pts[-1]
        dx, dy = b[0] - a[0], b[1] - a[1]
        if t1 - t0 < 0.06 or abs(dx) < FLICK_DIST or abs(dx) < 1.5 * abs(dy) or abs(dx) / (t1 - t0) < FLICK_SPEED:
            return
        self.last_flick = t
        st.fired = True
        ev.append({"type": "flick", "x": a[0], "y": a[1], "dir": "right" if dx > 0 else "left", "hand": key})

    def _press(self, st, key, t, ev) -> bool:
        """Selezione: indice piegato partendo dal dito puntato, tenuto fermo. True = la mano è occupata a premere."""
        folded = st.shape in ("fist", "other", "pinch") and getattr(st, "index_down", st.shape == "fist")
        if st.press is None:
            if folded and st.origin == "point":
                pos = next((hp for ht, hp in st.trail if ht >= st.shape_since - CLICK_BACK_S), st.pos)
                st.press = {"t0": st.shape_since, "pos": pos, "stage": 0}
                ev.append({"type": "press", "x": pos[0], "y": pos[1], "progress": 0.0, "hand": key})
                return True
            return False
        p = st.press
        if not folded:
            # un fotogramma in cui il pugno "sfarfalla" non annulla la pressione (debug 25/11 sera: "non sempre va")
            if t - st.shape_since < PRESS_GRACE_S and p["stage"] >= 0:
                return True
            st.press = None
            st.origin = st.stable
            ev.append({"type": "press_end" if p["stage"] else "press_cancel", "hand": key})
            return True
        if _d(st.pos, p["pos"]) > PRESS_MOVE and p["stage"] == 0:
            # ti sei mosso: non era un clic. Resta così finché non riapri la mano
            p["stage"] = -1
            ev.append({"type": "press_cancel", "hand": key})
            return True
        if p["stage"] < 0:
            return True
        held = t - p["t0"]
        x, y = p["pos"]
        ev.append({"type": "press", "x": x, "y": y, "hand": key,
                   "progress": min(1.0, held / self.open_hold) if p["stage"] else min(1.0, held / self.select_hold),
                   "stage": p["stage"]})
        if p["stage"] == 0 and held >= self.select_hold:
            p["stage"] = 1
            ev.append({"type": "click", "x": x, "y": y, "hand": key, "how": "premi"})
        elif p["stage"] == 1 and held >= self.open_hold:
            p["stage"] = 2
            ev.append({"type": "click", "x": x, "y": y, "hand": key, "how": "apri", "double": True})
        return True

    @staticmethod
    def _velocity(st, t) -> tuple:
        """Velocità della mano negli ultimi 0,12 s (schermi al secondo): serve per lanciare la finestra."""
        pts = [(ht, hp) for ht, hp in st.trail if t - ht <= 0.12]
        if len(pts) < 2 or pts[-1][0] - pts[0][0] < 0.03:
            return 0.0, 0.0
        (t0, a), (t1, b) = pts[0], pts[-1]
        return (b[0] - a[0]) / (t1 - t0), (b[1] - a[1]) / (t1 - t0)

    def _swipe(self, st, key, t, ev) -> None:
        """Scorrimento veloce a mano aperta: finestra dopo / prima."""
        if st.shape == "palm" and len(st.hist) >= 3 and t - self.last_swipe > 0.8:
            (t0, x0), (t1, x1) = st.hist[0], st.hist[-1]
            if t1 - t0 > 0.08 and abs(x1 - x0) / (t1 - t0) > SWIPE_SPEED and abs(x1 - x0) > 0.25:
                self.last_swipe = t
                st.fired = True
                ev.append({"type": "swipe", "dir": "right" if x1 > x0 else "left", "hand": key})

    @staticmethod
    def _still(st) -> bool:
        xs = [x for _, x in st.hist]
        return not xs or max(xs) - min(xs) < 0.06


class Magnet:
    """Il puntatore si aggancia a icone e pulsanti vicini (Alessio, 24/11/2026: "il cursore quando tocca un oggetto,
    un'icona o il bordo della finestra si aggancia, così non glitcha").

    targets = [(x, y, w, h)] in frazioni dello schermo. Entrando a meno di PAD da un oggetto piccolo il puntatore va al
    suo centro e ci resta finché la mano non esce di un margine più largo (isteresi: niente saltelli sul bordo)."""

    PAD, KEEP, MAX = 0.012, 0.028, 0.16

    def __init__(self):
        self.targets = []
        self.cur = None

    def set_targets(self, rects) -> None:
        out = []
        for r in rects or []:
            try:
                x, y, w, h = (float(v) for v in r[:4])
            except Exception:
                continue
            if 0 < w <= self.MAX and 0 < h <= self.MAX:
                out.append((x, y, w, h))
        self.targets = out[:400]
        if self.cur not in self.targets:
            self.cur = None

    @staticmethod
    def _inside(p, r, pad) -> bool:
        x, y, w, h = r
        return x - pad <= p[0] <= x + w + pad and y - pad <= p[1] <= y + h + pad

    def __call__(self, p) -> tuple:
        if self.cur and self._inside(p, self.cur, self.KEEP):
            x, y, w, h = self.cur
            return x + w / 2, y + h / 2
        self.cur = None
        best, dist = None, 9.0
        for r in self.targets:
            if self._inside(p, r, self.PAD):
                d = _d(p, (r[0] + r[2] / 2, r[1] + r[3] / 2))
                if d < dist:
                    best, dist = r, d
        if not best:
            return p
        self.cur = best
        return best[0] + best[2] / 2, best[1] + best[3] / 2
