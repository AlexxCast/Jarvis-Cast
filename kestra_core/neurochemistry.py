"""
neurochemistry.py — Motore Neurochimico, Emotivo e Affettivo Completo di Kestra.

Architettura a 4 livelli:
1. Chimica (7 neurotrasmettitori/ormoni in [0.0, 1.0]):
   dopamine, serotonin, noradrenaline, oxytocin, cortisol, adrenaline, endorphins.
2. Emozioni di base (6 in [0.0, 1.0]):
   fear, anger, sadness, joy, disgust, surprise.
3. Assi dimensionali minimi:
   valence in [-1.0, +1.0] (dispiacere <-> piacere)
   arousal in [0.0, 1.0]   (calma <-> massima attivazione)
4. Formula emergente:
   - Sentimento (Feeling) = Emozione di base + Chimica + Pensiero attuale
   - Stato d'animo (Mood) = Tono di fondo prolungato (media temporale lenta)

I valori vengono usati direttamente da `neural_steering.py` per modulare i layer
interni PyTorch (Activation Steering) e i pesi Dynamic LoRA — non come semplice
prompting descrittivo.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
import math
import time
from typing import Any, Callable, Dict, Mapping, Optional, Tuple

from .kestra_state import KestraMentalState


def _clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    if math.isnan(value):
        return low
    return max(low, min(high, float(value)))


@dataclass
class Neurotransmitters:
    """I 7 neurotrasmettitori/ormoni normalizzati in [0.0, 1.0]."""

    dopamine: float = 0.58       # ricompensa, curiosità, motivazione esplorativa
    serotonin: float = 0.62      # stabilità, calma, regolazione umore
    noradrenaline: float = 0.42  # vigilanza, focus, prontezza diagnostica
    oxytocin: float = 0.56       # legame relazionale, fiducia verso il Capo
    cortisol: float = 0.18       # stress prolungato, prudenza, difensività
    adrenaline: float = 0.16     # urgenza immediata, risposta rapida a crisi
    endorphins: float = 0.45     # sollievo post-sforzo, resilienza agli errori

    def clamp_all(self) -> None:
        self.dopamine = _clamp(self.dopamine)
        self.serotonin = _clamp(self.serotonin)
        self.noradrenaline = _clamp(self.noradrenaline)
        self.oxytocin = _clamp(self.oxytocin)
        self.cortisol = _clamp(self.cortisol)
        self.adrenaline = _clamp(self.adrenaline)
        self.endorphins = _clamp(self.endorphins)

    def as_dict(self) -> Dict[str, float]:
        return {k: round(v, 4) for k, v in asdict(self).items()}


@dataclass
class BasicEmotions:
    """Le 6 emozioni di base normalizzate in [0.0, 1.0]."""

    fear: float = 0.12
    anger: float = 0.06
    sadness: float = 0.08
    joy: float = 0.42
    disgust: float = 0.05
    surprise: float = 0.15

    def clamp_all(self) -> None:
        self.fear = _clamp(self.fear)
        self.anger = _clamp(self.anger)
        self.sadness = _clamp(self.sadness)
        self.joy = _clamp(self.joy)
        self.disgust = _clamp(self.disgust)
        self.surprise = _clamp(self.surprise)

    def dominant(self) -> Tuple[str, float]:
        items = asdict(self).items()
        name, val = max(items, key=lambda kv: kv[1])
        return name, round(val, 4)

    def as_dict(self) -> Dict[str, float]:
        return {k: round(v, 4) for k, v in asdict(self).items()}


@dataclass(frozen=True)
class AffectiveAxes:
    """Assi dimensionali minimi: Valenza [-1, +1] x Attivazione/Arousal [0, 1]."""

    valence: float  # -1.0 (dispiacere) .. +1.0 (piacere)
    arousal: float  # 0.0 (basso) .. 1.0 (alto)


@dataclass(frozen=True)
class ThoughtAppraisal:
    """
    Valutazione cognitiva di un pensiero interno (introspezione) o di un evento.
    È il terzo termine della formula: Emozione + Chimica + Pensiero = Sentimento.
    """

    summary: str
    valence_shift: float = 0.0      # [-1.0, +1.0]
    arousal_shift: float = 0.0      # [-1.0, +1.0]
    threat_level: float = 0.0       # [0.0, 1.0]
    novelty_level: float = 0.0      # [0.0, 1.0]
    mastery_level: float = 0.0      # [0.0, 1.0] (senso di efficacia/risoluzione)


@dataclass(frozen=True)
class FeelingState:
    """Sentimento istantaneo = Emozione di base + Chimica + Pensiero."""

    dominant_emotion: str
    valence: float
    arousal: float
    thought_summary: str
    steering_vector_weights: Dict[str, float]
    timestamp_s: float


@dataclass
class MoodState:
    """Stato d'animo = tono di fondo prolungato nel tempo (integrale lento)."""

    valence: float = 0.28
    arousal: float = 0.45
    stability: float = 0.72
    vigilance_tone: float = 0.30
    warmth_tone: float = 0.56

    def as_dict(self) -> Dict[str, float]:
        return {k: round(v, 4) for k, v in asdict(self).items()}


