"""
run_local_test.py — Script di avvio rapido e Chat Interattiva Live per Kestra Core (RTX 5070).

Uso:
  - Test istantaneo senza download GPU:
      py -m kestra_core.run_local_test --mock
  - Chat interattiva dal vivo sulla RTX 5070 con telemetria neurochimica e steering sui layer:
      E:\\kestra_venv\\Scripts\\python.exe -m kestra_core.run_local_test --gpu --chat
  - Singolo giro di verifica su GPU:
      E:\\kestra_venv\\Scripts\\python.exe -m kestra_core.run_local_test --gpu
"""

from __future__ import annotations

import argparse
import asyncio
from pathlib import Path
import time
from typing import Any, Dict

from .adaptive_memory import AdaptiveMemory
from .consciousness_loop import ConsciousnessLoop, ProcessHealthStatus
from .kestra_state import KestraMentalState
from .knowledge_graph import KnowledgeGraphStore
from .neural_steering import (
    DEFAULT_MODELS_DIR,
    LocalSteeredLLM,
    MockLocalSteeredBackend,
    SleepLoRAConsolidator,
    SteeringConfig,
    configure_model_cache_dir,
)
from .neurochemistry import NeurochemicalEngine
from .orchestrator import KestraOrchestrator, TextUIOutput, ToolRegistry
from .self_evolution import ContextObservation, ContextWatcher
from .system_tools import (
    GraphMemoryTool,
    OpenWebOrSearchTool,
    OpenWindowsAppTool,
    ProcessWatchdogTool,
    load_cloud_sync_credentials,
)
from .vision_engine import (
    LocalVisionSteeredLLM,
    VisionConfig,
    VisionInspectTool,
    capture_screen_frame,
    capture_webcam_frame,
)
from .wake_pipeline import AcousticFrame, SleepState, WakePipeline


def _print_hud(out: TextUIOutput) -> None:
    earcon_info = f" [{out.earcon.value}]" if out.earcon else ""
    print(f"\n[KESTRA:{out.channel}]{earcon_info} {out.text}")


def _print_telemetry(neuro: NeurochemicalEngine, wake: WakePipeline, backend: Any) -> None:
    t = neuro.telemetry()
    c = t["neurotransmitters"]
    e = t["basic_emotions"]
    ax = t["axes"]
    m = t["mood"]
    w = t["steering_weights"]
    strength = getattr(getattr(backend, "steering", None), "strength", 0.0)
    print("\n--- TELEMETRIA NEUROCHIMICA & LAYER ---")
    print(f"Stato: {wake.state.value} | Steering strength: {strength:.2f}")
    print(
        f"Ormoni:  DA={c['dopamine']:.2f}  5HT={c['serotonin']:.2f}  NA={c['noradrenaline']:.2f}  "
        f"OXY={c['oxytocin']:.2f}  CORT={c['cortisol']:.2f}  ADR={c['adrenaline']:.2f}  END={c['endorphins']:.2f}"
    )
    print(
        f"Emozioni: gioia={e['joy']:.2f}  paura={e['fear']:.2f}  rabbia={e['anger']:.2f}  "
        f"tristezza={e['sadness']:.2f}  disgusto={e['disgust']:.2f}  sorpresa={e['surprise']:.2f}"
    )
    print(f"Assi:    Valenza={ax['valence']:+.2f} | Arousal={ax['arousal']:.2f}")
    print(f"Mood:    valenza={m['valence']:+.2f} | stabilita={m['stability']:.2f} | vigilanza={m['vigilance_tone']:.2f}")
    print(
        f"Layer α: expl={w['exploratory_drive']:+.2f}  caut={w['cautious_verification']:+.2f}  "
        f"rel={w['relational_attunement']:+.2f}  urg={w['urgent_focus']:+.2f}  calm={w['calm_stability']:+.2f}"
    )
    print("---------------------------------------")


