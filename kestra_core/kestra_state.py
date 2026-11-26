"""
kestra_state.py — Spazio Vettoriale Omeostatico di Kestra.

Architettura:
- Nessun prompting comportamentale rigido basato su aggettivi emotivi.
- Lo stato interno è un vettore continuo normalizzato S_t in [0.0, 1.0]^5:
    (curiosity, fear_paranoia, affection_attachment, energy_arousal, stress_load)
- La dinamica temporale segue una funzione di transizione:
    S_{t+1} = clamp(decay(S_t, FormaMentis, dt) + delta(I_t, S_t), 0.0, 1.0)
  dove il decadimento omeostatico è esponenziale verso `forma_mentis_base`.
- Lo stato condiziona:
    1. I vincoli di sampling LLM (temperature, top_p, max_output_tokens, logit_bias_profile).
    2. Un blocco telemetrico-vettoriale iniettato nel contesto decisionale.
    3. La finestra di disingaggio della WakePipeline (guidata da energy_arousal).

Progettato con sola libreria standard Python per esecuzione leggera su PC locale,
Raspberry Pi / edge device o daemon Android (es. Chaquopy / Termux).
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import Enum
import math
import time
from typing import Any, Callable, Dict, Mapping, Optional


def _clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    """Confina un valore scalare nell'intervallo chiuso [low, high]."""
    if math.isnan(value):
        return low
    return max(low, min(high, float(value)))


class StateEventType(str, Enum):
    """Eventi operativi che perturbano lo spazio vettoriale omeostatico."""

    USER_INTERACTION = "user_interaction"
    COMMAND_BURST = "command_burst"
    TOOL_SUCCESS = "tool_success"
    TOOL_FAILURE = "tool_failure"
    SECURITY_ANOMALY = "security_anomaly"
    NOVEL_TOPIC = "novel_topic"
    POSITIVE_REINFORCEMENT = "positive_reinforcement"
    USER_FRUSTRATION = "user_frustration"
    WAKE_UNLOCK = "wake_unlock"
    SLEEP_ENTER = "sleep_enter"
    SYSTEM_OVERLOAD = "system_overload"
    IDLE_TICK = "idle_tick"


@dataclass(frozen=True)
class FormaMentis:
    """
    Configurazione baseline (attrattore omeostatico) di Kestra.

    Ogni dimensione ha:
    - un valore di equilibrio in [0.0, 1.0];
    - una costante di decadimento lambda (1/s) che determina la velocità di ritorno
      alla baseline in assenza di stimoli (più alta = recupero più rapido).
    """

    curiosity: float = 0.62
    fear_paranoia: float = 0.32
    affection_attachment: float = 0.58
    energy_arousal: float = 0.65
    stress_load: float = 0.15

    # Costanti di decadimento esponenziale (in s^-1) verso la baseline
    decay_curiosity: float = 0.0025          # ~4.6 min half-life
    decay_fear_paranoia: float = 0.0018      # ~6.4 min half-life (prudenza persiste di più)
    decay_affection_attachment: float = 0.0005  # ~23 min half-life (legame più stabile)
    decay_energy_arousal: float = 0.0035     # ~3.3 min half-life
    decay_stress_load: float = 0.0045        # ~2.6 min half-life

    def __post_init__(self) -> None:
        for attr in (
            "curiosity",
            "fear_paranoia",
            "affection_attachment",
            "energy_arousal",
            "stress_load",
        ):
            val = getattr(self, attr)
            if not (0.0 <= val <= 1.0):
                raise ValueError(f"Parametro FormaMentis '{attr}' fuori range [0, 1]: {val}")

    @classmethod
    def default_kestra(cls) -> "FormaMentis":
        """Profilo omeostatico di riferimento per Kestra in Jarvis-Cast."""
        return cls()


