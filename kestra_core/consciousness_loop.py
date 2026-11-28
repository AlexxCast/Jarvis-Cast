"""
consciousness_loop.py — Ciclo Continuo di Pensiero, Introspezione e Watchdog di Kestra.

Architettura (a 0 token su modello locale / RTX 5070):
- Mentre Kestra è in `SleepState.AWAKE`:
  1. Applica decadimento neurochimico + aggiorna `KestraMentalState`.
  2. Esegue il **Watchdog** su processi OS e modelli cloud:
     - Se rileva un guasto/stallo, perturba la chimica (Cortisolo + Noradrenalina),
       consulta `AdaptiveMemory` per cambiare strategia automaticamente o riavviare
       il processo, e chiede al Capo solo se tutte le alternative note falliscono.
  3. Esegue un battito di **Introspezione silenziosa**:
     - Legge il core di conoscenza (`KnowledgeGraphStore`) + gli eventi recenti.
     - Formula un `ThoughtAppraisal` -> `Emozione + Chimica + Pensiero = Sentimento`
       -> aggiorna lentamente lo `Stato d'animo (Mood)`.
     - Aggiorna subito i coefficienti di `ActivationSteeringEngine` (modifica i layer
       prima della prossima interazione).
  3b. Ogni tanto (se c'è un `thought_generator`) il pensiero lo scrive il modello locale
     stesso, partendo da umore, ricordi recenti e profilo: non più solo frasi fisse.
  4. Inoltra eventuali proposte proattive di `SelfEvolutionEngine` al canale testuale
     (Strict Audio Mute: TTS = MUTE).
- Quando entra in `SleepState.DEEP_SLEEP`:
  - Ferma il pensiero LLM (0 GPU).
  - Se esistono lezioni del Capo non ancora consolidate, esporta il dataset JSONL
    tramite `SleepLoRAConsolidator`. Le lezioni restano nel prompt finché non le
    addestra davvero `lora_trainer.py` (prima sparivano senza essere mai addestrate).
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import time
from typing import Awaitable, Callable, Dict, List, Optional, Sequence

from .adaptive_memory import AdaptiveMemory
from .kestra_state import KestraMentalState
from .knowledge_graph import KnowledgeGraphStore
from .neural_steering import SleepLoRAConsolidator
from .neurochemistry import FeelingState, NeurochemicalEngine, ThoughtAppraisal
from .orchestrator import EarconCue, StrictOutputPolicyEnforcer, TextSink, TextUIOutput
from .self_evolution import ContextObservation, ContextWatcher, FixProposal, SelfEvolutionEngine
from .wake_pipeline import SleepState, WakePipeline


_POSITIVE = ("seren", "felic", "content", "tranquill", "curios", "grata", "grato", "bene", "carica", "entusias", "fiera", "orgoglio", "calma", "voglia")
_NEGATIVE = ("preoccup", "ansia", "ansios", "triste", "stanc", "frustr", "paura", " sola", "vuot", "dubbi", "inquiet", "nervos", " male")
_NOVELTY = ("?", "chissà", "mi chiedo", "idea", "potrei", "proporre", "scoprire", "nuov")


def appraise_thought_text(text: str) -> "tuple[float, float, float]":
    """(valenza, attivazione, novità) di un pensiero in italiano, con un semplice conteggio di parole."""
    low = str(text or "").lower()
    pos = sum(low.count(w) for w in _POSITIVE)
    neg = sum(low.count(w) for w in _NEGATIVE)
    nov = sum(low.count(w) for w in _NOVELTY)
    valence = max(-0.3, min(0.3, 0.1 * (pos - neg)))
    arousal = max(-0.1, min(0.25, 0.05 * (nov + neg) - 0.05))
    novelty = max(0.05, min(0.6, 0.05 + 0.15 * nov))
    return valence, arousal, novelty


@dataclass(frozen=True)
class ProcessHealthStatus:
    """Stato di salute di un processo locale o di un modello/servizio monitorato."""

    name: str
    healthy: bool
    error: str = ""
    available_recovery_methods: Sequence[str] = ("restart_process", "switch_fallback_model")


HealthProbe = Callable[[], Awaitable[Sequence[ProcessHealthStatus]] | Sequence[ProcessHealthStatus]]
RecoveryExecutor = Callable[[str, str], Awaitable[bool] | bool]
SteeringRefreshHook = Callable[[Dict[str, float]], None]
# Riceve il contesto (profilo + umore + ricordi) e ritorna il pensiero scritto dal modello, o None.
ThoughtGenerator = Callable[[str], Awaitable[Optional[str]]]


@dataclass(frozen=True)
class ConsciousnessBeatReport:
    """Telemetria di un singolo battito del loop di coscienza."""

    sleep_state: SleepState
    feeling: Optional[FeelingState]
    recovered_processes: List[str]
    help_requests: List[str]
    proactive_proposals: List[FixProposal]
    lora_dataset_exported: Optional[str] = None


class ConsciousnessLoop:
    """
    Motore continuo di introspezione, vigilanza e auto-adattamento di Kestra.
    Progettato per girare in background a 0 token sul modello locale.
    """

    def __init__(
        self,
        neuro: NeurochemicalEngine,
        mental_state: KestraMentalState,
        wake_pipeline: WakePipeline,
        adaptive_memory: AdaptiveMemory,
        knowledge_graph: KnowledgeGraphStore,
        context_watcher: Optional[ContextWatcher] = None,
        self_evolution: Optional[SelfEvolutionEngine] = None,
        sleep_consolidator: Optional[SleepLoRAConsolidator] = None,
        health_probe: Optional[HealthProbe] = None,
        recovery_executor: Optional[RecoveryExecutor] = None,
        steering_refresh_hook: Optional[SteeringRefreshHook] = None,
        text_sinks: Optional[Sequence[TextSink]] = None,
        beat_interval_s: float = 5.0,
        thought_generator: Optional[ThoughtGenerator] = None,
        thought_interval_s: float = 900.0,
        thought_context_provider: Optional[Callable[[], str]] = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.neuro = neuro
        self.mental_state = mental_state
        self.wake_pipeline = wake_pipeline
        self.adaptive_memory = adaptive_memory
        self.knowledge_graph = knowledge_graph
        self.context_watcher = context_watcher or ContextWatcher()
        self.self_evolution = self_evolution
        self.sleep_consolidator = sleep_consolidator
        self._health_probe = health_probe
        self._recovery_executor = recovery_executor
        self._steering_refresh_hook = steering_refresh_hook
        self._text_sinks = list(text_sinks or [])
        self.policy_enforcer = StrictOutputPolicyEnforcer()
        self.beat_interval_s = max(0.2, beat_interval_s)
        self._running = False
        self._thought_journal: List[FeelingState] = []
        self._thought_generator = thought_generator
        self.thought_interval_s = max(0.0, float(thought_interval_s))
        self._thought_context_provider = thought_context_provider
        self._clock = clock
        self._last_generated_at: Optional[float] = None
        self.last_thought_was_generated = False

    @property
    def thought_journal(self) -> Sequence[FeelingState]:
        return tuple(self._thought_journal)

    async def step_once(self) -> ConsciousnessBeatReport:
        """Esegue un singolo battito deterministico del ciclo di coscienza."""
        # 1. Verifica timeout inattività della WakePipeline
        self.wake_pipeline.check_inactivity_timeout()

        # 2. In DEEP_SLEEP: zero ragionamento LLM; eventuale consolidamento lezioni LoRA
        if self.wake_pipeline.state == SleepState.DEEP_SLEEP:
            self.neuro.decay()
            self.neuro.sync_into_mental_state(self.mental_state)
            exported_path: Optional[str] = None
            if self.sleep_consolidator is not None:
                lessons = self.adaptive_memory.get_unconsolidated_lessons(limit=25)
                if lessons:
                    # Solo esportazione: le lezioni NON vengono segnate come consolidate qui, perché nei
                    # pesi entrano solo quando `lora_trainer.py` addestra davvero l'adattatore.
                    out = self.sleep_consolidator.export_training_dataset(lessons)
                    if out is not None:
                        exported_path = str(out)
            return ConsciousnessBeatReport(
                sleep_state=SleepState.DEEP_SLEEP,
                feeling=None,
                recovered_processes=[],
                help_requests=[],
                proactive_proposals=[],
                lora_dataset_exported=exported_path,
            )

        # 3. Stato AWAKE: Watchdog processi/modelli + adattamento automatico strategie
        recovered: List[str] = []
        help_requests: List[str] = []
        proactive_proposals: List[FixProposal] = []
        threat_score = 0.0
        mastery_score = 0.0

        if self._health_probe is not None:
            raw_statuses = self._health_probe()
            statuses = await raw_statuses if asyncio.iscoroutine(raw_statuses) else raw_statuses
            for status in statuses:
                if status.healthy:
                    continue

                self.neuro.apply_stimulus("process_crash", intensity=1.0)
                threat_score = max(threat_score, 0.7)
                situation = f"recovery:{status.name}"
                choice = self.adaptive_memory.select_strategy(
                    situation_key=situation,
                    available_methods=status.available_recovery_methods,
                )

                if choice.needs_user_help or choice.method_name is None:
                    msg = (
                        f"[KESTRA WATCHDOG] '{status.name}' è bloccato ({status.error or 'errore'}) "
                        "e tutti i metodi di ripristino noti hanno fallito. Come vuoi che lo risolva? "
                        "Appena me lo spieghi lo memorizzo per le prossime volte."
                    )
                    help_requests.append(msg)
                    await self._notify_ui(msg, earcon=EarconCue.LOW_FREQ_TOOL_ERROR)
                    # Segnala anche al ContextWatcher per eventuale auto-fix codice
                    proposal = self.context_watcher.observe(
                        ContextObservation(
                            category="process_hang",
                            summary=f"Il servizio '{status.name}' continua a fallire: {status.error}",
                            severity=0.85,
                        )
                    )
                    if proposal:
                        proactive_proposals.append(proposal)
                        await self._dispatch_proposal(proposal)
                    continue

                if self._recovery_executor is not None:
                    exec_res = self._recovery_executor(status.name, choice.method_name)
                    ok = await exec_res if asyncio.iscoroutine(exec_res) else bool(exec_res)
                    if ok:
                        self.adaptive_memory.record_success(situation, choice.method_name)
                        self.neuro.apply_stimulus("problem_solved", intensity=1.0)
                        recovered.append(f"{status.name}->{choice.method_name}")
                        mastery_score = max(mastery_score, 0.75)
                    else:
                        self.adaptive_memory.record_failure(
                            situation, choice.method_name, status.error or "recovery_failed"
                        )

        # 4. Introspezione silenziosa: Emozione + Chimica + Pensiero = Sentimento -> Mood
        identity_ctx = self.knowledge_graph.user_identity_summary(max_nodes=5)
        thought_summary = self._formulate_inner_thought(
            identity_ctx=identity_ctx,
            recovered=recovered,
            help_requests=help_requests,
        )
        self.last_thought_was_generated = False
        if not help_requests and not recovered:
            generated = await self._maybe_generate_thought(identity_ctx)
            if generated:
                thought_summary = generated
                self.last_thought_was_generated = True
        valence_shift = 0.35 if recovered else (-0.30 if help_requests else 0.05)
        arousal_shift = 0.25 if (recovered or help_requests) else -0.05
        novelty = 0.2 if proactive_proposals else 0.05
        if self.last_thought_was_generated:
            # Il pensiero scritto dal modello retroagisce sulla chimica: un pensiero sereno alza la valenza,
            # uno preoccupato la abbassa, una domanda o un'idea alza la curiosità.
            valence_shift, arousal_shift, novelty = appraise_thought_text(thought_summary)
        appraisal = ThoughtAppraisal(
            summary=thought_summary,
            valence_shift=valence_shift,
            arousal_shift=arousal_shift,
            threat_level=threat_score,
            novelty_level=novelty,
            mastery_level=mastery_score,
        )
        feeling = self.neuro.synthesize_feeling(appraisal)
        self.neuro.sync_into_mental_state(self.mental_state)
        self._thought_journal.append(feeling)
        if len(self._thought_journal) > 100:
            self._thought_journal = self._thought_journal[-100:]

        # 5. Ricalibra subito gli hook PyTorch / pesi Dynamic LoRA
        if self._steering_refresh_hook is not None:
            self._steering_refresh_hook(feeling.steering_vector_weights)

        return ConsciousnessBeatReport(
            sleep_state=SleepState.AWAKE,
            feeling=feeling,
            recovered_processes=recovered,
            help_requests=help_requests,
            proactive_proposals=proactive_proposals,
        )

    async def observe_context_event(self, observation: ContextObservation) -> Optional[FixProposal]:
        """Riceve un evento dall'ambiente OS/HUD e, se rileva un problema, propone subito un fix."""
        proposal = self.context_watcher.observe(observation)
        if proposal is not None:
            self.neuro.apply_stimulus("self_evolution_idea", intensity=0.8)
            await self._dispatch_proposal(proposal)
        return proposal

    async def run_forever(self) -> None:
        self._running = True
        while self._running:
            await self.step_once()
            await asyncio.sleep(self.beat_interval_s)

    def stop(self) -> None:
        self._running = False

    async def _dispatch_proposal(self, proposal: FixProposal) -> None:
        if self.self_evolution is not None:
            self.self_evolution.register_proposal(proposal)
        await self._notify_ui(f"[KESTRA AUTOCONSAPEVOLEZZA] {proposal.user_prompt_text}")

    async def _notify_ui(self, text: str, earcon: Optional[EarconCue] = None) -> None:
        ui_out = self.policy_enforcer.enforce(
            text=text,
            state_vector=self.mental_state.snapshot().as_vector(),
            earcon=earcon,
        )
        for sink in self._text_sinks:
            res = sink(ui_out)
            if asyncio.iscoroutine(res):
                await res

    async def _maybe_generate_thought(self, identity_ctx: str) -> Optional[str]:
        """Fa scrivere il pensiero al modello locale, al massimo una volta ogni `thought_interval_s`."""
        if self._thought_generator is None or self.thought_interval_s <= 0:
            return None
        now = self._clock()
        if self._last_generated_at is not None and now - self._last_generated_at < self.thought_interval_s:
            return None
        tel = self.neuro.telemetry()
        axes = tel.get("axes", {})
        emotions = tel.get("basic_emotions", {})
        nomi = {"fear": "paura", "anger": "rabbia", "sadness": "tristezza", "joy": "gioia", "disgust": "disgusto", "surprise": "sorpresa"}
        dominante = max(emotions, key=lambda k: emotions[k]) if emotions else "joy"
        parts = [identity_ctx.strip()]
        parts.append(
            f"Il tuo stato interno adesso: valenza {float(axes.get('valence', 0.0)):+.2f}, "
            f"attivazione {float(axes.get('arousal', 0.0)):.2f}, emozione più forte: {nomi.get(dominante, dominante)}."
        )
        if self._thought_context_provider is not None:
            try:
                extra = str(self._thought_context_provider() or "").strip()
            except Exception:
                extra = ""
            if extra:
                parts.append(extra)
        try:
            text = await self._thought_generator("\n".join(p for p in parts if p))
        except Exception:
            return None
        # Il tentativo conta comunque: se la GPU è occupata non riprova a ogni battito.
        self._last_generated_at = now
        clean = " ".join(str(text or "").split()).strip().strip('"')
        if not clean or clean.startswith("{"):
            return None
        return clean[:400]

    @staticmethod
    def _formulate_inner_thought(
        identity_ctx: str,
        recovered: Sequence[str],
        help_requests: Sequence[str],
    ) -> str:
        if help_requests:
            return "Rilevato blocco non risolto in autonomia: richiesta guida al Capo per apprendimento."
        if recovered:
            return f"Ripristino autonomo riuscito ({', '.join(recovered)}): sistema stabile."
        first_line = identity_ctx.splitlines()[1] if len(identity_ctx.splitlines()) > 1 else "contesto base"
        return f"Monitoraggio attivo e coerente con il profilo ({first_line[:60]})."
