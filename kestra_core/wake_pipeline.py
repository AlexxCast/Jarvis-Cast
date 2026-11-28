"""
wake_pipeline.py — Pipeline Gerarchica di Risveglio (DEEP_SLEEP <-> ACTIVE_AWARENESS).

Architettura:
- Macchina a stati finiti rigorosa:
    - SleepState.DEEP_SLEEP: zero computazione LLM in background.
      L'unico sblocco ammesso richiede DUE fattori verificati entro una finestra temporale:
        1) Fattore acustico: pattern frequenziale/signature sonora predeterminata
           (valutabile a bassissimo carico tramite filtro di Goertzel su PCM 16-bit
           oppure tramite descrittore di feature già estratte lato DSP/Android).
        2) Fattore semantico: parola d'ordine complessa / trigger phrase non banale
           con alta confidenza STT per abbattere i falsi positivi.
    - SleepState.AWAKE (alias di SleepState.ACTIVE_AWARENESS):
      accetta il semplice richiamo nominale ("Kestra") o il flusso interattivo attivo,
      fino al timeout di disingaggio calcolato dinamicamente da `energy_arousal`
      e `stress_load` di `KestraMentalState`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from difflib import SequenceMatcher
from enum import Enum
import math
import re
import struct
import time
from typing import Callable, Optional, Sequence, Tuple

from .kestra_state import KestraMentalState, StateEventType


class SleepState(str, Enum):
    """Stati della macchina a stati finiti della pipeline di risveglio."""

    DEEP_SLEEP = "DEEP_SLEEP"
    ACTIVE_AWARENESS = "ACTIVE_AWARENESS"
    # Alias esplicito richiesto dai deliverable architetturali
    AWAKE = "ACTIVE_AWARENESS"


@dataclass(frozen=True)
class AcousticSignature:
    """
    Signature sonora predeterminata per il Fattore 1 di risveglio.

    Esempio: sequenza di 2 toni/picchi frequenziali (es. fischio a due note o
    pattern acustico dedicato) con tolleranza di banda e rapporto segnale/energia minimo.
    """

    target_frequencies_hz: Tuple[float, ...] = (1850.0, 2450.0)
    tolerance_hz: float = 95.0
    min_energy_ratio: float = 0.22
    min_rms: float = 120.0


@dataclass(frozen=True)
class AcousticFrame:
    """
    Frame audio a basso carico proveniente dal microfono locale o dal daemon Android.

    Supporta due modalità:
    - `pcm16_samples` (bytes PCM signed 16-bit mono) + `sample_rate_hz` per analisi Goertzel.
    - `dominant_frequencies_hz` + `energy_ratio` pre-estratti da un DSP hardware/edge.
    """

    timestamp_s: float
    sample_rate_hz: int = 16000
    pcm16_bytes: Optional[bytes] = None
    dominant_frequencies_hz: Optional[Tuple[float, ...]] = None
    energy_ratio: Optional[float] = None
    rms: Optional[float] = None


@dataclass(frozen=True)
class WakePipelineConfig:
    """Parametri operativi della pipeline gerarchica di risveglio."""

    # Fattore 1: signature acustica
    acoustic_signature: AcousticSignature = field(default_factory=AcousticSignature)
    # Fattore 2: parola d'ordine complessa a bassa probabilità di falso positivo
    unlock_passphrase: str = "protocollo ossidiana attiva nucleo"
    min_passphrase_similarity: float = 0.86
    min_stt_confidence_unlock: float = 0.72
    # Finestra temporale (secondi) entro cui i due fattori devono coesistere/succedersi
    two_factor_window_s: float = 6.0
    # Sessione attiva: richiamo nominale standard
    nominal_wake_words: Tuple[str, ...] = ("kestra",)
    sleep_commands: Tuple[str, ...] = (
        "kestra vai in letargo",
        "kestra deep sleep",
        "kestra dormi",
        "modalita letargo",
    )
    # Intervallo di timeout di disingaggio (secondi), modulato da energy_arousal
    min_awake_timeout_s: float = 45.0
    max_awake_timeout_s: float = 240.0


@dataclass(frozen=True)
class WakeDecision:
    """Risultato strutturato di ogni valutazione della WakePipeline."""

    state: SleepState
    allow_llm_dispatch: bool
    transitioned: bool
    reason: str
    cleaned_utterance: str = ""
    acoustic_matched: bool = False
    semantic_matched: bool = False
    earcon_hint: Optional[str] = None


def _normalize_text(text: str) -> str:
    """Normalizza punteggiatura, maiuscole e spazi per confronti deterministici."""
    lowered = text.strip().lower()
    # Normalizza accenti italiani comuni per robustezza STT
    replacements = str.maketrans("àèéìòù", "aeeiou")
    lowered = lowered.translate(replacements)
    lowered = re.sub(r"[^a-z0-9\s]", " ", lowered)
    return re.sub(r"\s+", " ", lowered).strip()


class AcousticPatternMatcher:
    """
    Rilevatore acustico a bassissimo carico computazionale (O(N) via Goertzel).

    Progettato per girare in `DEEP_SLEEP` senza attivare reti neurali o LLM.
    """

    def __init__(self, signature: AcousticSignature) -> None:
        self.signature = signature

    def matches(self, frame: AcousticFrame) -> bool:
        """Verifica se il frame soddisfa la signature acustica attesa."""
        # Percorso 1: feature già estratte da DSP/MCU/Android
        if frame.dominant_frequencies_hz is not None:
            if frame.rms is not None and frame.rms < self.signature.min_rms:
                return False
            if frame.energy_ratio is not None and frame.energy_ratio < self.signature.min_energy_ratio:
                return False
            return self._frequencies_match(frame.dominant_frequencies_hz)

        # Percorso 2: analisi Goertzel su PCM 16-bit mono
        if frame.pcm16_bytes:
            return self._match_pcm16(frame.pcm16_bytes, frame.sample_rate_hz)

        return False

    def _frequencies_match(self, detected: Sequence[float]) -> bool:
        if len(detected) < len(self.signature.target_frequencies_hz):
            return False
        for target_hz in self.signature.target_frequencies_hz:
            if not any(abs(freq - target_hz) <= self.signature.tolerance_hz for freq in detected):
                return False
        return True

    def _match_pcm16(self, pcm_bytes: bytes, sample_rate_hz: int) -> bool:
        sample_count = len(pcm_bytes) // 2
        if sample_count < 64 or sample_rate_hz <= 0:
            return False

        samples = struct.unpack(f"<{sample_count}h", pcm_bytes[: sample_count * 2])
        total_sq = sum(s * s for s in samples)
        rms = math.sqrt(total_sq / sample_count)
        if rms < self.signature.min_rms or total_sq <= 0.0:
            return False

        # Energia totale normalizzata su N campioni (Parseval discreto)
        total_power = total_sq * sample_count * 0.25
        matched_power = 0.0
        for freq in self.signature.target_frequencies_hz:
            power = self._goertzel_power(samples, sample_rate_hz, freq)
            # Ogni frequenza della signature deve contribuire in modo significativo
            if (power / total_power) < (self.signature.min_energy_ratio / len(self.signature.target_frequencies_hz)):
                return False
            matched_power += power

        return (matched_power / total_power) >= self.signature.min_energy_ratio

    @staticmethod
    def _goertzel_power(samples: Sequence[int], sample_rate_hz: int, target_hz: float) -> float:
        """Calcola la potenza spettrale su una singola frequenza target."""
        n = len(samples)
        omega = (2.0 * math.pi * target_hz) / sample_rate_hz
        coeff = 2.0 * math.cos(omega)
        s_prev = 0.0
        s_prev2 = 0.0
        for sample in samples:
            s = sample + coeff * s_prev - s_prev2
            s_prev2 = s_prev
            s_prev = s
        return max(0.0, s_prev2 * s_prev2 + s_prev * s_prev - coeff * s_prev * s_prev2)


class SemanticPassphraseMatcher:
    """
    Verificatore del Fattore 2 (parola d'ordine complessa) e del richiamo nominale.

    Richiede corrispondenza ad alta soglia per ridurre al minimo i falsi positivi
    durante il letargo profondo.
    """

    def __init__(
        self,
        unlock_passphrase: str,
        min_similarity: float = 0.86,
        min_confidence: float = 0.72,
        nominal_wake_words: Tuple[str, ...] = ("kestra",),
    ) -> None:
        self._normalized_passphrase = _normalize_text(unlock_passphrase)
        self._passphrase_tokens = self._normalized_passphrase.split()
        if len(self._passphrase_tokens) < 3:
            raise ValueError(
                "La parola d'ordine di sblocco dal DEEP_SLEEP deve contenere almeno 3 parole "
                "per garantire bassa probabilità di falso positivo."
            )
        self.min_similarity = min_similarity
        self.min_confidence = min_confidence
        self._nominal_words = tuple(_normalize_text(w) for w in nominal_wake_words if w.strip())

    def matches_unlock_passphrase(self, transcript: str, stt_confidence: float = 1.0) -> bool:
        """Verifica rigorosa della frase di sblocco a doppio fattore."""
        if stt_confidence < self.min_confidence:
            return False
        norm = _normalize_text(transcript)
        if not norm:
            return False
        if self._normalized_passphrase in norm:
            return True

        # Confronto a finestra scorrevole di lunghezza pari ai token della passphrase
        tokens = norm.split()
        window = len(self._passphrase_tokens)
        if len(tokens) < window:
            return SequenceMatcher(None, norm, self._normalized_passphrase).ratio() >= self.min_similarity

        for idx in range(len(tokens) - window + 1):
            candidate = " ".join(tokens[idx : idx + window])
            if SequenceMatcher(None, candidate, self._normalized_passphrase).ratio() >= self.min_similarity:
                return True
        return False

    def extract_nominal_command(self, transcript: str) -> Tuple[bool, str]:
        """
        In stato AWAKE riconosce il richiamo nominale ("Kestra ...") e restituisce
        `(True, comando_pulito)` oppure `(False, testo_originale)`.
        """
        norm = _normalize_text(transcript)
        for word in self._nominal_words:
            pattern = rf"(?:^|\b){re.escape(word)}(?:\b|$)"
            match = re.search(pattern, norm)
            if match:
                remainder = (norm[: match.start()] + " " + norm[match.end() :]).strip()
                remainder = re.sub(r"\s+", " ", remainder)
                return True, remainder
        return False, transcript.strip()


class WakePipeline:
    """
    Macchina a stati finiti per la gestione gerarchica di DEEP_SLEEP e AWAKE.

    Regole chiave:
    - In `DEEP_SLEEP`, `allow_llm_dispatch` è SEMPRE False finché non vengono
      verificati entrambi i fattori (acustico + semantico) entro `two_factor_window_s`.
    - In `AWAKE`, il timeout di ritorno a `DEEP_SLEEP` è modulato dinamicamente
      da `mental_state.energy_arousal` e `mental_state.stress_load`.
    """

    def __init__(
        self,
        mental_state: KestraMentalState,
        config: Optional[WakePipelineConfig] = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.mental_state = mental_state
        self.config = config or WakePipelineConfig()
        self._clock = clock

        self.acoustic_matcher = AcousticPatternMatcher(self.config.acoustic_signature)
        self.semantic_matcher = SemanticPassphraseMatcher(
            unlock_passphrase=self.config.unlock_passphrase,
            min_similarity=self.config.min_passphrase_similarity,
            min_confidence=self.config.min_stt_confidence_unlock,
            nominal_wake_words=self.config.nominal_wake_words,
        )

        self._state: SleepState = SleepState.DEEP_SLEEP
        self._last_acoustic_match_s: Optional[float] = None
        self._last_semantic_match_s: Optional[float] = None
        self._last_activity_s: float = self._clock()
        self._sleep_commands = tuple(_normalize_text(c) for c in self.config.sleep_commands)

    @property
    def state(self) -> SleepState:
        return self._state

    def compute_dynamic_timeout_s(self) -> float:
        """
        Calcola il timeout di disingaggio (in secondi) guidato dallo stato interno:
        - alta energy_arousal -> sessione più lunga;
        - alto stress_load -> accorcia la permanenza prima del recupero in letargo.
        """
        low = self.config.min_awake_timeout_s
        high = self.config.max_awake_timeout_s
        arousal = self.mental_state.energy_arousal
        stress_penalty = 1.0 - 0.35 * self.mental_state.stress_load
        return max(low, low + (high - low) * arousal * stress_penalty)

    def ingest_acoustic_frame(self, frame: AcousticFrame) -> WakeDecision:
        """
        Valuta un frame audio a basso carico (Fattore 1).
        In DEEP_SLEEP può armare lo sblocco o completarlo se il Fattore 2 è già attivo
        entro la finestra temporale.
        """
        now = frame.timestamp_s if frame.timestamp_s > 0 else self._clock()
        matched = self.acoustic_matcher.matches(frame)

        if self._state == SleepState.AWAKE:
            return WakeDecision(
                state=self._state,
                allow_llm_dispatch=False,
                transitioned=False,
                reason="already_awake_acoustic_frame_ignored",
                acoustic_matched=matched,
            )

        if not matched:
            return WakeDecision(
                state=SleepState.DEEP_SLEEP,
                allow_llm_dispatch=False,
                transitioned=False,
                reason="deep_sleep_acoustic_mismatch",
                acoustic_matched=False,
            )

        self._last_acoustic_match_s = now
        if self._is_two_factor_satisfied(now):
            return self._transition_to_awake(now, reason="two_factor_unlock_acoustic_completed")

        return WakeDecision(
            state=SleepState.DEEP_SLEEP,
            allow_llm_dispatch=False,
            transitioned=False,
            reason="deep_sleep_factor1_armed_awaiting_passphrase",
            acoustic_matched=True,
        )

    def ingest_transcript(
        self,
        transcript: str,
        stt_confidence: float = 1.0,
        allow_open_session_followup: bool = True,
        timestamp_s: Optional[float] = None,
    ) -> WakeDecision:
        """
        Valuta un testo trascritto (STT):
        - In `DEEP_SLEEP`: verifica esclusivamente il Fattore 2 della combinazione.
          Non instrada mai verso l'LLM se manca il Fattore 1.
        - In `AWAKE`: gestisce comandi di letargo, richiamo nominale ("Kestra")
          o flusso interattivo della sessione attiva.
        """
        now = timestamp_s if timestamp_s is not None else self._clock()
        cleaned = transcript.strip()
        if not cleaned:
            return WakeDecision(
                state=self._state,
                allow_llm_dispatch=False,
                transitioned=False,
                reason="empty_transcript",
            )

        # Verifica prima eventuale scadenza del timeout di inattività
        if self._state == SleepState.AWAKE:
            timeout_decision = self.check_inactivity_timeout(now_s=now)
            if timeout_decision.transitioned:
                # Ora siamo in DEEP_SLEEP: la frase corrente viene rivalutata come DEEP_SLEEP
                pass

        if self._state == SleepState.DEEP_SLEEP:
            semantic_ok = self.semantic_matcher.matches_unlock_passphrase(cleaned, stt_confidence)
            if not semantic_ok:
                return WakeDecision(
                    state=SleepState.DEEP_SLEEP,
                    allow_llm_dispatch=False,
                    transitioned=False,
                    reason="deep_sleep_passphrase_rejected",
                    semantic_matched=False,
                )

            self._last_semantic_match_s = now
            if self._is_two_factor_satisfied(now):
                return self._transition_to_awake(now, reason="two_factor_unlock_semantic_completed")

            return WakeDecision(
                state=SleepState.DEEP_SLEEP,
                allow_llm_dispatch=False,
                transitioned=False,
                reason="deep_sleep_factor2_armed_awaiting_acoustic_signature",
                semantic_matched=True,
            )

        # Stato AWAKE (ACTIVE_AWARENESS)
        norm = _normalize_text(cleaned)
        if any(cmd in norm for cmd in self._sleep_commands):
            return self.force_sleep(reason="explicit_sleep_command", now_s=now)

        nominal_hit, command_body = self.semantic_matcher.extract_nominal_command(cleaned)
        if nominal_hit:
            self._last_activity_s = now
            return WakeDecision(
                state=SleepState.AWAKE,
                allow_llm_dispatch=bool(command_body),
                transitioned=False,
                reason="awake_nominal_trigger" if command_body else "awake_nominal_ping_only",
                cleaned_utterance=command_body,
                semantic_matched=True,
                earcon_hint="LOW_FREQ_ACK" if not command_body else None,
            )

        if allow_open_session_followup:
            self._last_activity_s = now
            return WakeDecision(
                state=SleepState.AWAKE,
                allow_llm_dispatch=True,
                transitioned=False,
                reason="awake_active_session_flow",
                cleaned_utterance=cleaned,
            )

        return WakeDecision(
            state=SleepState.AWAKE,
            allow_llm_dispatch=False,
            transitioned=False,
            reason="awake_ignored_without_nominal_trigger",
        )

    def check_inactivity_timeout(self, now_s: Optional[float] = None) -> WakeDecision:
        """
        Controlla l'inattività temporale e, se superata la soglia dinamica
        guidata da `energy_arousal`, riporta Kestra in `DEEP_SLEEP`.
        """
        now = now_s if now_s is not None else self._clock()
        if self._state == SleepState.DEEP_SLEEP:
            return WakeDecision(
                state=SleepState.DEEP_SLEEP,
                allow_llm_dispatch=False,
                transitioned=False,
                reason="already_deep_sleep",
            )

        idle_s = max(0.0, now - self._last_activity_s)
        # Aggiorna lo stato interno con il passare del tempo in inattività
        self.mental_state.update_state(
            StateEventType.IDLE_TICK,
            payload={"idle_seconds": idle_s},
            dt_seconds=None,
        )
        timeout_s = self.compute_dynamic_timeout_s()
        if idle_s >= timeout_s:
            return self.force_sleep(
                reason=f"inactivity_timeout_reached({idle_s:.1f}s>={timeout_s:.1f}s)",
                now_s=now,
            )

        return WakeDecision(
            state=SleepState.AWAKE,
            allow_llm_dispatch=False,
            transitioned=False,
            reason=f"awake_within_timeout({idle_s:.1f}s/{timeout_s:.1f}s)",
        )

    def force_sleep(self, reason: str = "manual_sleep", now_s: Optional[float] = None) -> WakeDecision:
        """Transizione immediata verso DEEP_SLEEP con azzeramento dei latch 2FA."""
        now = now_s if now_s is not None else self._clock()
        was_awake = self._state != SleepState.DEEP_SLEEP
        self._state = SleepState.DEEP_SLEEP
        self._last_acoustic_match_s = None
        self._last_semantic_match_s = None
        self._last_activity_s = now

        if was_awake:
            self.mental_state.update_state(StateEventType.SLEEP_ENTER, payload={"intensity": 1.0})

        return WakeDecision(
            state=SleepState.DEEP_SLEEP,
            allow_llm_dispatch=False,
            transitioned=was_awake,
            reason=reason,
            earcon_hint="LOW_FREQ_SLEEP_DROP" if was_awake else None,
        )

    def _is_two_factor_satisfied(self, now_s: float) -> bool:
        if self._last_acoustic_match_s is None or self._last_semantic_match_s is None:
            return False
        window = self.config.two_factor_window_s
        acoustic_fresh = (now_s - self._last_acoustic_match_s) <= window
        semantic_fresh = (now_s - self._last_semantic_match_s) <= window
        pair_close = abs(self._last_acoustic_match_s - self._last_semantic_match_s) <= window
        return acoustic_fresh and semantic_fresh and pair_close

    def _transition_to_awake(self, now_s: float, reason: str) -> WakeDecision:
        self._state = SleepState.AWAKE
        self._last_acoustic_match_s = None
        self._last_semantic_match_s = None
        self._last_activity_s = now_s
        self.mental_state.update_state(StateEventType.WAKE_UNLOCK, payload={"intensity": 1.0})
        return WakeDecision(
            state=SleepState.AWAKE,
            allow_llm_dispatch=False,
            transitioned=True,
            reason=reason,
            acoustic_matched=True,
            semantic_matched=True,
            earcon_hint="LOW_FREQ_WAKE_ACK",
        )
