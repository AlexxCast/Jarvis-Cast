#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Fisica delle finestre prese con la mano (Alessio, 25/11/2026, l'idea di Iron Man 2 adattata al monitor): quando
lasci una finestra mentre muovi la mano non si ferma di colpo, scivola e rallenta; se la lanci forte verso un bordo
esce dallo schermo e si riduce a icona ("buttata via"); se la lasci ferma sul bordo sinistro/destro si mette a mezzo
schermo, in alto va a tutto schermo; stretta con due mani si accartoccia.

Solo logica (niente Windows): provata in test_kestra_os.py.
"""

import math

FRICTION = 4.5       # quanto rallenta (1/s): da 1 schermo/s si ferma in circa mezzo secondo
FLING_MIN = 0.6      # sotto questa velocità (schermi al secondo) la finestra si posa e basta
OUT_SPEED = 2.2      # sopra, verso il bordo vicino: esce dallo schermo e si riduce
BOUNCE = 0.45        # quanta velocità resta dopo un rimbalzo sul bordo
SNAP_EDGE = 0.03     # mano così vicina al bordo (frazione di schermo) quando lasci: aggancio a mezzo schermo
CRUMPLE_SCALE = 0.4  # due mani strette quasi a toccarsi (sotto 0,4 della distanza iniziale): accartoccia
MAX_FLING_S = 1.2


def speed(vx: float, vy: float) -> float:
    return math.hypot(vx, vy)


def release_action(vx: float, vy: float, hand_xy: tuple) -> str:
    """Cosa fare quando lasci la finestra. v = velocità della mano (schermi/s), hand_xy = mano sullo schermo (0..1).
    'out' | 'snap_left' | 'snap_right' | 'max' | 'fling' | 'drop'."""
    s = speed(vx, vy)
    x, y = hand_xy
    # Debug PC 27/11 ("chiude la roba, non fa la rotellina"): lasciando la presa muovendo la mano in giù o in su la
    # finestra veniva buttata fuori e chiusa. Fuori (= chiudi) solo se lanciata DI LATO e forte.
    if s >= OUT_SPEED and abs(vx) >= 1.5 * abs(vy):
        return "out"
    if s >= FLING_MIN:
        return "fling"
    if y <= SNAP_EDGE:
        return "max"
    if x <= SNAP_EDGE:
        return "snap_left"
    if x >= 1 - SNAP_EDGE:
        return "snap_right"
    return "drop"


def snap_rect(action: str, screen: tuple) -> tuple:
    sw, sh = screen
    if action == "snap_left":
        return 0, 0, sw // 2, sh
    if action == "snap_right":
        return sw // 2, 0, sw - sw // 2, sh
    return 0, 0, sw, sh


class Fling:
    """Finestra lanciata: step(dt) → (x, y, finito). rect in pixel, v in schermi/s, screen = (larghezza, altezza).
    out=True: non rimbalza, vola fuori dallo schermo (poi chi la usa la riduce e la rimette dov'era)."""

    def __init__(self, rect, vx, vy, screen, out=False):
        self.x, self.y, self.w, self.h = (float(v) for v in rect)
        self.sw, self.sh = screen
        self.vx, self.vy = vx * self.sw, vy * self.sh  # pixel/s
        self.out = out
        if out:  # lancio forte: un po' più veloce, così esce in fretta
            self.vx, self.vy = self.vx * 1.4, self.vy * 1.4
        self.t = 0.0

    def offscreen(self) -> bool:
        return self.x + self.w < 0 or self.x > self.sw or self.y + self.h < 0 or self.y > self.sh

    def step(self, dt: float):
        self.t += dt
        self.x += self.vx * dt
        self.y += self.vy * dt
        if self.out:
            return self.x, self.y, self.offscreen() or self.t > MAX_FLING_S
        k = math.exp(-FRICTION * dt)
        self.vx, self.vy = self.vx * k, self.vy * k
        # rimbalzo morbido sui bordi: la finestra resta sempre tutta (o quasi) dentro lo schermo
        if self.x < 0 or self.x + self.w > self.sw:
            self.x = min(max(self.x, 0.0), max(0.0, self.sw - self.w))
            self.vx = -self.vx * BOUNCE
        if self.y < 0 or self.y + self.h > self.sh:
            self.y = min(max(self.y, 0.0), max(0.0, self.sh - self.h))
            self.vy = -self.vy * BOUNCE
        slow = math.hypot(self.vx / self.sw, self.vy / self.sh) < 0.05
        return self.x, self.y, slow or self.t > MAX_FLING_S


def crumple_frames(rect, n: int = 10):
    """Rettangoli dell'accartocciamento: la finestra si stringe verso il centro (per il contorno olografico)."""
    x, y, w, h = rect
    cx, cy = x + w / 2, y + h / 2
    out = []
    for i in range(1, n + 1):
        f = (1 - i / n) ** 2
        out.append((cx - w * f / 2, cy - h * f / 2, max(4, w * f), max(4, h * f)))
    return out


VIDEO_RE = ("youtube", "prime video", "netflix", "vlc", "film e tv", "media player", "twitch", "disney", "kestra player",
            "video")


def is_video(title: str) -> bool:
    t = str(title or "").lower()
    return any(k in t for k in VIDEO_RE)