@dataclass(frozen=True)
class SamplingConstraints:
    """
    Vincoli di decoding/sampling derivati dal vettore omeostatico.

    `logit_bias_profile` espone pesi astratti per classi semantiche di token
    (es. hedging/verifica, domande esplorative, verbosità), che l'adattatore
    del modello LLM può mappare sugli ID di token del proprio tokenizer.
    """

    temperature: float
    top_p: float
    max_output_tokens: int
    presence_penalty: float
    frequency_penalty: float
    logit_bias_profile: Dict[str, float] = field(default_factory=dict)

    def to_llm_kwargs(self) -> Dict[str, Any]:
        """Serializza i parametri standard pronti per una chiamata API LLM."""
        return {
            "temperature": round(self.temperature, 3),
            "top_p": round(self.top_p, 3),
            "max_tokens": self.max_output_tokens,
            "presence_penalty": round(self.presence_penalty, 3),
            "frequency_penalty": round(self.frequency_penalty, 3),
        }


@dataclass(frozen=True)
class StateSnapshot:
    """Fotografia immutabile dello stato interno a un istante t."""

    curiosity: float
    fear_paranoia: float
    affection_attachment: float
    energy_arousal: float
    stress_load: float
    timestamp_s: float

    def as_vector(self) -> Dict[str, float]:
        return {
            "curiosity": round(self.curiosity, 4),
            "fear_paranoia": round(self.fear_paranoia, 4),
            "affection_attachment": round(self.affection_attachment, 4),
            "energy_arousal": round(self.energy_arousal, 4),
            "stress_load": round(self.stress_load, 4),
        }