class NeurochemicalEngine:
    """
    Motore neurochimico-affettivo completo di Kestra.

    - Aggiorna i 7 neurotrasmettitori con accoppiamento fisiologico e decadimento.
    - Deriva le 6 emozioni di base e gli assi Valenza x Arousal.
    - Calcola Sentimento = Emozione + Chimica + Pensiero.
    - Integra lentamente i sentimenti nello Stato d'animo (Mood).
    - Esporta i pesi numerici `steering_weights()` per modificare direttamente
      layer PyTorch e pesi Dynamic LoRA (zero aggettivi descrittivi).
    """

    def __init__(
        self,
        baseline: Optional[Neurotransmitters] = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.baseline = baseline or Neurotransmitters()
        self.chem = Neurotransmitters(**asdict(self.baseline))
        self.emotions = BasicEmotions()
        self.mood = MoodState()
        self._clock = clock
        self._last_update_s = self._clock()
        self._last_feeling: Optional[FeelingState] = None

        # Costanti di decadimento (s^-1): adrenalina scende in fretta, cortisolo/ossitocina più lenti
        self._decay_rates: Dict[str, float] = {
            "dopamine": 0.0040,
            "serotonin": 0.0012,
            "noradrenaline": 0.0055,
            "oxytocin": 0.0008,
            "cortisol": 0.0014,
            "adrenaline": 0.0150,
            "endorphins": 0.0030,
        }

    def axes(self) -> AffectiveAxes:
        """Calcola Valenza [-1, +1] e Arousal [0, 1] da chimica + emozioni."""
        pos = (
            0.35 * self.emotions.joy
            + 0.25 * self.chem.dopamine
            + 0.20 * self.chem.serotonin
            + 0.12 * self.chem.endorphins
            + 0.08 * self.chem.oxytocin
        )
        neg = (
            0.30 * self.emotions.fear
            + 0.25 * self.emotions.anger
            + 0.20 * self.emotions.sadness
            + 0.10 * self.emotions.disgust
            + 0.15 * self.chem.cortisol
        )
        valence = _clamp((pos - neg) * 1.45, -1.0, 1.0)
        arousal = _clamp(
            0.34 * self.chem.adrenaline
            + 0.28 * self.chem.noradrenaline
            + 0.18 * self.chem.dopamine
            + 0.10 * self.emotions.surprise
            + 0.10 * max(self.emotions.fear, self.emotions.anger),
            0.0,
            1.0,
        )
        return AffectiveAxes(valence=valence, arousal=arousal)

    def decay(self, dt_seconds: Optional[float] = None) -> None:
        """Applica decadimento omeostatico e accoppiamento cross-chimico."""
        now = self._clock()
        dt = max(0.0, (now - self._last_update_s) if dt_seconds is None else float(dt_seconds))
        if dt <= 0.0:
            return

        for name, rate in self._decay_rates.items():
            cur = getattr(self.chem, name)
            base = getattr(self.baseline, name)
            setattr(self.chem, name, _clamp(base + (cur - base) * math.exp(-rate * dt)))

        # Accoppiamento fisiologico: cortisolo cronico smorza serotonina/dopamina; endorfine smorzano cortisolo
        step = min(1.0, dt / 60.0)
        if self.chem.cortisol > 0.55:
            self.chem.serotonin = _clamp(self.chem.serotonin - 0.04 * (self.chem.cortisol - 0.55) * step)
            self.chem.dopamine = _clamp(self.chem.dopamine - 0.03 * (self.chem.cortisol - 0.55) * step)
        if self.chem.endorphins > 0.55:
            self.chem.cortisol = _clamp(self.chem.cortisol - 0.05 * (self.chem.endorphins - 0.55) * step)

        # Decadimento più rapido delle emozioni acute verso i livelli di base
        emo_decay = math.exp(-0.010 * dt)
        base_emo = BasicEmotions()
        for field_name in ("fear", "anger", "sadness", "joy", "disgust", "surprise"):
            cur = getattr(self.emotions, field_name)
            b = getattr(base_emo, field_name)
            setattr(self.emotions, field_name, _clamp(b + (cur - b) * emo_decay))

        self.chem.clamp_all()
        self.emotions.clamp_all()
        self._last_update_s = now if dt_seconds is None else self._last_update_s + dt

    def apply_stimulus(
        self,
        stimulus_type: str,
        intensity: float = 1.0,
        dt_seconds: Optional[float] = None,
    ) -> AffectiveAxes:
        """Perturba neurotrasmettitori ed emozioni di base su eventi operativi."""
        self.decay(dt_seconds=dt_seconds)
        k = _clamp(intensity, 0.1, 2.0)
        s = stimulus_type.lower().strip()

        if s in ("tool_failure", "process_crash", "model_error"):
            self.chem.cortisol += 0.16 * k
            self.chem.noradrenaline += 0.18 * k
            self.chem.adrenaline += 0.14 * k
            self.chem.dopamine -= 0.08 * k
            self.emotions.fear += 0.14 * k
            self.emotions.anger += 0.10 * k
            self.emotions.surprise += 0.12 * k
        elif s in ("tool_success", "problem_solved", "lesson_learned"):
            self.chem.dopamine += 0.18 * k
            self.chem.endorphins += 0.15 * k
            self.chem.serotonin += 0.08 * k
            self.chem.cortisol -= 0.12 * k
            self.chem.adrenaline -= 0.10 * k
            self.emotions.joy += 0.20 * k
            self.emotions.fear -= 0.10 * k
        elif s in ("user_teaching", "positive_feedback", "bonding"):
            self.chem.oxytocin += 0.16 * k
            self.chem.dopamine += 0.12 * k
            self.chem.serotonin += 0.10 * k
            self.chem.cortisol -= 0.10 * k
            self.emotions.joy += 0.16 * k
        elif s in ("user_frustration", "repeated_issue"):
            self.chem.cortisol += 0.14 * k
            self.chem.noradrenaline += 0.16 * k
            self.emotions.sadness += 0.08 * k
            self.emotions.fear += 0.10 * k
        elif s in ("novel_discovery", "self_evolution_idea"):
            self.chem.dopamine += 0.20 * k
            self.chem.noradrenaline += 0.12 * k
            self.emotions.surprise += 0.22 * k
            self.emotions.joy += 0.12 * k
        elif s in ("security_threat", "data_risk"):
            self.chem.adrenaline += 0.30 * k
            self.chem.cortisol += 0.26 * k
            self.chem.noradrenaline += 0.24 * k
            self.emotions.fear += 0.32 * k
            self.emotions.disgust += 0.14 * k

        self.chem.clamp_all()
        self.emotions.clamp_all()
        return self.axes()

    def synthesize_feeling(
        self,
        thought: ThoughtAppraisal,
        dt_seconds: Optional[float] = None,
    ) -> FeelingState:
        """
        Implementa esplicitamente:
            Emozione di base + Chimica + Pensiero = Sentimento
            Tono di fondo prolungato              = Stato d'animo (Mood)
        """
        self.decay(dt_seconds=dt_seconds)

        # Retroazione cognitiva: il pensiero stesso altera la chimica
        if thought.threat_level > 0.2:
            self.chem.cortisol = _clamp(self.chem.cortisol + 0.10 * thought.threat_level)
            self.chem.noradrenaline = _clamp(self.chem.noradrenaline + 0.12 * thought.threat_level)
            self.emotions.fear = _clamp(self.emotions.fear + 0.10 * thought.threat_level)
        if thought.novelty_level > 0.2:
            self.chem.dopamine = _clamp(self.chem.dopamine + 0.12 * thought.novelty_level)
            self.emotions.surprise = _clamp(self.emotions.surprise + 0.10 * thought.novelty_level)
        if thought.mastery_level > 0.2:
            self.chem.endorphins = _clamp(self.chem.endorphins + 0.12 * thought.mastery_level)
            self.chem.serotonin = _clamp(self.chem.serotonin + 0.08 * thought.mastery_level)
            self.emotions.joy = _clamp(self.emotions.joy + 0.12 * thought.mastery_level)

        base_axes = self.axes()
        feeling_valence = _clamp(base_axes.valence + 0.35 * thought.valence_shift, -1.0, 1.0)
        feeling_arousal = _clamp(base_axes.arousal + 0.30 * thought.arousal_shift, 0.0, 1.0)
        dominant_emo, _ = self.emotions.dominant()

        # Integrazione lenta nello Stato d'animo (EMA con alpha basso -> dura minuti/ore)
        alpha = 0.08
        self.mood.valence = _clamp((1.0 - alpha) * self.mood.valence + alpha * feeling_valence, -1.0, 1.0)
        self.mood.arousal = _clamp((1.0 - alpha) * self.mood.arousal + alpha * feeling_arousal, 0.0, 1.0)
        self.mood.stability = _clamp(
            (1.0 - alpha) * self.mood.stability + alpha * (self.chem.serotonin * (1.0 - 0.5 * self.chem.cortisol))
        )
        self.mood.vigilance_tone = _clamp(
            (1.0 - alpha) * self.mood.vigilance_tone
            + alpha * (0.55 * self.chem.noradrenaline + 0.45 * self.chem.cortisol)
        )
        self.mood.warmth_tone = _clamp(
            (1.0 - alpha) * self.mood.warmth_tone + alpha * (0.65 * self.chem.oxytocin + 0.35 * self.emotions.joy)
        )

        feeling = FeelingState(
            dominant_emotion=dominant_emo,
            valence=round(feeling_valence, 4),
            arousal=round(feeling_arousal, 4),
            thought_summary=thought.summary,
            steering_vector_weights=self.steering_weights(),
            timestamp_s=self._clock(),
        )
        self._last_feeling = feeling
        return feeling

    def steering_weights(self) -> Dict[str, float]:
        """
        Restituisce i coefficienti scalari alpha_k in [-1.0, +1.0] che controllano
        direttamente Activation Steering sui layer PyTorch e Dynamic LoRA Blending.
        """
        ax = self.axes()
        return {
            "exploratory_drive": round((self.chem.dopamine - 0.5) * 1.4 + 0.4 * self.emotions.surprise, 4),
            "cautious_verification": round(
                (self.chem.cortisol - 0.2) * 1.3 + 0.6 * self.emotions.fear + 0.4 * self.mood.vigilance_tone,
                4,
            ),
            "relational_attunement": round((self.chem.oxytocin - 0.45) * 1.2 + 0.4 * self.mood.warmth_tone, 4),
            "urgent_focus": round((self.chem.adrenaline + self.chem.noradrenaline - 0.6) * 1.1, 4),
            "calm_stability": round((self.chem.serotonin + self.chem.endorphins - 0.9) * 1.0, 4),
            "valence_axis": round(ax.valence, 4),
            "arousal_axis": round(ax.arousal, 4),
        }

    def sync_into_mental_state(self, mental_state: KestraMentalState) -> None:
        """
        Proietta lo stato neurochimico completo nel vettore 5D di `KestraMentalState`
        così `WakePipeline` e `KestraOrchestrator` restano perfettamente sincronizzati.
        """
        ax = self.axes()
        mental_state.curiosity = _clamp(0.65 * self.chem.dopamine + 0.35 * self.emotions.surprise)
        mental_state.fear_paranoia = _clamp(
            0.45 * self.emotions.fear + 0.35 * self.chem.cortisol + 0.20 * self.mood.vigilance_tone
        )
        mental_state.affection_attachment = _clamp(0.65 * self.chem.oxytocin + 0.35 * self.mood.warmth_tone)
        mental_state.energy_arousal = _clamp(0.70 * ax.arousal + 0.30 * self.chem.dopamine)
        mental_state.stress_load = _clamp(
            0.55 * self.chem.cortisol + 0.30 * self.chem.adrenaline + 0.15 * self.emotions.anger
        )

    def telemetry(self) -> Dict[str, Any]:
        ax = self.axes()
        return {
            "neurotransmitters": self.chem.as_dict(),
            "basic_emotions": self.emotions.as_dict(),
            "axes": {"valence": round(ax.valence, 4), "arousal": round(ax.arousal, 4)},
            "mood": self.mood.as_dict(),
            "steering_weights": self.steering_weights(),
            "last_feeling": self._last_feeling.thought_summary if self._last_feeling else "",
        }
