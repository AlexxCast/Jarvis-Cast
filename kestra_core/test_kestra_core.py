"""
test_kestra_core.py — Suite completa di test unitari per Kestra Core.

Verifica:
- Spazio vettoriale omeostatico, clamping [0, 1], decadimento e SamplingConstraints.
- Motore neurochimico completo (7 ormoni, 6 emozioni, Valenza x Arousal, Sentimento, Stato d'animo).
- Pipeline gerarchica DEEP_SLEEP <-> AWAKE (2FA rigoroso e timeout dinamico).
- Memoria adattiva (cambio metodo automatico + apprendimento permanente dalle spiegazioni del Capo).
- Grafo di conoscenza locale (CRUD sicuro con storico + import JSON Jarvis-Cast).
- Autoconsapevolezza (ContextWatcher + proposta proattiva + SelfEvolutionEngine dry-run).
- ConsciousnessLoop (watchdog processi + consolidamento LoRA in DEEP_SLEEP).
- Orchestratore disaccoppiato + Strict Audio Mute (TTS = MUTE).
"""

from __future__ import annotations

import asyncio
from pathlib import Path
import tempfile
from typing import Any, Dict, List, Mapping, Optional, Sequence
import os
import unittest

# I test non toccano mai il Worker vero (niente sync, niente tunnel riavviati).
os.environ["KESTRA_NO_CLOUD"] = "1"

from kestra_core.adaptive_memory import AdaptiveMemory
from kestra_core.brain_client import UnifiedBrainClient
from kestra_core.brain_server import UnifiedBrainRuntime, create_brain_http_server
from kestra_core.consciousness_loop import ConsciousnessLoop, ProcessHealthStatus
from kestra_core.kestra_state import FormaMentis, KestraMentalState, StateEventType
from kestra_core.knowledge_graph import KnowledgeGraphStore
from kestra_core.neural_steering import SleepLoRAConsolidator
from kestra_core.neurochemistry import NeurochemicalEngine, ThoughtAppraisal
from kestra_core.orchestrator import (
    AudioMuteViolationError,
    KestraOrchestrator,
    ReasoningDecision,
    TextUIOutput,
    ToolCallRequest,
    ToolExecutionResult,
    ToolRegistry,
)
from kestra_core.self_evolution import ContextObservation, ContextWatcher, FixProposal, PatchBundle, SelfEvolutionEngine
from kestra_core.system_tools import GraphMemoryTool, OpenWebOrSearchTool, OpenWindowsAppTool
from kestra_core.vision_engine import VisionInspectTool
from kestra_core.neural_steering import LocalSteeredLLM
from kestra_core.wake_pipeline import AcousticFrame, SleepState, WakePipeline, WakePipelineConfig