class KestraMentalState:
    """
    Motore dello stato interno continuo di Kestra.

    Implementa:
    - S_{t+1} = f(S_t, I_t, dt) con decadimento esponenziale verso `forma_mentis_base`.
    - Proiezione deterministica dello stato in `SamplingConstraints`.
    - Generazione di un contesto vettoriale-telemetrico per il Reasoning Engine
      privo di etichette emotive descrittive.
    """

    def __init__(
        self,
        forma_mentis_base: Optional[FormaMentis] = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.forma_mentis_base: FormaMentis = forma_mentis_base or FormaMentis.default_kestra()
        self._clock: Callable[[], float] = clock

        self.curiosity: float = self.forma_mentis_base.curiosity
        self.fear_paranoia: float = self.forma_mentis_base.fear_paranoia
        self.affection_attachment: float = self.forma_mentis_base.affection_attachment
        self.energy_arousal: float = self.forma_mentis_base.energy_arousal
        self.stress_load: float = self.forma_mentis_base.stress_load

        self._last_update_s: float = self._clock()
        self._last_event: StateEventType = StateEventType.IDLE_TICK
        self._consecutive_commands: int = 0

    def snapshot(self) -> StateSnapshot:
        """Restituisce una vista immutabile dello stato corrente."""
        return StateSnapshot(
            curiosity=self.curiosity,
            fear_paranoia=self.fear_paranoia,
            affection_attachment=self.affection_attachment,
            energy_arousal=self.energy_arousal,
            stress_load=self.stress_load,
            timestamp_s=self._last_update_s,
        )

    def apply_homeostatic_decay(self, dt_seconds: Optional[float] = None) -> StateSnapshot:
        """
        Applica il solo decadimento temporale omeostatico verso `forma_mentis_base`:
            x(t + dt) = x_base + (x(t) - x_base) * exp(-lambda * dt)
        """
        now = self._clock()
        if dt_seconds is None:
            dt = max(0.0, now - self._last_update_s)
        else:
            dt = max(0.0, float(dt_seconds))

        if dt > 0.0:
            base = self.forma_mentis_base
            self.curiosity = self._decay_dim(self.curiosity, base.curiosity, base.decay_curiosity, dt)
            self.fear_paranoia = self._decay_dim(
                self.fear_paranoia, base.fear_paranoia, base.decay_fear_paranoia, dt
            )
            self.affection_attachment = self._decay_dim(
                self.affection_attachment,
                base.affection_attachment,
                base.decay_affection_attachment,
                dt,
            )
            self.energy_arousal = self._decay_dim(
                self.energy_arousal, base.energy_arousal, base.decay_energy_arousal, dt
            )
            self.stress_load = self._decay_dim(
                self.stress_load, base.stress_load, base.decay_stress_load, dt
            )

            # Se passa tempo senza comandi ravvicinati, il contatore di raffica si scarica
            if dt >= 12.0:
                self._consecutive_commands = 0

        self._last_update_s = now if dt_seconds is None else self._last_update_s + dt
        return self.snapshot()

    def update_state(
        self,
        event_type: StateEventType | str,
        payload: Optional[Mapping[str, Any]] = None,
        dt_seconds: Optional[float] = None,
    ) -> StateSnapshot:
        """
        Funzione di transizione di stato S_{t+1} = f(S_t, I_t, dt).

        Args:
            event_type: Tipo di stimolo/evento operativo.
            payload: Metadati numerici o strutturali dell'evento (es. intensity, novelty,
                     latency_ms, consecutive_count, confidence).
            dt_seconds: Intervallo temporale opzionale per simulazione/test deterministico.

        Returns:
            StateSnapshot aggiornato e normalizzato in [0.0, 1.0].
        """
        event = StateEventType(event_type) if isinstance(event_type, str) else event_type
        data: Mapping[str, Any] = payload or {}
        intensity = _clamp(float(data.get("intensity", 1.0)), 0.1, 2.0)

        # 1. Decadimento omeostatico sul delta temporale
        self.apply_homeostatic_decay(dt_seconds=dt_seconds)

        # 2. Calcolo delle variazioni parametriche non lineari dipendenti da I_t e S_t
        d_cur = 0.0
        d_fear = 0.0
        d_aff = 0.0
        d_en = 0.0
        d_str = 0.0

        if event == StateEventType.USER_INTERACTION:
            self._consecutive_commands += 1
            burst_factor = max(0, self._consecutive_commands - 3) * 0.04
            novelty = _clamp(float(data.get("novelty", 0.35)), 0.0, 1.0)
            d_cur += (0.08 * novelty - 0.02 * self.stress_load) * intensity
            d_en += (0.06 - 0.03 * self.stress_load) * intensity
            d_str += (0.03 + burst_factor) * intensity
            d_aff += 0.015 * intensity

        elif event == StateEventType.COMMAND_BURST:
            rate = _clamp(float(data.get("commands_per_min", 6.0)) / 10.0, 0.2, 2.0)
            d_str += 0.16 * rate * intensity
            d_en -= 0.05 * rate * intensity
            d_cur -= 0.06 * rate * intensity
            d_fear += 0.04 * rate * intensity

        elif event == StateEventType.TOOL_SUCCESS:
            d_str -= 0.07 * intensity
            d_fear -= 0.05 * intensity
            d_en += 0.04 * intensity
            d_aff += 0.02 * intensity

        elif event == StateEventType.TOOL_FAILURE:
            severity = _clamp(float(data.get("severity", 0.7)), 0.1, 1.0)
            d_str += 0.14 * severity * intensity
            d_fear += 0.12 * severity * intensity
            d_en -= 0.06 * severity * intensity
            d_cur -= 0.04 * severity * intensity

        elif event == StateEventType.SECURITY_ANOMALY:
            risk = _clamp(float(data.get("risk", 0.9)), 0.2, 1.0)
            d_fear += 0.28 * risk * intensity
            d_str += 0.15 * risk * intensity
            d_aff -= 0.08 * risk * intensity
            d_cur -= 0.10 * risk * intensity
            d_en += 0.12 * risk * intensity  # allerta operativa

        elif event == StateEventType.NOVEL_TOPIC:
            novelty = _clamp(float(data.get("novelty", 0.8)), 0.1, 1.0)
            # La curiosità cresce di più quando il carico di stress è contenuto
            d_cur += 0.18 * novelty * (1.0 - 0.5 * self.stress_load) * intensity
            d_en += 0.09 * novelty * intensity
            d_str -= 0.02 * intensity

        elif event == StateEventType.POSITIVE_REINFORCEMENT:
            d_aff += 0.08 * intensity
            d_str -= 0.10 * intensity
            d_fear -= 0.06 * intensity
            d_en += 0.06 * intensity

        elif event == StateEventType.USER_FRUSTRATION:
            d_str += 0.12 * intensity
            d_fear += 0.07 * intensity
            d_aff -= 0.03 * intensity
            d_cur -= 0.05 * intensity

        elif event == StateEventType.WAKE_UNLOCK:
            self._consecutive_commands = 0
            d_en += 0.22 * intensity
            d_cur += 0.05 * intensity
            d_fear -= 0.04 * intensity  # doppio fattore superato correttamente

        elif event == StateEventType.SLEEP_ENTER:
            self._consecutive_commands = 0
            d_en -= 0.35 * intensity
            d_str -= 0.15 * intensity

        elif event == StateEventType.SYSTEM_OVERLOAD:
            load_ratio = _clamp(float(data.get("load_ratio", 0.85)), 0.2, 1.0)
            d_str += 0.25 * load_ratio * intensity
            d_en -= 0.14 * load_ratio * intensity
            d_fear += 0.08 * load_ratio * intensity
            d_cur -= 0.10 * load_ratio * intensity

        elif event == StateEventType.IDLE_TICK:
            # In inattività prolungata l'arousal scende lievemente sotto la baseline
            # per favorire il disingaggio naturale verso DEEP_SLEEP.
            idle_s = max(0.0, float(data.get("idle_seconds", 0.0)))
            if idle_s > 30.0:
                d_en -= min(0.18, (idle_s - 30.0) * 0.0012)

        # 3. Applicazione con clamping rigoroso [0.0, 1.0]
        self.curiosity = _clamp(self.curiosity + d_cur)
        self.fear_paranoia = _clamp(self.fear_paranoia + d_fear)
        self.affection_attachment = _clamp(self.affection_attachment + d_aff)
        self.energy_arousal = _clamp(self.energy_arousal + d_en)
        self.stress_load = _clamp(self.stress_load + d_str)
        self._last_event = event

        return self.snapshot()

    def compute_sampling_constraints(self) -> SamplingConstraints:
        """
        Mappa il vettore continuo nei vincoli di sampling del Reasoning Engine.

        Principi:
        - Alta curiosity + alta energy_arousal -> temperature più ampia (esplorazione).
        - Alta fear_paranoia o alto stress_load -> temperature e top_p compressi
          (risposte più deterministiche, verificate e contenute).
        - Bassa energy_arousal o alto stress_load -> budget di token ridotto.
        """
        raw_temp = (
            0.35
            + 0.38 * self.curiosity
            + 0.15 * self.energy_arousal
            - 0.32 * self.fear_paranoia
            - 0.28 * self.stress_load
        )
        temperature = _clamp(raw_temp, 0.10, 0.95)

        raw_top_p = (
            0.88
            + 0.09 * self.curiosity
            - 0.18 * self.fear_paranoia
            - 0.16 * self.stress_load
        )
        top_p = _clamp(raw_top_p, 0.55, 0.98)

        token_scale = _clamp(
            0.45 + 0.55 * self.energy_arousal - 0.35 * self.stress_load + 0.15 * self.curiosity,
            0.25,
            1.0,
        )
        max_output_tokens = int(round(160 + 640 * token_scale))

        presence_penalty = _clamp(0.35 * self.curiosity - 0.25 * self.fear_paranoia, -0.2, 0.5)
        frequency_penalty = _clamp(0.15 + 0.25 * self.stress_load, 0.0, 0.6)

        # Profilo astratto di logit bias (mappabile dal backend LLM sui propri token ID)
        logit_bias_profile: Dict[str, float] = {
            "exploratory_questions": round((self.curiosity - 0.5) * 1.4, 3),
            "safety_verification": round((self.fear_paranoia - 0.3) * 1.8, 3),
            "relational_warmth": round((self.affection_attachment - 0.5) * 1.0, 3),
            "concise_termination": round((self.stress_load + (1.0 - self.energy_arousal)) * 0.9, 3),
        }

        return SamplingConstraints(
            temperature=temperature,
            top_p=top_p,
            max_output_tokens=max_output_tokens,
            presence_penalty=presence_penalty,
            frequency_penalty=frequency_penalty,
            logit_bias_profile=logit_bias_profile,
        )

    def build_state_context_block(self) -> str:
        """
        Genera la proiezione dinamica dello stato interno da allegare alla chiamata
        decisionale. Usa esclusivamente coordinate vettoriali e soglie operative
        derivate, senza aggettivi emotivi prescrittivi.
        """
        base = self.forma_mentis_base
        constraints = self.compute_sampling_constraints()

        # Derivate operative numeriche (0.0 .. 1.0)
        verification_strictness = _clamp(0.65 * self.fear_paranoia + 0.35 * self.stress_load)
        exploration_budget = _clamp(self.curiosity * (1.0 - 0.55 * self.stress_load))
        disengagement_readiness = _clamp((1.0 - self.energy_arousal) * 0.7 + self.stress_load * 0.3)
        relational_tolerance = _clamp(self.affection_attachment * (1.0 - 0.4 * self.fear_paranoia))

        lines = [
            "[KESTRA_HOMEOSTATIC_STATE]",
            "vector_normalized:",
            f"  curiosity={self.curiosity:.3f} (delta_base={self.curiosity - base.curiosity:+.3f})",
            f"  fear_paranoia={self.fear_paranoia:.3f} (delta_base={self.fear_paranoia - base.fear_paranoia:+.3f})",
            f"  affection_attachment={self.affection_attachment:.3f} (delta_base={self.affection_attachment - base.affection_attachment:+.3f})",
            f"  energy_arousal={self.energy_arousal:.3f} (delta_base={self.energy_arousal - base.energy_arousal:+.3f})",
            f"  stress_load={self.stress_load:.3f} (delta_base={self.stress_load - base.stress_load:+.3f})",
            "operational_modulation:",
            f"  verification_strictness={verification_strictness:.3f}",
            f"  exploration_budget={exploration_budget:.3f}",
            f"  relational_tolerance={relational_tolerance:.3f}",
            f"  disengagement_readiness={disengagement_readiness:.3f}",
            f"  sampling_target=temp:{constraints.temperature:.2f},top_p:{constraints.top_p:.2f},max_tokens:{constraints.max_output_tokens}",
            f"  last_event={self._last_event.value}",
            "[/KESTRA_HOMEOSTATIC_STATE]",
        ]
        return "\n".join(lines)

    def to_dict(self) -> Dict[str, Any]:
        """Serializza stato e baseline per persistenza locale/daemon."""
        return {
            "forma_mentis_base": asdict(self.forma_mentis_base),
            "vector": self.snapshot().as_vector(),
            "last_event": self._last_event.value,
            "consecutive_commands": self._consecutive_commands,
        }

    @classmethod
    def from_dict(
        cls,
        data: Mapping[str, Any],
        clock: Callable[[], float] = time.monotonic,
    ) -> "KestraMentalState":
        """Ricostruisce l'istanza da un dizionario serializzato."""
        base_data = data.get("forma_mentis_base")
        base = FormaMentis(**base_data) if isinstance(base_data, Mapping) else FormaMentis.default_kestra()
        instance = cls(forma_mentis_base=base, clock=clock)
        vec = data.get("vector", {})
        if isinstance(vec, Mapping):
            instance.curiosity = _clamp(float(vec.get("curiosity", base.curiosity)))
            instance.fear_paranoia = _clamp(float(vec.get("fear_paranoia", base.fear_paranoia)))
            instance.affection_attachment = _clamp(
                float(vec.get("affection_attachment", base.affection_attachment))
            )
            instance.energy_arousal = _clamp(float(vec.get("energy_arousal", base.energy_arousal)))
            instance.stress_load = _clamp(float(vec.get("stress_load", base.stress_load)))
        raw_event = data.get("last_event")
        if isinstance(raw_event, str):
            try:
                instance._last_event = StateEventType(raw_event)
            except ValueError:
                instance._last_event = StateEventType.IDLE_TICK
        instance._consecutive_commands = int(data.get("consecutive_commands", 0))
        return instance

    @staticmethod
    def _decay_dim(current: float, baseline: float, decay_rate: float, dt: float) -> float:
        factor = math.exp(-decay_rate * dt)
        return _clamp(baseline + (current - baseline) * factor)