async def _interactive_chat(
    neuro: NeurochemicalEngine,
    mental_state: KestraMentalState,
    wake: WakePipeline,
    orch: KestraOrchestrator,
    loop: ConsciousnessLoop,
    memory: AdaptiveMemory,
    graph: KnowledgeGraphStore,
    backend: Any,
    beat_seconds: float = 20.0,
) -> None:
    print("\n=== KESTRA CORE — CHAT INTERATTIVA LIVE + COSCIENZA IN BACKGROUND (TTS = MUTE) ===")
    print("Comandi rapidi:")
    print("  /stato                               -> mostra ormoni, emozioni, mood e pesi sui layer")
    print("  /stimolo <tipo>                      -> process_crash | novel_discovery | user_teaching | security_threat | problem_solved")
    print("  /forza <numero>                      -> regola intensita steering sui layer PyTorch (es. 0.5 .. 2.0)")
    print("  /grafo [sync | cerca <parola>]       -> mostra/sincronizza/cerca nel tuo grafo di conoscenza")
    print("  /vedi [webcam|schermo] <domanda>     -> guarda webcam o schermo (richiede --vision)")
    print("  /coscienza [on|off]                  -> attiva/disattiva il loop vivo di iniziativa in background")
    print("  /pensa                               -> forza un battito di introspezione/coscienza")
    print("  /insegna <regola in italiano>        -> insegna una regola permanente in AdaptiveMemory")
    print("  /sleep  oppure  /wake                -> testa DEEP_SLEEP / risveglio 2FA")
    print("  /esci                                -> chiude salvando tutto su E:\\kestra_data")
    print("==================================================================================\n")

    gpu_lock = asyncio.Lock()
    state_flags: Dict[str, Any] = {
        "running": True,
        "proactive_enabled": True,
        "last_user_msg_s": time.monotonic(),
        "last_proactive_s": time.monotonic(),
        "last_topic": "",
    }

    async def _background_consciousness() -> None:
        while state_flags["running"]:
            await asyncio.sleep(max(3.0, beat_seconds))
            if not state_flags["running"]:
                break
            if gpu_lock.locked():
                continue

            prev_state = wake.state
            rep = await loop.step_once()
            if prev_state == SleepState.AWAKE and rep.sleep_state == SleepState.DEEP_SLEEP:
                print("\n[COSCIENZA:DEEP_SLEEP] Inattività raggiunta: Kestra è entrata in letargo (0 GPU). Usa /wake.\nCapo > ", end="", flush=True)
                continue

            if not state_flags["proactive_enabled"] or rep.sleep_state != SleepState.AWAKE:
                continue

            now = time.monotonic()
            idle_since_user = now - state_flags["last_user_msg_s"]
            idle_since_proactive = now - state_flags["last_proactive_s"]
            # Interviene proattivamente solo dopo una pausa naturale (>= 35s) e mai troppo spesso (>= 60s)
            if idle_since_user >= 35.0 and idle_since_proactive >= 60.0 and neuro.chem.dopamine >= 0.65:
                state_flags["last_proactive_s"] = now
                topic_hint = state_flags["last_topic"] or "lo stato attuale del lavoro"
                prompt = (
                    f"Il Capo è in silenzio da {int(idle_since_user)}s. L'ultima cosa di cui avete parlato è: '{topic_hint}'. "
                    "Prendi iniziativa tu con UNA sola frase breve, spontanea e specifica su quell'argomento "
                    "(vietato dire 'come posso aiutarti oggi' o frasi generiche)."
                )
                async with gpu_lock:
                    try:
                        sampling = mental_state.compute_sampling_constraints()
                        dec = await backend.decide(
                            user_input=prompt,
                            state_context_block=mental_state.build_state_context_block(),
                            sampling=sampling,
                            tool_schemas=[],
                            tool_history=[],
                        )
                        if dec.text_response:
                            print(f"\n[KESTRA INIZIATIVA] {dec.text_response}\nCapo > ", end="", flush=True)
                    except Exception:
                        pass

    bg_task = asyncio.create_task(_background_consciousness())

    try:
        while True:
            try:
                user_line = (await asyncio.to_thread(input, "\nCapo > ")).strip()
            except (EOFError, KeyboardInterrupt):
                print("\nChiusura sessione.")
                break

            if not user_line:
                continue

            state_flags["last_user_msg_s"] = time.monotonic()
            low = user_line.lower()
            if low in ("/esci", "/exit", "/quit"):
                break

            if low.startswith("/coscienza"):
                arg = low[len("/coscienza") :].strip()
                if arg == "off":
                    state_flags["proactive_enabled"] = False
                elif arg == "on":
                    state_flags["proactive_enabled"] = True
                else:
                    state_flags["proactive_enabled"] = not state_flags["proactive_enabled"]
                print(f"[COSCIENZA] Iniziativa proattiva: {'ATTIVA' if state_flags['proactive_enabled'] else 'SPENTA'}")
                continue

            if low == "/stato":
                _print_telemetry(neuro, wake, backend)
                continue

            if low == "/grafo" or low.startswith("/grafo "):
                arg = user_line[len("/grafo") :].strip()
                if arg.lower() == "sync":
                    try:
                        n = graph.sync_from_cloud()
                        print(f"[GRAFO] Sincronizzati {n} nodi dal server Jarvis-Cast.")
                    except Exception as exc:
                        print(f"[GRAFO] Sync cloud non riuscita ({exc}). Resto sulla copia locale.")
                elif arg.lower().startswith("cerca "):
                    q = arg[6:].strip()
                    hits = graph.search_nodes(q, limit=10)
                    if not hits:
                        print(f"[GRAFO] Nessun nodo trovato per '{q}'.")
                    else:
                        for h in hits:
                            print(f"  - [{h.area}] {h.label}: {h.content[:100]}")
                else:
                    print(graph.user_identity_summary(max_nodes=15))
                continue

            if low.startswith("/stimolo"):
                tokens = user_line.split()
                if len(tokens) < 2:
                    print("Usa: /stimolo process_crash | security_threat | novel_discovery | user_teaching | problem_solved")
                    continue
                stim = tokens[1].strip("<>")
                neuro.apply_stimulus(stim, intensity=1.5)
                neuro.sync_into_mental_state(mental_state)
                if hasattr(backend, "steering"):
                    backend.steering.refresh_weights_from_neurochemistry()
                print(f"[STIMOLO APPLICATO] '{stim}' -> layer aggiornati.")
                _print_telemetry(neuro, wake, backend)
                continue

            if low.startswith("/forza "):
                try:
                    val = float(user_line.split(" ", 1)[1].strip().replace(",", "."))
                    if hasattr(backend, "steering"):
                        backend.steering.strength = max(0.0, min(3.0, val))
                        print(f"[STEERING] Forza sui layer impostata a {backend.steering.strength:.2f}")
                    else:
                        print("[STEERING] Modalita --mock attiva (nessun hook PyTorch caricato).")
                except ValueError:
                    print("Usa un numero valido, es: /forza 1.4")
                continue

            if low == "/pensa":
                rep = await loop.step_once()
                print(f"[COSCIENZA] stato={rep.sleep_state.value} | sentimento={rep.feeling}")
                continue

            if low.startswith("/vedi"):
                if not hasattr(backend, "see_and_analyze"):
                    print("[VISTA] Avvia con `--vision --chat` per attivare webcam e schermo (Qwen2.5-VL).")
                    continue
                rest = user_line[len("/vedi") :].strip()
                parts = rest.split(" ", 1) if rest else ["webcam"]
                src_raw = parts[0].lower()
                source = "screen" if src_raw in ("schermo", "screen", "monitor") else "webcam"
                question = parts[1].strip() if len(parts) > 1 else "Descrivi in modo conciso cosa vedi."
                async with gpu_lock:
                    try:
                        img = await asyncio.to_thread(
                            capture_screen_frame if source == "screen" else capture_webcam_frame
                        )
                        reply = await backend.see_and_analyze(question, img, source=source)
                        print(f"\n[KESTRA VISTA:{source}] {reply}")
                    except Exception as exc:
                        print(f"[VISTA ERRORE] {exc}")
                continue

            if low.startswith("/insegna "):
                raw_teach = user_line[len("/insegna ") :].strip()
                if "|" in raw_teach:
                    parts = [p.strip() for p in raw_teach.split("|")]
                    sit, meth, expl = parts[0], parts[1], parts[2] if len(parts) >= 3 else parts[1]
                else:
                    sit = raw_teach[:60].lower()
                    meth = "user_rule"
                    expl = raw_teach
                lid = memory.learn_from_user_explanation(
                    situation_key=sit,
                    correct_method=meth,
                    user_explanation=expl,
                )
                neuro.apply_stimulus("user_teaching", intensity=1.0)
                neuro.sync_into_mental_state(mental_state)
                print(f"[APPRESO PER SEMPRE] Lezione #{lid} salvata su E:\\kestra_data\\adaptive_memory.db: '{expl}'")
                continue

            if low == "/sleep":
                wake.force_sleep(reason="manual_chat_sleep")
                rep = await loop.step_once()
                print(f"[DEEP_SLEEP] LLM spento. Dataset LoRA esportato: {rep.lora_dataset_exported or 'nessuno'}")
                continue

            if low == "/wake":
                now = time.monotonic()
                await orch.process_acoustic_frame(
                    AcousticFrame(timestamp_s=now, dominant_frequencies_hz=(1850.0, 2450.0), energy_ratio=0.5, rms=350.0)
                )
                await orch.process_stt_transcript("protocollo ossidiana attiva nucleo", stt_confidence=0.95)
                continue

            # Perturbazione neurochimica organica su ogni messaggio del Capo
            state_flags["last_topic"] = user_line[:100]
            if any(w in low for w in ("errore", "non funziona", "rotto", "casino", "problema", "bloccato")):
                neuro.apply_stimulus("user_frustration", intensity=0.8)
            elif any(w in low for w in ("grazie", "brava", "ottimo", "perfetto", "bene")):
                neuro.apply_stimulus("positive_feedback", intensity=0.8)
            elif "?" in user_line or any(w in low for w in ("perche", "perché", "come ", "cosa ", "spiega")):
                neuro.apply_stimulus("novel_discovery", intensity=0.6)
            else:
                neuro.apply_stimulus("bonding", intensity=0.35)
            neuro.sync_into_mental_state(mental_state)
            if hasattr(backend, "steering"):
                backend.steering.refresh_weights_from_neurochemistry()

            # Messaggio normale verso Kestra protetto da gpu_lock
            async with gpu_lock:
                out = await orch.process_stt_transcript(user_line, allow_open_session_followup=True)
            if not out.handled and out.sleep_state == SleepState.DEEP_SLEEP:
                print("[DEEP_SLEEP] Kestra dorme (0 LLM). Usa `/wake` per il risveglio a 2 fattori.")
            else:
                ax = neuro.axes()
                print(
                    f"  (chimica live: Valenza={ax.valence:+.2f}, Arousal={ax.arousal:.2f}, "
                    f"DA={neuro.chem.dopamine:.2f}, CORT={neuro.chem.cortisol:.2f}, OXY={neuro.chem.oxytocin:.2f})"
                )
    finally:
        state_flags["running"] = False
        bg_task.cancel()
        try:
            await bg_task
        except asyncio.CancelledError:
            pass