class FakeClock:
    def __init__(self, start: float = 1000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> float:
        self.now += seconds
        return self.now


class MockTool:
    def __init__(self, name: str, irreversible: bool = False, should_succeed: bool = True) -> None:
        self.name = name
        self.description = f"Tool mock {name}"
        self.irreversible = irreversible
        self.should_succeed = should_succeed
        self.invocations: List[Mapping[str, Any]] = []

    def schema(self) -> Dict[str, Any]:
        return {"type": "object", "properties": {"target": {"type": "string"}}}

    async def execute(self, arguments: Mapping[str, Any], call_id: str) -> ToolExecutionResult:
        self.invocations.append(dict(arguments))
        return ToolExecutionResult(
            call_id=call_id,
            tool_name=self.name,
            executed=self.should_succeed,
            silent=True,
            exit_code=0 if self.should_succeed else 1,
            output_summary="eseguito" if self.should_succeed else "",
            error=None if self.should_succeed else "permesso negato",
        )


class ScriptedReasoningBackend:
    def __init__(self, decisions: Sequence[ReasoningDecision]) -> None:
        self._decisions = list(decisions)
        self.calls: int = 0

    async def decide(
        self,
        user_input: str,
        state_context_block: str,
        sampling: Any,
        tool_schemas: Sequence[Dict[str, Any]],
        tool_history: Sequence[ToolExecutionResult],
    ) -> ReasoningDecision:
        self.calls += 1
        if self._decisions:
            return self._decisions.pop(0)
        return ReasoningDecision(text_response=f"Eco testuale: {user_input}")


class MockCoderBackend:
    async def generate_patch(self, proposal: FixProposal, file_content: str) -> Optional[PatchBundle]:
        return PatchBundle(
            target_file=proposal.suspected_file,
            search_text="OLD_CODE",
            replace_text="NEW_CODE",
            explanation="Adatta la finestra ai limiti dello schermo",
        )


class TestKestraMentalState(unittest.TestCase):
    def test_clamping_and_homeostatic_decay(self) -> None:
        clock = FakeClock()
        base = FormaMentis.default_kestra()
        state = KestraMentalState(forma_mentis_base=base, clock=clock)

        for _ in range(6):
            state.update_state(StateEventType.SECURITY_ANOMALY, payload={"risk": 1.0, "intensity": 2.0})
        self.assertLessEqual(state.fear_paranoia, 1.0)
        self.assertGreater(state.fear_paranoia, base.fear_paranoia)

        before_fear = state.fear_paranoia
        state.apply_homeostatic_decay(dt_seconds=600.0)
        self.assertLess(state.fear_paranoia, before_fear)
        self.assertGreaterEqual(state.fear_paranoia, base.fear_paranoia)

    def test_sampling_constraints_compress_under_stress_and_paranoia(self) -> None:
        state = KestraMentalState()
        normal = state.compute_sampling_constraints()

        state.fear_paranoia = 0.92
        state.stress_load = 0.85
        tense = state.compute_sampling_constraints()

        self.assertLess(tense.temperature, normal.temperature)
        self.assertLess(tense.top_p, normal.top_p)


class TestNeurochemistry(unittest.TestCase):
    def test_full_neurochemical_model_and_feeling_to_mood(self) -> None:
        clock = FakeClock()
        neuro = NeurochemicalEngine(clock=clock)
        initial_mood_valence = neuro.mood.valence

        # Un crash alza cortisolo, noradrenalina, adrenalina e paura
        neuro.apply_stimulus("process_crash", intensity=1.2)
        self.assertGreater(neuro.chem.cortisol, neuro.baseline.cortisol)
        self.assertGreater(neuro.chem.noradrenaline, neuro.baseline.noradrenaline)

        # Emozione + Chimica + Pensiero = Sentimento -> aggiorna Mood
        feeling = neuro.synthesize_feeling(
            ThoughtAppraisal(summary="Errore ricorrente sul modulo audio", valence_shift=-0.6, threat_level=0.7)
        )
        self.assertLess(neuro.mood.valence, initial_mood_valence)
        self.assertIn("cautious_verification", feeling.steering_vector_weights)

        # Proiezione verso KestraMentalState
        ms = KestraMentalState(clock=clock)
        neuro.sync_into_mental_state(ms)
        self.assertGreater(ms.stress_load, 0.2)


class TestAdaptiveMemoryAndGraph(unittest.TestCase):
    def test_strategy_switching_and_permanent_user_learning(self) -> None:
        mem = AdaptiveMemory(db_path=":memory:")
        methods = ["method_a", "method_b"]

        c1 = mem.select_strategy("open_window", methods)
        self.assertEqual(c1.method_name, "method_a")

        # method_a fallisce 2 volte -> cambia da sola su method_b
        mem.record_failure("open_window", "method_a", "timeout")
        mem.record_failure("open_window", "method_a", "timeout")
        c2 = mem.select_strategy("open_window", methods)
        self.assertEqual(c2.method_name, "method_b")

        # Anche method_b fallisce 2 volte -> chiede aiuto al Capo
        mem.record_failure("open_window", "method_b", "access denied")
        mem.record_failure("open_window", "method_b", "access denied")
        c3 = mem.select_strategy("open_window", methods)
        self.assertTrue(c3.needs_user_help)

        # Il Capo spiega il metodo corretto -> da ora lo applica senza chiedere
        mem.learn_from_user_explanation(
            situation_key="open_window",
            correct_method="method_b",
            user_explanation="Usa method_b con flag elevated=True",
            wrong_method="method_a",
            correct_parameters={"elevated": True},
        )
        c4 = mem.select_strategy("open_window", methods)
        self.assertFalse(c4.needs_user_help)
        self.assertEqual(c4.source, "user_taught")
        self.assertEqual(c4.parameters, {"elevated": True})
        self.assertEqual(len(mem.get_unconsolidated_lessons()), 1)
        mem.close()

    def test_knowledge_graph_crud_and_cloud_import(self) -> None:
        graph = KnowledgeGraphStore(db_path=":memory:")
        imported = graph.import_jarvis_graph_payload(
            {
                "nodes": [
                    {"id": "n1", "area": "identita", "label": "Alessio", "content": "Vive a Klagenfurt"},
                    {"id": "n2", "area": "progetti", "label": "Kestra OS", "content": "Desktop AI su Windows"},
                ]
            }
        )
        self.assertEqual(imported, 2)
        self.assertIn("Alessio", graph.user_identity_summary())

        # Modifica libera + soft delete sicuro
        graph.upsert_node("n3", area="preferenze", label="Silenzio", content="Risposte solo testo")
        self.assertEqual(len(graph.pending_dirty_nodes()), 1)
        self.assertTrue(graph.soft_delete_node("n3"))
        self.assertIsNone(graph.get_node("n3"))
        self.assertIsNotNone(graph.get_node("n3", include_deleted=True))
        graph.close()


class TestWakeAndConsciousnessAndEvolution(unittest.TestCase):
    def test_two_factor_unlock_watchdog_and_deep_sleep_consolidation(self) -> None:
        async def _run() -> None:
            clock = FakeClock()
            neuro = NeurochemicalEngine(clock=clock)
            state = KestraMentalState(clock=clock)
            pipe = WakePipeline(mental_state=state, config=WakePipelineConfig(), clock=clock)
            mem = AdaptiveMemory(db_path=":memory:")
            graph = KnowledgeGraphStore(db_path=":memory:")

            with tempfile.TemporaryDirectory() as tmpdir:
                consolidator = SleepLoRAConsolidator(models_dir=Path(tmpdir))
                emitted: List[TextUIOutput] = []

                loop = ConsciousnessLoop(
                    neuro=neuro,
                    mental_state=state,
                    wake_pipeline=pipe,
                    adaptive_memory=mem,
                    knowledge_graph=graph,
                    sleep_consolidator=consolidator,
                    health_probe=lambda: [
                        ProcessHealthStatus(name="audio_daemon", healthy=False, error="hang")
                    ],
                    recovery_executor=lambda _name, _method: True,
                    text_sinks=[emitted.append],
                )

                # In DEEP_SLEEP: 0 ragionamento, ma se c'è una lezione pendente la esporta per LoRA
                mem.learn_from_user_explanation(
                    situation_key="audio_fix",
                    correct_method="restart_wasapi",
                    user_explanation="Riavvia il driver WASAPI",
                )
                r_sleep = await loop.step_once()
                self.assertEqual(r_sleep.sleep_state, SleepState.DEEP_SLEEP)
                self.assertIsNotNone(r_sleep.lora_dataset_exported)

                # Risveglio 2FA
                pipe.ingest_acoustic_frame(
                    AcousticFrame(
                        timestamp_s=clock.now,
                        dominant_frequencies_hz=(1850.0, 2450.0),
                        energy_ratio=0.5,
                        rms=300.0,
                    )
                )
                pipe.ingest_transcript("protocollo ossidiana attiva nucleo", stt_confidence=0.95)
                self.assertEqual(pipe.state, SleepState.AWAKE)

                # Battito AWAKE: il watchdog ripara automaticamente audio_daemon
                r_awake = await loop.step_once()
                self.assertEqual(r_awake.sleep_state, SleepState.AWAKE)
                self.assertEqual(len(r_awake.recovered_processes), 1)
                self.assertIsNotNone(r_awake.feeling)

            mem.close()
            graph.close()

        asyncio.run(_run())

    def test_context_watcher_and_self_evolution_dry_run(self) -> None:
        async def _run() -> None:
            with tempfile.TemporaryDirectory() as tmpdir:
                target = Path(tmpdir) / "win.py"
                target.write_text("def adapt():\n    return OLD_CODE\n", encoding="utf-8")

                watcher = ContextWatcher(repeat_threshold=2)
                proposal = watcher.observe(
                    ContextObservation(
                        category="window_layout",
                        summary="La finestra non si adatta allo schermo",
                        suspected_file="win.py",
                        severity=0.9,
                    )
                )
                self.assertIsNotNone(proposal)
                assert proposal is not None

                evo = SelfEvolutionEngine(
                    repo_root=tmpdir,
                    coder_backend=MockCoderBackend(),
                    dry_run=True,
                )
                evo.register_proposal(proposal)
                res = await evo.execute_approved_fix(proposal.proposal_id)
                self.assertTrue(res.tests_passed)
                self.assertIn("DRY-RUN", res.summary)

        asyncio.run(_run())


class TestKestraOrchestrator(unittest.TestCase):
    def test_strict_audio_mute_blocks_tts_metadata(self) -> None:
        async def _run() -> None:
            clock = FakeClock()
            state = KestraMentalState(clock=clock)
            pipe = WakePipeline(mental_state=state, clock=clock)
            backend = ScriptedReasoningBackend(
                [ReasoningDecision(text_response="Ciao", metadata={"tts_text": "Ciao a voce"})]
            )
            orch = KestraOrchestrator(mental_state=state, wake_pipeline=pipe, reasoning_backend=backend)
            await orch.process_acoustic_frame(
                AcousticFrame(
                    timestamp_s=clock.now,
                    dominant_frequencies_hz=(1850.0, 2450.0),
                    energy_ratio=0.5,
                    rms=300.0,
                )
            )
            await orch.process_stt_transcript("protocollo ossidiana attiva nucleo", stt_confidence=0.95)
            with self.assertRaises(AudioMuteViolationError):
                await orch.process_stt_transcript("Kestra salutami")

        asyncio.run(_run())

    def test_system_tools_and_function_calling_parser(self) -> None:
        async def _run() -> None:
            app_tool = OpenWindowsAppTool(dry_run=True)
            r1 = await app_tool.execute({"app_name": "chrome"}, "t1")
            self.assertTrue(r1.executed)
            self.assertIn("chrome", r1.output_summary.lower())

            web_tool = OpenWebOrSearchTool(dry_run=True)
            r2 = await web_tool.execute({"site": "youtube", "query": "lofi"}, "t2")
            self.assertTrue(r2.executed)
            self.assertIn("youtube.com", r2.output_summary)

            graph = KnowledgeGraphStore(db_path=":memory:")
            g_tool = GraphMemoryTool(graph=graph)
            r3 = await g_tool.execute(
                {"action": "upsert", "area": "preferenze", "label": "Caffe", "content": "Amaro"}, "t3"
            )
            self.assertTrue(r3.executed)
            r4 = await g_tool.execute({"action": "search", "query": "caffe"}, "t4")
            self.assertIn("Amaro", r4.output_summary)
            graph.close()

            calls = LocalSteeredLLM._parse_tool_calls(
                '```json\n{"tool_call": {"name": "web_search_or_open", "arguments": {"site": "youtube", "query": "jazz"}}}\n```'
            )
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0].tool_name, "web_search_or_open")

            v_tool = VisionInspectTool(
                analyzer=lambda q, _img, src: f"Visto su {src}: ok ({q})",
                webcam_capture=lambda: "fake_webcam_img",
                screen_capture=lambda: "fake_screen_img",
            )
            rv = await v_tool.execute({"source": "webcam", "question": "mi vedi?"}, "tv1")
            self.assertTrue(rv.executed)
            self.assertIn("webcam", rv.output_summary)

        asyncio.run(_run())

    def test_unified_brain_http_server_and_client(self) -> None:
        import threading

        with tempfile.TemporaryDirectory() as tmpdir:
            runtime = UnifiedBrainRuntime(
                mode="mock",
                models_dir=Path(tmpdir) / "models",
                data_dir=Path(tmpdir) / "data",
                auth_token="test-secret",
                auto_wake=True,
            )
            server = create_brain_http_server(runtime, host="127.0.0.1", port=0)
            port = server.server_address[1]
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            try:
                client = UnifiedBrainClient(
                    lan_base_url=f"http://127.0.0.1:{port}",
                    cloud_base_url="",
                    token="test-secret",
                    device_id="telefono_test",
                )
                self.assertTrue(client.is_lan_brain_online())
                res = client.ask("ciao kestra")
                self.assertEqual(res.source, "local_lan_brain")
                self.assertTrue(res.tts_mute)
                self.assertIn("MOCK-STEERED", res.reply)
            finally:
                server.shutdown()
                server.server_close()
                runtime.close()


if __name__ == "__main__":
    unittest.main()
