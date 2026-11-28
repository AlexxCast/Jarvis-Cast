"""
orchestrator.py — Orchestratore Disaccoppiato di Kestra (Tool-Augmented + Strict Audio Mute).

Architettura:
1. Separazione netta tra:
   - Reasoning Engine (LLM ad alto livello, condizionato dal vettore omeostatico
     e dai SamplingConstraints di `kestra_state.py`).
   - Operational Sub-Agents / Deterministic Tools (`ToolRegistry`), invocati via
     Function Calling per shell, avvio app, automazione OS e script locali.
2. Enforcing tassativo della politica di output:
   - **TTS = MUTE**: nessun componente (Reasoning Engine, tool o adapter) può
     emettere sintesi vocale.
   - Tutti i payload verbali/informativi sono instradati esclusivamente a canali
     testuali (HUD / UI / stream console).
   - Unico feedback sonoro ammesso: `EarconCue` non verbali a bassa frequenza.
3. Onestà operativa e sicurezza (coerenti con Jarvis-Cast):
   - Azioni contrassegnate `irreversible=True` richiedono conferma esplicita.
   - Nessuna azione viene dichiarata riuscita se il tool non restituisce `executed=True`.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from enum import Enum
import logging
import subprocess
import time
from typing import Any, Awaitable, Callable, Dict, List, Mapping, Optional, Protocol, Sequence, Tuple

from .kestra_state import (
    KestraMentalState,
    SamplingConstraints,
    StateEventType,
    StateSnapshot,
)
from .wake_pipeline import AcousticFrame, SleepState, WakeDecision, WakePipeline

logger = logging.getLogger("kestra.orchestrator")


# ---------------------------------------------------------------------------
# Politica di Output: STRICT AUDIO MUTE (TTS = MUTE)
# ---------------------------------------------------------------------------


class AudioMuteViolationError(RuntimeError):
    """Sollevata se un componente tenta di instradare output verbale verso TTS."""


class EarconCue(str, Enum):
    """
    Unici segnali acustici consentiti: cue non verbali a bassa frequenza.
    Nessun parlato sintetizzato è ammesso.
    """

    LOW_FREQ_WAKE_ACK = "earcon:180hz:90ms"
    LOW_FREQ_ACK = "earcon:160hz:60ms"
    LOW_FREQ_SLEEP_DROP = "earcon:110hz:110ms"
    LOW_FREQ_TOOL_ERROR = "earcon:135hz:120ms"


@dataclass(frozen=True)
class TextUIOutput:
    """
    Payload di output strettamente testuale destinato a HUD / UI / console.
    Non espone alcun campo TTS o audio parlato.
    """

    text: str
    channel: str = "hud_text_stream"
    state_vector: Dict[str, float] = field(default_factory=dict)
    earcon: Optional[EarconCue] = None
    requires_confirmation: bool = False
    pending_tool_call_id: Optional[str] = None
    timestamp_s: float = field(default_factory=time.time)


@dataclass(frozen=True)
class ToolCallRequest:
    """Richiesta di esecuzione di un sub-agente/tool deterministico."""

    call_id: str
    tool_name: str
    arguments: Dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class ToolExecutionResult:
    """Esito verificabile e silenzioso di un tool deterministico di sistema."""

    call_id: str
    tool_name: str
    executed: bool
    silent: bool = True
    exit_code: int = 0
    output_summary: str = ""
    error: Optional[str] = None
    awaiting_confirmation: bool = False


@dataclass(frozen=True)
class ReasoningDecision:
    """
    Decisione restituita dal Reasoning Engine.
    Può richiedere l'invocazione di uno o più tool operativi oppure emettere
    una risposta testuale finale.
    """

    text_response: str = ""
    tool_calls: Tuple[ToolCallRequest, ...] = ()
    # Campi proibiti monitorati dal guardiano StrictAudioMute
    metadata: Dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class OrchestratorOutput:
    """Risultato completo di un ciclo di orchestrazione."""

    sleep_state: SleepState
    handled: bool
    ui_output: Optional[TextUIOutput] = None
    tool_results: Tuple[ToolExecutionResult, ...] = ()
    state_snapshot: Optional[StateSnapshot] = None
    reason: str = ""


class StrictOutputPolicyEnforcer:
    """
    Guardiano architetturale che garantisce il vincolo tassativo TTS = MUTE.

    - Blocca qualsiasi chiave/canale di sintesi vocale nei payload.
    - Permette solo `TextUIOutput` su canali testuali e cue `EarconCue` non verbali.
    """

    FORBIDDEN_METADATA_KEYS = frozenset(
        {"tts", "tts_text", "speak", "voice_reply", "audio_speech", "ssml"}
    )
    ALLOWED_TEXT_CHANNELS = frozenset({"hud_text_stream", "ui_panel", "console_stream"})

    def enforce(
        self,
        text: str,
        state_vector: Dict[str, float],
        channel: str = "hud_text_stream",
        earcon: Optional[EarconCue] = None,
        metadata: Optional[Mapping[str, Any]] = None,
        requires_confirmation: bool = False,
        pending_tool_call_id: Optional[str] = None,
    ) -> TextUIOutput:
        if channel not in self.ALLOWED_TEXT_CHANNELS:
            raise AudioMuteViolationError(
                f"Canale di output non consentito dalla politica Strict Audio Mute: '{channel}'."
            )

        if metadata:
            forbidden_found = self.FORBIDDEN_METADATA_KEYS.intersection(
                k.lower() for k in metadata.keys()
            )
            if forbidden_found:
                raise AudioMuteViolationError(
                    f"Tentativo di emissione TTS bloccato (chiavi proibite: {sorted(forbidden_found)})."
                )

        if earcon is not None and not isinstance(earcon, EarconCue):
            raise AudioMuteViolationError(
                "Sono consentiti esclusivamente cue acustici non verbali definiti in EarconCue."
            )

        return TextUIOutput(
            text=text.strip(),
            channel=channel,
            state_vector=dict(state_vector),
            earcon=earcon,
            requires_confirmation=requires_confirmation,
            pending_tool_call_id=pending_tool_call_id,
        )


# ---------------------------------------------------------------------------
# Contratti per Reasoning Engine e Operational Sub-Agents (Tool Use)
# ---------------------------------------------------------------------------


class OperationalTool(Protocol):
    """Interfaccia per sub-agenti / tool operativi deterministici (sempre silenziosi)."""

    name: str
    description: str
    irreversible: bool

    def schema(self) -> Dict[str, Any]:
        """Schema JSON degli argomenti per Function Calling."""
        ...

    async def execute(self, arguments: Mapping[str, Any], call_id: str) -> ToolExecutionResult:
        """Esegue il comando operativo in modo deterministico e silenzioso."""
        ...


class ReasoningBackend(Protocol):
    """Interfaccia disaccoppiata per il modello LLM di ragionamento ad alto livello."""

    async def decide(
        self,
        user_input: str,
        state_context_block: str,
        sampling: SamplingConstraints,
        tool_schemas: Sequence[Dict[str, Any]],
        tool_history: Sequence[ToolExecutionResult],
    ) -> ReasoningDecision:
        """Produce una decisione (tool call o risposta testuale finale)."""
        ...


TextSink = Callable[[TextUIOutput], Awaitable[None] | None]
EarconSink = Callable[[EarconCue], Awaitable[None] | None]


class ToolRegistry:
    """Registro centrale dei tool operativi deterministici delegabili da Kestra."""

    def __init__(self) -> None:
        self._tools: Dict[str, OperationalTool] = {}

    def register(self, tool: OperationalTool) -> None:
        if not tool.name or not tool.name.strip():
            raise ValueError("Il nome del tool non può essere vuoto.")
        self._tools[tool.name] = tool

    def get(self, name: str) -> Optional[OperationalTool]:
        return self._tools.get(name)

    def schemas(self) -> List[Dict[str, Any]]:
        return [
            {
                "name": tool.name,
                "description": tool.description,
                "irreversible": tool.irreversible,
                "parameters": tool.schema(),
            }
            for tool in self._tools.values()
        ]


# ---------------------------------------------------------------------------
# Esempi di Tool Deterministici di Sistema (estendibili per Windows / Android)
# ---------------------------------------------------------------------------


class SafeLocalScriptTool:
    """
    Tool operativo deterministico per l'esecuzione di script locali approvati
    tramite allowlist (mai shell arbitraria non filtrata).
    """

    def __init__(
        self,
        allowed_scripts: Mapping[str, Sequence[str]],
        timeout_s: float = 15.0,
        irreversible: bool = False,
    ) -> None:
        self.name = "run_local_script"
        self.description = "Esegue uno script locale deterministico registrato in allowlist."
        self.irreversible = irreversible
        self._allowed_scripts = {k: list(v) for k, v in allowed_scripts.items()}
        self._timeout_s = timeout_s

    def schema(self) -> Dict[str, Any]:
        return {
            "type": "object",
            "properties": {
                "script_id": {"type": "string", "enum": sorted(self._allowed_scripts.keys())},
            },
            "required": ["script_id"],
        }

    async def execute(self, arguments: Mapping[str, Any], call_id: str) -> ToolExecutionResult:
        script_id = str(arguments.get("script_id", "")).strip()
        cmd = self._allowed_scripts.get(script_id)
        if not cmd:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=False,
                silent=True,
                exit_code=127,
                error=f"Script '{script_id}' non presente in allowlist.",
            )

        def _run() -> subprocess.CompletedProcess[str]:
            return subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=self._timeout_s,
                check=False,
            )

        try:
            completed = await asyncio.to_thread(_run)
            ok = completed.returncode == 0
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=ok,
                silent=True,
                exit_code=completed.returncode,
                output_summary=(completed.stdout or "").strip()[:400],
                error=(completed.stderr or "").strip()[:400] if not ok else None,
            )
        except Exception as exc:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=False,
                silent=True,
                exit_code=-1,
                error=f"Errore esecuzione script: {exc}",
            )


# ---------------------------------------------------------------------------
# Loop Principale di Orchestrazione
# ---------------------------------------------------------------------------


class KestraOrchestrator:
    """
    Orchestratore autonomo core di Kestra.

    Coordina:
    - `WakePipeline` (DEEP_SLEEP a zero LLM -> AWAKE via doppio fattore).
    - `KestraMentalState` (vettore omeostatico continuo + SamplingConstraints).
    - `ReasoningBackend` (alto livello) + `ToolRegistry` (sub-agenti deterministici).
    - `StrictOutputPolicyEnforcer` (routing rigorosamente text-only, TTS = MUTE).
    """

    def __init__(
        self,
        mental_state: KestraMentalState,
        wake_pipeline: WakePipeline,
        reasoning_backend: ReasoningBackend,
        tool_registry: Optional[ToolRegistry] = None,
        text_sinks: Optional[Sequence[TextSink]] = None,
        earcon_sink: Optional[EarconSink] = None,
        max_tool_rounds: int = 4,
    ) -> None:
        self.mental_state = mental_state
        self.wake_pipeline = wake_pipeline
        self.reasoning_backend = reasoning_backend
        self.tool_registry = tool_registry or ToolRegistry()
        self.policy_enforcer = StrictOutputPolicyEnforcer()
        self._text_sinks: List[TextSink] = list(text_sinks or [])
        self._earcon_sink = earcon_sink
        self._max_tool_rounds = max(1, max_tool_rounds)
        self._pending_confirmations: Dict[str, ToolCallRequest] = {}

    async def process_acoustic_frame(self, frame: AcousticFrame) -> OrchestratorOutput:
        """
        Instrada un frame audio a basso carico verso la WakePipeline.
        Non invoca mai il ReasoningBackend.
        """
        decision = self.wake_pipeline.ingest_acoustic_frame(frame)
        earcon = self._map_earcon(decision.earcon_hint)
        if earcon is not None:
            await self._emit_earcon(earcon)

        ui_out: Optional[TextUIOutput] = None
        if decision.transitioned and decision.state == SleepState.AWAKE:
            ui_out = self.policy_enforcer.enforce(
                text="[KESTRA] Risveglio completato (doppio fattore verificato). Sessione attiva.",
                state_vector=self.mental_state.snapshot().as_vector(),
                earcon=earcon,
            )
            await self._emit_text(ui_out)

        return OrchestratorOutput(
            sleep_state=decision.state,
            handled=decision.transitioned,
            ui_output=ui_out,
            state_snapshot=self.mental_state.snapshot(),
            reason=decision.reason,
        )

    async def process_stt_transcript(
        self,
        transcript: str,
        stt_confidence: float = 1.0,
        allow_open_session_followup: bool = True,
    ) -> OrchestratorOutput:
        """
        Elabora una trascrizione STT attraverso la pipeline gerarchica:
        - In DEEP_SLEEP: zero chiamate LLM; verifica solo il secondo fattore.
        - In AWAKE: aggiorna lo stato interno, esegue il loop Reasoning <-> Tool Use
          e pubblica la risposta esclusivamente via canale testuale (TTS = MUTE).
        """
        wake_decision: WakeDecision = self.wake_pipeline.ingest_transcript(
            transcript=transcript,
            stt_confidence=stt_confidence,
            allow_open_session_followup=allow_open_session_followup,
        )
        earcon = self._map_earcon(wake_decision.earcon_hint)
        if earcon is not None:
            await self._emit_earcon(earcon)

        # Transizione di stato appena avvenuta (risveglio 2FA o ingresso in letargo)
        if wake_decision.transitioned:
            status_msg = (
                "[KESTRA] Risveglio completato (doppio fattore verificato). Sessione attiva."
                if wake_decision.state == SleepState.AWAKE
                else "[KESTRA] Ingresso in DEEP_SLEEP. Computazione LLM sospesa."
            )
            ui_out = self.policy_enforcer.enforce(
                text=status_msg,
                state_vector=self.mental_state.snapshot().as_vector(),
                earcon=earcon,
            )
            await self._emit_text(ui_out)
            return OrchestratorOutput(
                sleep_state=wake_decision.state,
                handled=True,
                ui_output=ui_out,
                state_snapshot=self.mental_state.snapshot(),
                reason=wake_decision.reason,
            )

        # In DEEP_SLEEP o su input non instradabile: blocco totale verso l'LLM
        if wake_decision.state == SleepState.DEEP_SLEEP or not wake_decision.allow_llm_dispatch:
            return OrchestratorOutput(
                sleep_state=wake_decision.state,
                handled=False,
                state_snapshot=self.mental_state.snapshot(),
                reason=wake_decision.reason,
            )

        return await self._run_reasoning_cycle(wake_decision.cleaned_utterance)

    async def confirm_pending_tool(self, call_id: str, approved: bool) -> OrchestratorOutput:
        """
        Gestisce la conferma esplicita dell'utente per un'azione irreversibile
        messa in pausa dall'orchestratore.
        """
        pending = self._pending_confirmations.pop(call_id, None)
        if pending is None:
            ui_out = self.policy_enforcer.enforce(
                text=f"[KESTRA] Nessuna azione in attesa di conferma con id '{call_id}'.",
                state_vector=self.mental_state.snapshot().as_vector(),
            )
            await self._emit_text(ui_out)
            return OrchestratorOutput(
                sleep_state=self.wake_pipeline.state,
                handled=False,
                ui_output=ui_out,
                state_snapshot=self.mental_state.snapshot(),
                reason="pending_confirmation_not_found",
            )

        if not approved:
            ui_out = self.policy_enforcer.enforce(
                text=f"[KESTRA] Azione '{pending.tool_name}' annullata su richiesta.",
                state_vector=self.mental_state.snapshot().as_vector(),
            )
            await self._emit_text(ui_out)
            return OrchestratorOutput(
                sleep_state=self.wake_pipeline.state,
                handled=True,
                ui_output=ui_out,
                state_snapshot=self.mental_state.snapshot(),
                reason="irreversible_tool_rejected",
            )

        result = await self._execute_single_tool(pending, bypass_confirmation=True)
        status_text = (
            f"[KESTRA] Azione '{result.tool_name}' completata: {result.output_summary or 'OK'}"
            if result.executed
            else f"[KESTRA] Azione '{result.tool_name}' non riuscita: {result.error or 'errore sconosciuto'}"
        )
        earcon = None if result.executed else EarconCue.LOW_FREQ_TOOL_ERROR
        if earcon is not None:
            await self._emit_earcon(earcon)

        ui_out = self.policy_enforcer.enforce(
            text=status_text,
            state_vector=self.mental_state.snapshot().as_vector(),
            earcon=earcon,
        )
        await self._emit_text(ui_out)
        return OrchestratorOutput(
            sleep_state=self.wake_pipeline.state,
            handled=True,
            ui_output=ui_out,
            tool_results=(result,),
            state_snapshot=self.mental_state.snapshot(),
            reason="irreversible_tool_confirmed",
        )

    async def tick_idle(self) -> OrchestratorOutput:
        """
        Tick periodico del daemon: applica decadimento omeostatico e verifica
        il timeout di disingaggio verso DEEP_SLEEP.
        """
        decision = self.wake_pipeline.check_inactivity_timeout()
        earcon = self._map_earcon(decision.earcon_hint)
        if earcon is not None:
            await self._emit_earcon(earcon)

        ui_out: Optional[TextUIOutput] = None
        if decision.transitioned and decision.state == SleepState.DEEP_SLEEP:
            ui_out = self.policy_enforcer.enforce(
                text="[KESTRA] Disingaggio per inattività: ritorno in DEEP_SLEEP.",
                state_vector=self.mental_state.snapshot().as_vector(),
                earcon=earcon,
            )
            await self._emit_text(ui_out)

        return OrchestratorOutput(
            sleep_state=decision.state,
            handled=decision.transitioned,
            ui_output=ui_out,
            state_snapshot=self.mental_state.snapshot(),
            reason=decision.reason,
        )

    async def _run_reasoning_cycle(self, user_input: str) -> OrchestratorOutput:
        """Ciclo core di ragionamento con delega a tool operativi deterministici."""
        self.mental_state.update_state(
            StateEventType.USER_INTERACTION,
            payload={"intensity": 1.0, "novelty": 0.4},
        )

        tool_history: List[ToolExecutionResult] = []
        final_decision: Optional[ReasoningDecision] = None

        for _ in range(self._max_tool_rounds):
            sampling = self.mental_state.compute_sampling_constraints()
            state_block = self.mental_state.build_state_context_block()
            decision = await self.reasoning_backend.decide(
                user_input=user_input,
                state_context_block=state_block,
                sampling=sampling,
                tool_schemas=self.tool_registry.schemas(),
                tool_history=tuple(tool_history),
            )
            final_decision = decision

            if not decision.tool_calls:
                break

            # Esecuzione silenziosa dei tool deterministici richiesti
            for request in decision.tool_calls:
                result = await self._execute_single_tool(request, bypass_confirmation=False)
                tool_history.append(result)

                # Se un tool irreversibile richiede conferma, sospendiamo subito e chiediamo in UI testuale
                if result.awaiting_confirmation:
                    ui_out = self.policy_enforcer.enforce(
                        text=(
                            f"[KESTRA] Conferma richiesta prima di eseguire l'azione irreversibile "
                            f"'{request.tool_name}' (id: {request.call_id})."
                        ),
                        state_vector=self.mental_state.snapshot().as_vector(),
                        metadata=decision.metadata,
                        requires_confirmation=True,
                        pending_tool_call_id=request.call_id,
                    )
                    await self._emit_text(ui_out)
                    return OrchestratorOutput(
                        sleep_state=self.wake_pipeline.state,
                        handled=True,
                        ui_output=ui_out,
                        tool_results=tuple(tool_history),
                        state_snapshot=self.mental_state.snapshot(),
                        reason="awaiting_irreversible_confirmation",
                    )

        # Verifica di onestà operativa: se tutti i tool tentati sono falliti, lo segnaliamo esplicitamente
        reply_text = (final_decision.text_response if final_decision else "").strip()
        any_failed = any(not r.executed for r in tool_history)
        all_failed = bool(tool_history) and all(not r.executed for r in tool_history)
        earcon: Optional[EarconCue] = None

        if all_failed:
            earcon = EarconCue.LOW_FREQ_TOOL_ERROR
            await self._emit_earcon(earcon)
            errors = "; ".join(f"{r.tool_name}: {r.error or 'fallito'}" for r in tool_history)
            if not reply_text:
                reply_text = f"Non sono riuscita a completare l'operazione richiesta ({errors})."
            else:
                reply_text = f"{reply_text}\n[Stato operativo non completato: {errors}]"
        elif not reply_text and tool_history:
            done_names = ", ".join(r.tool_name for r in tool_history if r.executed)
            reply_text = f"Operazione eseguita ({done_names})."
        elif any_failed:
            failed_names = ", ".join(r.tool_name for r in tool_history if not r.executed)
            reply_text = f"{reply_text}\n[Nota operativa: non eseguito -> {failed_names}]"

        ui_out = self.policy_enforcer.enforce(
            text=reply_text or "Richiesta ricevuta.",
            state_vector=self.mental_state.snapshot().as_vector(),
            earcon=earcon,
            metadata=final_decision.metadata if final_decision else None,
        )
        await self._emit_text(ui_out)

        return OrchestratorOutput(
            sleep_state=self.wake_pipeline.state,
            handled=True,
            ui_output=ui_out,
            tool_results=tuple(tool_history),
            state_snapshot=self.mental_state.snapshot(),
            reason="reasoning_cycle_completed",
        )

    async def _execute_single_tool(
        self,
        request: ToolCallRequest,
        bypass_confirmation: bool,
    ) -> ToolExecutionResult:
        tool = self.tool_registry.get(request.tool_name)
        if tool is None:
            self.mental_state.update_state(StateEventType.TOOL_FAILURE, payload={"severity": 0.5})
            return ToolExecutionResult(
                call_id=request.call_id,
                tool_name=request.tool_name,
                executed=False,
                silent=True,
                exit_code=127,
                error=f"Tool '{request.tool_name}' non registrato.",
            )

        if tool.irreversible and not bypass_confirmation:
            self._pending_confirmations[request.call_id] = request
            return ToolExecutionResult(
                call_id=request.call_id,
                tool_name=tool.name,
                executed=False,
                silent=True,
                awaiting_confirmation=True,
                output_summary="In attesa di conferma esplicita dell'utente.",
            )

        try:
            result = await tool.execute(request.arguments, request.call_id)
        except Exception as exc:
            logger.exception("Errore imprevisto nell'esecuzione del tool '%s'", tool.name)
            result = ToolExecutionResult(
                call_id=request.call_id,
                tool_name=tool.name,
                executed=False,
                silent=True,
                exit_code=-1,
                error=str(exc),
            )

        # Aggiornamento omeostatico in base all'esito reale del tool
        if result.executed:
            self.mental_state.update_state(StateEventType.TOOL_SUCCESS, payload={"intensity": 1.0})
        else:
            self.mental_state.update_state(
                StateEventType.TOOL_FAILURE,
                payload={"intensity": 1.0, "severity": 0.75},
            )
        return result

    async def _emit_text(self, output: TextUIOutput) -> None:
        for sink in self._text_sinks:
            res = sink(output)
            if asyncio.iscoroutine(res):
                await res

    async def _emit_earcon(self, cue: EarconCue) -> None:
        if self._earcon_sink is None:
            return
        res = self._earcon_sink(cue)
        if asyncio.iscoroutine(res):
            await res

    @staticmethod
    def _map_earcon(hint: Optional[str]) -> Optional[EarconCue]:
        if not hint:
            return None
        mapping = {
            "LOW_FREQ_WAKE_ACK": EarconCue.LOW_FREQ_WAKE_ACK,
            "LOW_FREQ_ACK": EarconCue.LOW_FREQ_ACK,
            "LOW_FREQ_SLEEP_DROP": EarconCue.LOW_FREQ_SLEEP_DROP,
            "LOW_FREQ_TOOL_ERROR": EarconCue.LOW_FREQ_TOOL_ERROR,
        }
        return mapping.get(hint)