async def _run_demo(
    use_gpu: bool,
    use_vision: bool,
    interactive: bool,
    model_id: str,
    models_dir: Path,
    data_dir: Path,
) -> None:
    configure_model_cache_dir(models_dir)
    data_dir.mkdir(parents=True, exist_ok=True)

    neuro = NeurochemicalEngine()
    mental_state = KestraMentalState()
    neuro.sync_into_mental_state(mental_state)

    wake = WakePipeline(mental_state=mental_state)
    memory = AdaptiveMemory(db_path=data_dir / "adaptive_memory.db")
    cloud_url, cloud_token = load_cloud_sync_credentials()
    graph = KnowledgeGraphStore(
        db_path=data_dir / "knowledge_graph.db",
        cloud_base_url=cloud_url,
        cloud_token=cloud_token,
    )
    if cloud_url and cloud_token:
        try:
            synced = graph.sync_from_cloud(timeout_s=5.0)
            print(f"[GRAFO] Sincronizzati {synced} nodi reali dal server Jarvis-Cast.")
        except Exception as exc:
            print(f"[GRAFO] Server cloud non raggiungibile al momento ({exc}); uso copia locale.")

    consolidator = SleepLoRAConsolidator(models_dir=models_dir)
    watcher = ContextWatcher(repeat_threshold=2)

    if graph.get_node("capo:profilo") is None:
        graph.upsert_node(
            node_id="capo:profilo",
            area="identita",
            label="Alessio (Capo)",
            content="Sviluppatore Jarvis-Cast / Kestra OS su PC RTX 5070.",
            reason="bootstrap_locale",
        )

    # Registrazione dei tool operativi reali (Windows, Web/YouTube, Grafo, Processi)
    registry = ToolRegistry()
    live_mode = use_gpu or use_vision
    registry.register(OpenWindowsAppTool(dry_run=not live_mode))
    registry.register(OpenWebOrSearchTool(dry_run=not live_mode))
    registry.register(GraphMemoryTool(graph=graph))
    registry.register(ProcessWatchdogTool())

    if use_vision:
        vl_model = model_id if "vl" in model_id.lower() else "Qwen/Qwen2.5-VL-7B-Instruct"
        print(f"Caricamento modello multimodale {vl_model} in 4-bit su {models_dir}...")
        vcfg = VisionConfig(model_id=vl_model, models_dir=models_dir, load_in_4bit=True)
        backend: Any = LocalVisionSteeredLLM(neuro=neuro, config=vcfg)
        backend.load()
        backend.set_learned_rules_provider(
            lambda _q: "\n".join(
                f"- {l.user_explanation}" for l in memory.get_unconsolidated_lessons(limit=20)
            )
        )
        backend.set_identity_provider(lambda: graph.user_identity_summary(max_nodes=10))
        registry.register(VisionInspectTool(analyzer=backend.see_and_analyze))
        refresh_hook = lambda _w: backend.steering.refresh_weights_from_neurochemistry()
    elif use_gpu:
        print(f"Caricamento modello locale {model_id} in 4-bit su {models_dir}...")
        cfg = SteeringConfig(model_id=model_id, models_dir=models_dir, load_in_4bit=True)
        backend = LocalSteeredLLM(neuro=neuro, config=cfg)
        backend.load()
        backend.set_learned_rules_provider(
            lambda _q: "\n".join(
                f"- {l.user_explanation}" for l in memory.get_unconsolidated_lessons(limit=20)
            )
        )
        backend.set_identity_provider(lambda: graph.user_identity_summary(max_nodes=10))
        refresh_hook = lambda _w: backend.steering.refresh_weights_from_neurochemistry()
    else:
        print("Modalità --mock attiva (0 download, test completo dell'architettura).")
        backend = MockLocalSteeredBackend(neuro=neuro)
        refresh_hook = lambda _w: None

    orch = KestraOrchestrator(
        mental_state=mental_state,
        wake_pipeline=wake,
        reasoning_backend=backend,
        tool_registry=registry,
        text_sinks=[_print_hud],
    )

    loop = ConsciousnessLoop(
        neuro=neuro,
        mental_state=mental_state,
        wake_pipeline=wake,
        adaptive_memory=memory,
        knowledge_graph=graph,
        context_watcher=watcher,
        sleep_consolidator=consolidator,
        health_probe=lambda: [ProcessHealthStatus(name="kestra_os_hud", healthy=True)],
        steering_refresh_hook=refresh_hook,
        text_sinks=[_print_hud],
    )

    # Risveglio 2FA iniziale
    now = time.monotonic()
    await orch.process_acoustic_frame(
        AcousticFrame(timestamp_s=now, dominant_frequencies_hz=(1850.0, 2450.0), energy_ratio=0.5, rms=350.0)
    )
    await orch.process_stt_transcript("protocollo ossidiana attiva nucleo", stt_confidence=0.95)

    if interactive:
        await _interactive_chat(neuro, mental_state, wake, orch, loop, memory, graph, backend)
    else:
        report = await loop.step_once()
        print("Battito coscienza -> Sentimento:", report.feeling)
        await loop.observe_context_event(
            ContextObservation(
                category="window_layout",
                summary="La finestra dell'app esce dallo schermo e non si adatta automaticamente",
                suspected_file="desktop/kestra_finestre.py",
                severity=0.85,
            )
        )
        await orch.process_stt_transcript("Kestra verifica lo stato del sistema e dimmi come stai")

    memory.close()
    graph.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Avvio test locale e chat live Kestra Core (RTX 5070 / Mock)")
    parser.add_argument("--gpu", action="store_true", help="Carica il modello PyTorch 4-bit sulla GPU")
    parser.add_argument("--vision", action="store_true", help="Carica Qwen2.5-VL-7B con vista webcam e schermo")
    parser.add_argument("--mock", action="store_true", help="Esegue il test leggero senza scaricare pesi")
    parser.add_argument("--chat", action="store_true", help="Avvia la chat interattiva dal vivo con comandi neurochimici")
    parser.add_argument("--model", default="Qwen/Qwen2.5-7B-Instruct", help="ID modello HuggingFace")
    parser.add_argument("--models-dir", default=str(DEFAULT_MODELS_DIR), help="Cartella cache modelli (default E:\\kestra_models)")
    parser.add_argument("--data-dir", default=r"E:\kestra_data", help="Cartella SQLite locale (default E:\\kestra_data)")
    args = parser.parse_args()

    use_vision = bool(args.vision and not args.mock)
    use_gpu = bool(args.gpu and not args.mock and not use_vision)
    asyncio.run(
        _run_demo(
            use_gpu=use_gpu,
            use_vision=use_vision,
            interactive=bool(args.chat),
            model_id=args.model,
            models_dir=Path(args.models_dir),
            data_dir=Path(args.data_dir),
        )
    )


if __name__ == "__main__":
    main()
