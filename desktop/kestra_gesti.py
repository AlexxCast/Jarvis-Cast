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

WRIST, THUMB_TIP, INDEX_PIP, INDEX_TIP, MIDDLE_MCP = 0, 4, 6, 8, 9
FINGERS = ((8, 6), (12, 10), (16, 14), (20, 18))  # (punta, falange) di indice, medio, anulare, mignolo

PINCH_ON, PINCH_OFF = 0.33, 0.5
PALM_HOLD_S, FIST_HOLD_S = 1.0, 0.7
DOUBLE_PINCH_S = 0.45
SWIPE_SPEED = 1.6      # larghezze di schermo al secondo
SMOOTH = 0.45          # 0 = fermo, 1 = nessuna morbidezza
MARGIN = 0.15          # la parte centrale dell'inquadratura copre tutto lo schermo (si arriva ai bordi senza sforzo)


def _d(a, b) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def hand_size(lm) -> float:
    return max(1e-4, _d(lm[WRIST], lm[MIDDLE_MCP]))


def pinch_ratio(lm) -> float:
    return _d(lm[THUMB_TIP], lm[INDEX_TIP]) / hand_size(lm)


def fingers_up(lm) -> int:
    """Quante dita (escluso il pollice) sono distese: la punta è più lontana dal polso della sua falange."""
    w = lm[WRIST]
    return sum(1 for tip, pip in FINGERS if _d(lm[tip], w) > _d(lm[pip], w) * 1.12)


def to_screen(p) -> tuple:
    """Punto della webcam (0..1, già specchiato) → punto dello schermo (0..1)."""
    f = lambda v: max(0.0, min(1.0, (v - MARGIN) / (1 - 2 * MARGIN)))
    return f(p[0]), f(p[1])


class Hand:
    def __init__(self):
        self.pinch = False
        self.pos = None          # puntatore morbido sullo schermo (0..1)
        self.shape = None        # 'palm' | 'fist' | 'point' | None
        self.shape_since = 0.0
        self.fired = False       # il gesto tenuto fermo è già partito
        self.hist = []           # (t, x) per lo scorrimento


class Gestures:
    """feed(mani, t) → lista di eventi (dict con 'type'). mani = [{'lm': [(x,y),…21], 'side': 'Left'|'Right'}]."""

    def __init__(self):
        self.hands = {}
        self.last_pinch_end = -9.0
        self.zoom0 = None
        self.zooming = False
        self.last_swipe = -9.0

    def _shape(self, lm) -> str:
        n = fingers_up(lm)
        if pinch_ratio(lm) < PINCH_ON:
            return "pinch"
        if n >= 4:
            return "palm"
        if n == 0:
            return "fist"
        if n == 1 and _d(lm[INDEX_TIP], lm[WRIST]) > _d(lm[INDEX_PIP], lm[WRIST]) * 1.12:
            return "point"
        return "other"

    def feed(self, hands: list, t: float = None) -> list:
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
            st = self.hands.setdefault(key, Hand())
            # puntatore: fra pollice e indice durante il pizzico (non salta quando le dita si chiudono), indice se no
            raw = to_screen(((lm[THUMB_TIP][0] + lm[INDEX_TIP][0]) / 2, (lm[THUMB_TIP][1] + lm[INDEX_TIP][1]) / 2)
                            if st.pinch else lm[INDEX_TIP])
            if st.pos is None:
                st.pos = raw
            else:
                st.pos = (st.pos[0] + (raw[0] - st.pos[0]) * SMOOTH, st.pos[1] + (raw[1] - st.pos[1]) * SMOOTH)
            r = pinch_ratio(lm)
            was = st.pinch
            st.pinch = r < PINCH_ON if not was else r < PINCH_OFF
            shape = "pinch" if st.pinch else self._shape(lm)
            if shape != st.shape:
                st.shape, st.shape_since, st.fired = shape, t, False
            st.hist = [(ht, hx) for ht, hx in st.hist if t - ht < 0.35] + [(t, st.pos[0])]
            if st.pinch and not was:
                st.grab = st.pos
            elif was and not st.pinch:
                st.grab = None
        for key in list(self.hands):
            if key not in seen:
                st = self.hands.pop(key)
                if st.pinch and not self.zooming:
                    ev.append({"type": "pinch_end", "hand": key})
        pinching = [k for k, s in self.hands.items() if s.pinch]
        # due mani che pizzicano: zoom della finestra (la distanza fra le mani fa la scala)
        if len(pinching) == 2:
            a, b = (self.hands[k].pos for k in pinching)
            dist = max(0.02, _d(a, b))
            mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            if not self.zooming:
                self.zooming, self.zoom0 = True, dist
                ev.append({"type": "zoom_start", "x": mid[0], "y": mid[1]})
            else:
                ev.append({"type": "zoom", "scale": dist / self.zoom0, "x": mid[0], "y": mid[1]})
        elif self.zooming:
            self.zooming = False
            ev.append({"type": "zoom_end"})
            for st in self.hands.values():  # la mano che resta chiusa non trascina di colpo la finestra
                st.ignore = st.pinch
                st._was_pinch = st.pinch
        primary = None
        for key, st in self.hands.items():
            if primary is None or (st.pinch and not self.hands[primary].pinch):
                primary = key
        if primary is not None:
            st = self.hands[primary]
            ev.insert(0, {"type": "cursor", "x": st.pos[0], "y": st.pos[1], "pinch": st.pinch, "shape": st.shape, "hand": primary})
        if not self.zooming:
            for key, st in self.hands.items():
                ignore = getattr(st, "ignore", False)
                if st.pinch and st.shape_since == t and not ignore:
                    double = t - self.last_pinch_end < DOUBLE_PINCH_S
                    ev.append({"type": "double_pinch" if double else "pinch_start", "x": st.pos[0], "y": st.pos[1], "hand": key})
                elif st.pinch and not ignore:
                    ev.append({"type": "pinch_move", "x": st.pos[0], "y": st.pos[1], "hand": key})
                elif not st.pinch and st.shape_since == t and getattr(st, "_was_pinch", False):
                    if not ignore:
                        ev.append({"type": "pinch_end", "hand": key})
                        self.last_pinch_end = t
                    st.ignore = False
                st._was_pinch = st.pinch
                # gesti tenuti fermi
                if not st.fired and st.shape == "palm" and t - st.shape_since >= PALM_HOLD_S and self._still(st):
                    st.fired = True
                    ev.append({"type": "palm", "x": st.pos[0], "y": st.pos[1], "hand": key})
                if not st.fired and st.shape == "fist" and t - st.shape_since >= FIST_HOLD_S:
                    st.fired = True
                    ev.append({"type": "fist", "x": st.pos[0], "y": st.pos[1], "hand": key})
                # scorrimento veloce a mano aperta
                if st.shape == "palm" and len(st.hist) >= 3 and t - self.last_swipe > 0.8:
                    (t0, x0), (t1, x1) = st.hist[0], st.hist[-1]
                    if t1 - t0 > 0.08 and abs(x1 - x0) / (t1 - t0) > SWIPE_SPEED and abs(x1 - x0) > 0.25:
                        self.last_swipe = t
                        st.fired = True
                        ev.append({"type": "swipe", "dir": "right" if x1 > x0 else "left", "hand": key})
        return ev

    @staticmethod
    def _still(st) -> bool:
        xs = [x for _, x in st.hist]
        return not xs or max(xs) - min(xs) < 0.06
