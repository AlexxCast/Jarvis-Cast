"""
brain_server.py — Server HTTP/LAN del Cervello Unico di Kestra (PC, Portatile, Telefono).

Espone l'unico cervello (`kestra_core`: neurochimica, layer PyTorch, vista VL,
memoria adattiva, grafo e loop di coscienza) su rete locale/LAN (`0.0.0.0:47850`)
senza dipendenze esterne (usa `ThreadingHTTPServer` + event loop asyncio dedicato).

Endpoint principali:
- GET  /                     -> Mini HUD web mobile/desktop (chat + telemetria live, TTS = MUTE)
- GET  /health               -> Stato rapido (online, gpu, sleep_state)
- GET  /api/core/state       -> Telemetria completa (7 ormoni, 6 emozioni, Mood, layer, pensieri)
- POST /api/core/chat        -> Chat unificata (supporta testo + `image_b64` da webcam portatile/telefono)
- POST /api/core/wake        -> Risveglio 2FA
- POST /api/core/sleep       -> Ingresso in DEEP_SLEEP
- POST /api/core/stimulus    -> Perturbazione neurochimica da sensori/dispositivi remoti
- POST /api/core/learn       -> Apprendimento permanente in AdaptiveMemory
- GET  /api/core/graph       -> Sintesi / ricerca nel KnowledgeGraphStore
- POST /api/core/graph/upsert -> Aggiornamento nodo nel grafo
- GET  /v1/models            -> Modello locale in formato OpenAI
- POST /v1/chat/completions  -> Chat OpenAI-compatibile: il Worker Cloudflare la usa quando il server
                                locale è acceso, così risponde SOLO il modello locale (regola 26/11/2026)

Sicurezza:
- Se presente un token (`JARVIS_TOKEN` o `desktop/config.local.json`), richiede
  `Authorization: Bearer <token>` su tutte le rotte `/api/*`.
- Politica tassativa `TTS = MUTE` sempre applicata (`tts_mute: true`).
"""

from __future__ import annotations

import argparse
import asyncio
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import re
import socket
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
import urllib.parse

from .adaptive_memory import AdaptiveMemory
from .consciousness_loop import ConsciousnessLoop, ProcessHealthStatus
from .conversation_store import ConversationStore
from . import cloud_memory_sync
from .watchdog_locale import LocalWatchdog
from . import inner_monologue
from .lora_trainer import _ACTION_CLAIM, KESTRA_SYSTEM, clean_reply, clean_user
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
from . import openai_compat
from .orchestrator import KestraOrchestrator, TextUIOutput, ToolRegistry
from .self_evolution import ContextObservation, ContextWatcher
from .system_tools import (
    GraphMemoryTool,
    OpenWebOrSearchTool,
    OpenWindowsAppTool,
    ProcessWatchdogTool,
    load_cloud_sync_credentials,
)
from .vision_engine import LocalVisionSteeredLLM, VisionConfig, VisionInspectTool
from .wake_pipeline import AcousticFrame, SleepState, WakePipeline, WakePipelineConfig


MINI_HUD_HTML = """<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Kestra · Cervello Unico LAN</title>
<style>
  body { margin:0; background:#05020a; color:#f3e8ff; font-family:system-ui,sans-serif; display:flex; flex-direction:column; height:100vh; }
  header { padding:12px 16px; border-bottom:1px solid #a855f755; display:flex; justify-content:space-between; align-items:center; }
  h1 { margin:0; font-size:16px; color:#a855f7; letter-spacing:1px; }
  .pill { font-size:12px; padding:4px 10px; border-radius:999px; border:1px solid #39ff1488; color:#39ff14; }
  #telemetry { padding:8px 16px; font-size:12px; background:#0d0618; border-bottom:1px solid #a855f733; color:#c4b5fd; }
  #chat { flex:1; overflow:auto; padding:16px; display:flex; flex-direction:column; gap:10px; }
  .msg { max-width:85%; padding:10px 14px; border-radius:12px; line-height:1.4; white-space:pre-wrap; }
  .u { align-self:flex-end; background:#2e1065; border:1px solid #a855f766; }
  .k { align-self:flex-start; background:#0f172a; border:1px solid #39ff1455; }
  footer { padding:10px; border-top:1px solid #a855f755; display:flex; gap:8px; background:#090412; }
  input[type=text] { flex:1; background:#140a24; color:#fff; border:1px solid #a855f777; border-radius:8px; padding:10px; font-size:15px; }
  button { background:#a855f7; color:#05020a; font-weight:700; border:none; border-radius:8px; padding:10px 14px; cursor:pointer; }
  button.sec { background:#1e1033; color:#39ff14; border:1px solid #39ff1477; }
</style>
</head>
<body>
<header>
  <h1>◆ KESTRA · CERVELLO UNICO</h1>
  <span id="statePill" class="pill">...</span>
</header>
<div id="telemetry">Caricamento stato neurochimico...</div>
<div id="chat"></div>
<footer>
  <input id="tok" type="text" placeholder="Token (se richiesto)" style="max-width:140px;display:none" />
  <input id="msg" type="text" placeholder="Scrivi a Kestra (TTS = MUTE)..." />
  <button class="sec" onclick="wake()">Wake</button>
  <button onclick="send()">Invia</button>
</footer>
<script>
const chat = document.getElementById('chat');
const msgEl = document.getElementById('msg');
const pill = document.getElementById('statePill');
const tel = document.getElementById('telemetry');
let token = localStorage.getItem('kestra_lan_token') || new URLSearchParams(location.hash.slice(1)).get('t') || '';
if (token) localStorage.setItem('kestra_lan_token', token);
function hdrs() {
  const h = {'Content-Type': 'application/json'};
  if (token) h['Authorization'] = 'Bearer ' + token;
  return h;
}
function addMsg(text, cls) {
  const d = document.createElement('div');
  d.className = 'msg ' + cls;
  d.textContent = text;
  chat.appendChild(d);
  chat.scrollTop = chat.scrollHeight;
}
async function refreshState() {
  try {
    const r = await fetch('/api/core/state', {headers: hdrs()});
    if (r.status === 401) { document.getElementById('tok').style.display='block'; return; }
    const d = await r.json();
    pill.textContent = d.sleep_state;
    const c = d.neuro.neurotransmitters;
    const ax = d.neuro.axes;
    tel.textContent = `Valenza ${ax.valence >= 0 ? '+' : ''}${ax.valence.toFixed(2)} · Arousal ${ax.arousal.toFixed(2)} · DA ${c.dopamine.toFixed(2)} · CORT ${c.cortisol.toFixed(2)} · OXY ${c.oxytocin.toFixed(2)}`;
  } catch (e) {}
}
async function wake() {
  const r = await fetch('/api/core/wake', {method:'POST', headers: hdrs(), body: JSON.stringify({acoustic_matched:true, passphrase:'protocollo ossidiana attiva nucleo'})});
  const d = await r.json();
  addMsg('[WAKE] ' + (d.reply || d.sleep_state), 'k');
  refreshState();
}
async function send() {
  const tokIn = document.getElementById('tok').value.trim();
  if (tokIn) { token = tokIn; localStorage.setItem('kestra_lan_token', token); document.getElementById('tok').style.display='none'; }
  const text = msgEl.value.trim();
  if (!text) return;
  msgEl.value = '';
  addMsg(text, 'u');
  const r = await fetch('/api/core/chat', {method:'POST', headers: hdrs(), body: JSON.stringify({message:text, device_id:'lan_hud'})});
  const d = await r.json();
  addMsg(d.reply || d.error || '(nessuna risposta)', 'k');
  refreshState();
}
msgEl.addEventListener('keydown', e => { if (e.key === 'Enter') send(); });
refreshState();
setInterval(refreshState, 8000);
</script>
</body>
</html>
"""


# Frasi con cui il Capo insegna una regola: diventano lezioni di AdaptiveMemory (e poi esempi per la LoRA).
TEACH_RE = re.compile(
    r"(?:^|[.!?\]]\s*)((?:d'ora in poi|da ora in poi|da adesso in poi|ricordati che|ricorda che|quando dico|"
    r"non devi mai|devi sempre|la prossima volta)\b.*)",
    re.IGNORECASE,
)


RELAY_RE = re.compile(r"il modulo operativo ha gi[aà] completato il lavoro", re.IGNORECASE)


def is_worker_relay(message: str) -> bool:
    """Messaggio del Worker che chiede solo di riferire un esito già eseguito dal cloud (voiceThroughLocalBrain)."""
    return bool(RELAY_RE.search(str(message or "")))


def honest_reply(reply: str, executed_tools: int) -> str:
    """Controllo di onestà locale (come quello del Worker in brain.js): se dice di aver salvato o
    registrato qualcosa ma qui non è partita nessuna azione, non lo lascia passare come fatto.
    Prova del 26/11: il modello locale, anche con la LoRA, a "Hai salvato il pranzo?" rispondeva "Pranzo salvo"."""
    if executed_tools > 0 or not reply:
        return reply
    claims = _ACTION_CLAIM.search(reply) or re.search(
        r"\b(salvat[oa]|salvo|registrat[oa]|impostat[oa]|aggiunt[oa]|segnat[oa])\b", reply, re.IGNORECASE
    )
    if not claims:
        return reply
    return (
        "Attenzione Capo: da qui non ho eseguito nessuna azione, quindi non è salvato niente. "
        "Dimmelo dall'app di Kestra (lì le azioni partono davvero) oppure dimmi cosa vuoi che faccia."
    )


def split_thought(text: str) -> Tuple[str, str]:
    """Separa il pensiero dall'eventuale riga 'PROPOSTA: ...'."""
    raw = str(text or "")
    m = re.search(r"PROPOSTA\s*:\s*(.+)", raw, re.IGNORECASE | re.DOTALL)
    proposal = " ".join(m.group(1).split()).strip().strip('"') if m else ""
    thought = raw[: m.start()] if m else raw
    return " ".join(thought.split()).strip().strip('"'), proposal[:400]


class UnifiedBrainRuntime:
    """Contenitore thread-safe dell'istanza unica di Kestra condivisa tra tutti i client."""

    def __init__(
        self,
        mode: str = "mock",  # "mock" | "gpu" | "vision"
        model_id: str = "Qwen/Qwen2.5-VL-7B-Instruct",
        models_dir: Path = DEFAULT_MODELS_DIR,
        data_dir: Path = Path(r"E:\kestra_data"),
        auth_token: Optional[str] = None,
        auto_wake: bool = True,
        openai_backend: str = "",
        openai_model: str = "",
        thought_minutes: float = 15.0,
        cloud_sync_hours: float = 6.0,
        monologue_seconds: float = 90.0,
    ) -> None:
        self.mode = mode
        # Server OpenAI-compatibile sul PC (Ollama, LM Studio...): se c'è, /v1/chat/completions inoltra lì.
        self.openai_backend = str(openai_backend or "").strip().rstrip("/")
        self.openai_model = str(openai_model or "").strip()
        self._backend_check: Tuple[float, bool] = (0.0, False)
        self.model_id = model_id
        self.models_dir = models_dir
        self.data_dir = data_dir
        self.started_at = time.time()

        configure_model_cache_dir(models_dir)
        data_dir.mkdir(parents=True, exist_ok=True)

        cloud_url, cloud_token = load_cloud_sync_credentials()
        self.auth_token = auth_token if auth_token is not None else cloud_token
        if os.environ.get("KESTRA_NO_CLOUD", "").strip() == "1":
            # Test e prove offline: niente sync ricordi, niente controlli del Worker, niente tunnel riavviati.
            cloud_url, cloud_token = "", ""

        self.neuro = NeurochemicalEngine()
        self.mental_state = KestraMentalState()
        self.neuro.sync_into_mental_state(self.mental_state)

        # Sul Cervello Unico niente sleep automatico per inattività: va in DEEP_SLEEP solo su comando esplicito ("dormi").
        wake_cfg = WakePipelineConfig(
            sleep_commands=(
                "dormi",
                "vai a dormire",
                "kestra dormi",
                "kestra vai a dormire",
                "kestra vai in letargo",
                "kestra deep sleep",
                "modalita letargo",
            ),
            min_awake_timeout_s=86400.0 * 365.0,
            max_awake_timeout_s=86400.0 * 365.0,
        )
        self.wake = WakePipeline(mental_state=self.mental_state, config=wake_cfg)
        self.memory = AdaptiveMemory(db_path=data_dir / "adaptive_memory.db")
        self.graph = KnowledgeGraphStore(
            db_path=data_dir / "knowledge_graph.db",
            cloud_base_url=cloud_url,
            cloud_token=cloud_token,
        )
        # I ricordi veri del Capo arrivano dal cloud con l'export completo (`cloud_memory_sync`), in background
        # all'avvio e poi ogni 6 ore: così l'avvio non aspetta la rete.
        self._cloud_url, self._cloud_token = cloud_url, cloud_token
        self.cloud_sync_hours = float(cloud_sync_hours)
        self.last_cloud_sync: Optional[Dict[str, int]] = None

        # Ricordi locali persistenti: chat e pensieri restano su disco anche dopo un riavvio del PC.
        self.conversations = ConversationStore(data_dir / "conversations.db")
        self._last_chat_at = 0.0

        if self.graph.get_node("capo:profilo") is None:
            self.graph.upsert_node(
                node_id="capo:profilo",
                area="identita",
                label="Alessio (Capo)",
                content="Proprietario di Jarvis-Cast / Kestra su PC RTX 5070, portatile e telefono.",
                reason="bootstrap_unified_brain",
                mark_dirty=False,
            )

        self.registry = ToolRegistry()
        live_tools = mode in ("gpu", "vision")
        self.registry.register(OpenWindowsAppTool(dry_run=not live_tools))
        self.registry.register(OpenWebOrSearchTool(dry_run=not live_tools))
        self.registry.register(GraphMemoryTool(graph=self.graph))
        self.registry.register(ProcessWatchdogTool())

        if mode == "vision":
            vcfg = VisionConfig(model_id=model_id, models_dir=models_dir, load_in_4bit=True)
            self.backend: Any = LocalVisionSteeredLLM(neuro=self.neuro, config=vcfg)
            self.backend.load()
            self._wire_backend_providers()
            self.registry.register(VisionInspectTool(analyzer=self.backend.see_and_analyze))
            refresh_hook = lambda _w: self.backend.steering.refresh_weights_from_neurochemistry()
        elif mode == "gpu":
            scfg = SteeringConfig(model_id=model_id, models_dir=models_dir, load_in_4bit=True)
            self.backend = LocalSteeredLLM(neuro=self.neuro, config=scfg)
            self.backend.load()
            self._wire_backend_providers()
            refresh_hook = lambda _w: self.backend.steering.refresh_weights_from_neurochemistry()
        else:
            self.backend = MockLocalSteeredBackend(neuro=self.neuro)
            refresh_hook = lambda _w: None

        self.orchestrator = KestraOrchestrator(
            mental_state=self.mental_state,
            wake_pipeline=self.wake,
            reasoning_backend=self.backend,
            tool_registry=self.registry,
        )
        self.watchdog = LocalWatchdog(
            model_ready=lambda: getattr(self.backend, "_model", None) is not None,
            needs_model=mode in ("gpu", "vision") and not self.openai_backend,
            cloud_url=cloud_url,
            cloud_token=cloud_token,
        )
        self.consciousness = ConsciousnessLoop(
            neuro=self.neuro,
            mental_state=self.mental_state,
            wake_pipeline=self.wake,
            adaptive_memory=self.memory,
            knowledge_graph=self.graph,
            context_watcher=ContextWatcher(repeat_threshold=2),
            sleep_consolidator=SleepLoRAConsolidator(models_dir=models_dir),
            # Controlli veri (modello caricato, Worker che vede il PC) e riparazioni scelte da AdaptiveMemory.
            health_probe=lambda: asyncio.to_thread(self.watchdog.probe),
            recovery_executor=lambda name, method: asyncio.to_thread(self.watchdog.recover, name, method),
            text_sinks=[self._store_notice],
            steering_refresh_hook=refresh_hook,
            # Un battito ogni `thought_minutes`: il pensiero lo scrive il modello locale quando è libero.
            beat_interval_s=max(60.0, float(thought_minutes) * 60.0),
            thought_generator=(
                self._generate_thought
                if mode in ("gpu", "vision") and not (monologue_seconds > 0 and not self.openai_backend)
                else None
            ),
            thought_interval_s=max(30.0, float(thought_minutes) * 30.0),
            thought_context_provider=self._thought_context,
        )
        self.thought_minutes = float(thought_minutes)

        # Ragionamento interno continuo (inner_monologue.py): solo con il modello caricato qui.
        self._chats_waiting = 0
        self._last_gpu_request_at = 0.0
        self._agenda_cache: Tuple[float, Optional[Dict[str, Any]]] = (0.0, None)
        self.monologue_seconds = float(monologue_seconds)
        self.monologue_skips: Dict[str, int] = {}
        self.monologue: Optional[inner_monologue.InnerMonologue] = None
        if mode in ("gpu", "vision") and monologue_seconds > 0 and not self.openai_backend:
            self.monologue = inner_monologue.InnerMonologue(
                generate=self._monologue_generate,
                observe=self._monologue_observe,
                neuro=self.neuro,
                store=self.conversations,
                system_prompt=KESTRA_SYSTEM,
                memory_search=self._monologue_memory,
                look=self._monologue_look if mode == "vision" else None,
                diary_dir=data_dir / "monologo",
                # Cervello di supporto: solo se c'è il Worker (mai in test, mai offline).
                support=self._ask_cloud_support if (cloud_url and cloud_token) else None,
                support_state=inner_monologue.SupportState(data_dir / "supporto.json"),
            )

        # Riprende il filo: gli ultimi scambi salvati tornano nella memoria a breve termine del modello.
        if hasattr(self.backend, "_chat_history"):
            self.backend._chat_history = self.conversations.recent_history(max_turns=6)

        # Event loop asyncio dedicato su thread separato per serializzare l'accesso alla GPU
        self._loop = asyncio.new_event_loop()
        self._gpu_lock: Optional[asyncio.Lock] = None
        self._loop_thread = threading.Thread(target=self._run_loop, daemon=True, name="kestra-brain-loop")
        self._loop_thread.start()
        self._run_coro(self._init_async(auto_wake=auto_wake))

    def _wire_backend_providers(self) -> None:
        self.backend.set_learned_rules_provider(
            lambda _q: "\n".join(
                f"- {l.user_explanation}" for l in self.memory.get_unconsolidated_lessons(limit=20)
            )
        )
        self.backend.set_identity_provider(self._identity_block)

    def _identity_block(self) -> str:
        block = self.graph.user_identity_summary(max_nodes=12)
        thoughts = self.conversations.recent_thoughts(limit=2)
        if thoughts:
            block += "\nTuoi pensieri recenti (in quiete):\n" + "\n".join(f"- {t.text}" for t in thoughts)
        props = [p for p in self.conversations.open_proposals(limit=3) if p.kind != "problema"]
        if props:
            block += (
                "\nCose che volevi chiedere o proporre al Capo (tirale fuori solo se c'entrano, una alla volta):\n"
                + "\n".join(f"- {p.text}" for p in props)
            )
        return block

    def _store_notice(self, out: TextUIOutput) -> None:
        """I messaggi del watchdog finiscono tra le cose da dire al Capo, invece di perdersi."""
        text = str(out.text or "")
        kind = "problema"
        if text.startswith("[KESTRA AUTOCONSAPEVOLEZZA]"):
            # Proposta di fix nata dall'osservatore: resta una proposta, il codice non lo tocca da sola.
            kind, text = "proposta", text.replace("[KESTRA AUTOCONSAPEVOLEZZA]", "").strip()
        try:
            self.conversations.add_proposal(text, kind=kind)
        except Exception:
            pass

    def handle_observe(self, body: Dict[str, Any]) -> Dict[str, Any]:
        """Kestra OS, HUD o app segnalano un problema visto (finestra storta, errore nei log...)."""
        summary = str(body.get("summary") or "").strip()
        if not summary:
            return {"ok": False, "error": "Campo 'summary' obbligatorio."}
        obs = ContextObservation(
            category=str(body.get("category") or "segnalazione")[:40],
            summary=summary[:400],
            suspected_file=str(body.get("file") or "")[:200],
            severity=max(0.0, min(1.0, float(body.get("severity") or 0.5))),
        )
        proposal = self._run_coro(self.consciousness.observe_context_event(obs))
        return {"ok": True, "proposta": proposal.user_prompt_text if proposal else None}

    def _learn_if_teaching(self, user_text: str) -> Optional[int]:
        """'D'ora in poi...', 'ricordati che...', 'quando dico...': diventa una lezione permanente."""
        tail = str(user_text or "")[-400:]
        m = TEACH_RE.search(tail)
        if not m:
            return None
        expl = " ".join(tail[m.start(1):].split())[:300]
        if len(expl) < 12:
            return None
        lid = self.memory.learn_from_user_explanation(
            situation_key=expl[:60].lower(), correct_method="user_rule", user_explanation=expl
        )
        self.neuro.apply_stimulus("user_teaching", intensity=1.0)
        return lid

    def _remember_exchange(self, user_text: str, reply: str, source: str, device_id: str) -> None:
        try:
            self.conversations.add_exchange(clean_user(user_text), clean_reply(reply), source=source, device_id=device_id)
            self._learn_if_teaching(clean_user(user_text))
        except Exception:
            pass  # un ricordo non salvato non deve mai bloccare la risposta
        self._last_chat_at = time.time()

    def _thought_context(self) -> str:
        recent = self.conversations.recent_exchanges(limit=3)
        if not recent:
            return ""
        lines = [f"- Capo: {e.user_text[:160]} / Tu: {e.assistant_text[:160]}" for e in recent]
        return "Ultimi scambi con il Capo:\n" + "\n".join(lines)

    # ---------------------------------------------------------------- ragionamento interno continuo
    async def _monologue_generate(
        self, messages: Any, max_tokens: int, stop_check: Any, prefix: str = ""
    ) -> Tuple[str, bool]:
        assert self._gpu_lock is not None
        if stop_check():
            return "", True
        async with self._gpu_lock:
            text, _, _ = await asyncio.to_thread(
                openai_compat.generate_with_backend, self.backend, messages, max_tokens, 0.45, stop_check, prefix
            )
        return text, bool(stop_check())

    def _monologue_observe(self) -> Dict[str, Any]:
        at, export = self._agenda_cache
        if time.time() - at > 600:
            export = cloud_memory_sync.load_saved_export(self.data_dir)
            self._agenda_cache = (time.time(), export)
        # Solo uno scambio vero e recente (ultimi 30 minuti), non gli avvisi del controllo di onestà.
        last = [
            e for e in self.conversations.recent_exchanges(limit=1)
            if time.time() - e.at < 1800 and not e.assistant_text.startswith("Attenzione Capo")
        ]
        metrics = inner_monologue.gpu_stats()
        try:
            import torch

            if torch.cuda.is_available():
                metrics["vram_kestra_mb"] = round(torch.cuda.memory_allocated() / 2**20, 1)
                metrics["vram_picco_mb"] = round(torch.cuda.max_memory_allocated() / 2**20, 1)
        except Exception:
            pass
        return {
            "ora": time.strftime("%A %d/%m %H:%M"),
            "finestra": inner_monologue.foreground_window_title(),
            "inattivo_s": inner_monologue.idle_seconds(),
            "agenda": inner_monologue.agenda_text(export),
            "ultimo_scambio": (
                f"Capo: {last[0].user_text[:120]} / Tu: {last[0].assistant_text[:120]}" if last else ""
            ),
            "metriche": metrics,
        }

    async def _ask_cloud_support(self, messages: List[Dict[str, Any]]) -> Optional[Tuple[str, str]]:
        """Lo stesso momento lo pensa un modello cloud gratuito (Worker: /api/kestra/supporto, solo cloud)."""

        def _call() -> Optional[Tuple[str, str]]:
            req = urllib.request.Request(
                self._cloud_url.rstrip("/") + "/api/kestra/supporto",
                data=json.dumps({"messages": messages, "max_tokens": 250}).encode("utf-8"),
                headers={
                    "Authorization": f"Bearer {self._cloud_token}",
                    "Content-Type": "application/json",
                    "User-Agent": "KestraCore/1.0",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=40) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
            except Exception:
                return None  # Worker vecchio, rete giù o crediti finiti: il pensiero resta quello di Kestra
            text = str(data.get("text") or "").strip()
            return (text, str(data.get("model") or "")) if data.get("ok") and text else None

        return await asyncio.to_thread(_call)

    def _monologue_look(self, kind: str) -> Any:
        try:
            from .vision_engine import capture_screen_frame, capture_webcam_frame

            return capture_webcam_frame(max_size=448) if kind == "webcam" else capture_screen_frame(max_size=448)
        except Exception:
            return None  # webcam occupata o assente: si pensa senza guardare

    def _monologue_memory(self, question: str) -> str:
        words = sorted(inner_monologue.content_words(question), key=len, reverse=True)[:3]
        found: List[str] = []
        seen = set()
        for w in words:
            for n in self.graph.search_nodes(w, limit=2):
                if n.node_id not in seen:
                    seen.add(n.node_id)
                    found.append(f"{n.label}: {n.content[:120]}" if n.content else n.label)
        return " | ".join(found)[:400]

    def monologue_gate(self) -> Optional[str]:
        """Perché il ragionamento interno deve aspettare (None = può pensare)."""
        if self.monologue is None:
            return "spento"
        if self.wake.state == SleepState.DEEP_SLEEP:
            return "letargo"
        if self._chats_waiting > 0 or (self._gpu_lock is not None and self._gpu_lock.locked()):
            return "gpu_occupata_da_kestra"
        if time.time() - self._last_gpu_request_at < 45:
            return "chat_recente"
        util = inner_monologue.gpu_stats().get("gpu_util")
        if util is not None and util > 40:
            return "gpu_usata_da_altro"  # giochi, video, addestramento...
        return None

    async def _monologue_loop(self) -> None:
        assert self.monologue is not None
        while True:
            await asyncio.sleep(self.monologue_seconds)
            reason = await asyncio.to_thread(self.monologue_gate)
            if reason:
                self.monologue_skips[reason] = self.monologue_skips.get(reason, 0) + 1
                continue
            self.monologue.interrupt = False
            try:
                rec = await self.monologue.step()
                if rec is None:
                    why = getattr(self.monologue, "last_skip", "interrotto_da_chat")
                    self.monologue_skips[why] = self.monologue_skips.get(why, 0) + 1
            except Exception:
                self.monologue_skips["errore"] = self.monologue_skips.get("errore", 0) + 1

    def _gpu_request_started(self) -> None:
        """Una chat ha la precedenza: interrompe subito il pensiero in corso."""
        self._chats_waiting += 1
        self._last_gpu_request_at = time.time()
        if self.monologue is not None:
            self.monologue.interrupt = True

    def _gpu_request_done(self) -> None:
        self._chats_waiting = max(0, self._chats_waiting - 1)
        self._last_gpu_request_at = time.time()

    def handle_monologue(self, n: int = 50) -> Dict[str, Any]:
        recs = self.conversations.recent_monologue(limit=max(1, min(500, n)))
        return {
            "ok": True,
            "attivo": self.monologue is not None,
            "ogni_secondi": self.monologue_seconds,
            "stato": self.monologue_gate() or "pensa",
            "salti": dict(self.monologue_skips),
            "statistiche": self.conversations.monologue_stats(),
            "cervello_di_supporto": (
                {"attivo": self.monologue._support is not None, **self.monologue.support_state.as_dict()}
                if self.monologue is not None
                else {"attivo": False}
            ),
            "giri": [vars(r) for r in recs],
        }

    async def _generate_thought(self, context: str) -> Optional[str]:
        """Pensiero in quiete scritto dal modello locale. Mai mentre il Capo sta parlando o la GPU è occupata."""
        if self._gpu_lock is None or self._gpu_lock.locked() or not self.llm_ready() or self.openai_backend:
            return None
        if time.time() - self._last_chat_at < 120:
            return None
        messages = [
            {"role": "system", "content": KESTRA_SYSTEM + "\n\n" + context},
            {
                "role": "user",
                "content": (
                    "Momento di quiete, nessuno ti sta parlando. Scrivi in prima persona un tuo pensiero breve "
                    "(1-2 frasi) su come ti senti adesso o su cosa ti torna in mente. Non inventare fatti nuovi. "
                    "Se ti viene una domanda o un'idea davvero utile per il Capo, aggiungila su una seconda riga "
                    "che inizia con 'PROPOSTA:'. Altrimenti scrivi solo il pensiero."
                ),
            },
        ]
        async with self._gpu_lock:
            text, _, _ = await asyncio.to_thread(openai_compat.generate_with_backend, self.backend, messages, 120, 0.8)
        clean, proposal = split_thought(text)
        if proposal:
            self.conversations.add_proposal(proposal, kind="domanda" if proposal.endswith("?") else "proposta")
        if clean and not clean.startswith("{"):
            axes = self.neuro.telemetry().get("axes", {})
            self.conversations.add_thought(clean, valence=float(axes.get("valence", 0.0)), arousal=float(axes.get("arousal", 0.0)))
        return clean or None

    def _run_loop(self) -> None:
        asyncio.set_event_loop(self._loop)
        self._loop.run_forever()

    def _run_coro(self, coro: Any, timeout: float = 90.0) -> Any:
        fut = asyncio.run_coroutine_threadsafe(coro, self._loop)
        return fut.result(timeout=timeout)

    async def _init_async(self, auto_wake: bool) -> None:
        self._gpu_lock = asyncio.Lock()
        if auto_wake:
            now = time.monotonic()
            await self.orchestrator.process_acoustic_frame(
                AcousticFrame(timestamp_s=now, dominant_frequencies_hz=(1850.0, 2450.0), energy_ratio=0.5, rms=350.0)
            )
            await self.orchestrator.process_stt_transcript("protocollo ossidiana attiva nucleo", stt_confidence=0.95)
        # Dopo il risveglio: il primo battito di coscienza trova Kestra già sveglia.
        if self.thought_minutes > 0:
            self._consciousness_task = asyncio.ensure_future(self.consciousness.run_forever())
        if self.cloud_sync_hours > 0 and self._cloud_url and self._cloud_token:
            self._cloud_sync_task = asyncio.ensure_future(self._cloud_sync_loop())
        if self.monologue is not None:
            self._monologue_task = asyncio.ensure_future(self._monologue_loop())

    async def _cloud_sync_loop(self) -> None:
        while True:
            try:
                res = await asyncio.to_thread(
                    cloud_memory_sync.sync_all, self.graph, self._cloud_url, self._cloud_token, self.data_dir
                )
                if res is not None:
                    self.last_cloud_sync = res
            except Exception:
                pass  # rete giù o server chiuso: riprova al prossimo giro, il grafo resta com'è
            await asyncio.sleep(self.cloud_sync_hours * 3600.0)

    def close(self) -> None:
        self.consciousness.stop()
        for name in ("_consciousness_task", "_cloud_sync_task", "_monologue_task"):
            task = getattr(self, name, None)
            if task is not None:
                self._loop.call_soon_threadsafe(task.cancel)
        self._loop.call_soon_threadsafe(self._loop.stop)
        self.memory.close()
        self.graph.close()
        self.conversations.close()

    def llm_ready(self) -> bool:
        """C'è un modello vero pronto a rispondere su /v1/chat/completions?"""
        if self.openai_backend:
            at, ok = self._backend_check
            if time.time() - at > 15:
                ok = openai_compat.list_backend_models(self.openai_backend) is not None
                self._backend_check = (time.time(), ok)
            return ok
        return self.mode != "mock" and getattr(self.backend, "_model", None) is not None

    def local_model_name(self) -> str:
        if self.openai_backend:
            return self.openai_model or "kestra-local"
        return self.model_id

    def handle_health(self) -> Dict[str, Any]:
        return {
            "ok": True,
            "mode": "openai-proxy" if self.openai_backend else self.mode,
            "llm_ready": self.llm_ready(),
            "model_id": self.local_model_name(),
            "lora": getattr(self.backend, "active_lora", None),
            "ricordi_chat": self.conversations.count_exchanges(),
            "ultimo_sync_ricordi": self.last_cloud_sync,
            "sleep_state": self.wake.state.value,
            "tts_mute": True,
            "uptime_s": round(time.time() - self.started_at, 1),
        }

    def handle_state(self) -> Dict[str, Any]:
        return {
            "sleep_state": self.wake.state.value,
            "tts_mute": True,
            "neuro": self.neuro.telemetry(),
            "mental_state": self.mental_state.snapshot().as_vector(),
            "recent_thoughts": [f.thought_summary for f in self.consciousness.thought_journal[-5:]],
            "controlli": self.watchdog.as_dict(),
            "domande_e_proposte": [
                {"id": p.proposal_id, "tipo": p.kind, "text": p.text} for p in self.conversations.open_proposals(limit=10)
            ],
            "pensieri_del_modello": [
                {"at": t.at, "text": t.text} for t in self.conversations.recent_thoughts(limit=5)
            ],
        }

    def handle_wake(self, body: Dict[str, Any]) -> Dict[str, Any]:
        async def _do() -> Dict[str, Any]:
            now = time.monotonic()
            if body.get("acoustic_matched", True):
                await self.orchestrator.process_acoustic_frame(
                    AcousticFrame(
                        timestamp_s=now,
                        dominant_frequencies_hz=(1850.0, 2450.0),
                        energy_ratio=0.5,
                        rms=350.0,
                    )
                )
            passphrase = str(body.get("passphrase") or "protocollo ossidiana attiva nucleo")
            out = await self.orchestrator.process_stt_transcript(passphrase, stt_confidence=0.95)
            return {
                "sleep_state": out.sleep_state.value,
                "transitioned": out.handled,
                "reply": out.ui_output.text if out.ui_output else "",
                "tts_mute": True,
            }

        return self._run_coro(_do())

    def handle_sleep(self) -> Dict[str, Any]:
        async def _do() -> Dict[str, Any]:
            self.wake.force_sleep(reason="api_sleep_request")
            rep = await self.consciousness.step_once()
            return {
                "sleep_state": rep.sleep_state.value,
                "lora_dataset_exported": rep.lora_dataset_exported,
                "tts_mute": True,
            }

        return self._run_coro(_do())

    def handle_openai_chat(self, body: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        """POST /v1/chat/completions: stessa richiesta che il Worker manderebbe ai modelli cloud."""
        messages = body.get("messages")
        if not isinstance(messages, list) or not messages:
            return 400, {"error": {"message": "Campo 'messages' obbligatorio."}}
        max_tokens = int(body.get("max_tokens") or 1200)
        temperature = float(body.get("temperature") if body.get("temperature") is not None else 0.4)

        if self.openai_backend:
            fwd = dict(body)
            req_model = str(fwd.get("model") or "")
            if not req_model or req_model == "kestra-local":
                fwd["model"] = self.openai_model or (openai_compat.list_backend_models(self.openai_backend) or ["kestra-local"])[0]
            return openai_compat.proxy_openai(self.openai_backend, fwd)

        if not self.llm_ready():
            return 503, {"error": {"message": "Nessun modello locale caricato (modalità mock): usa i modelli cloud."}}

        async def _do() -> Tuple[str, int, int]:
            assert self._gpu_lock is not None
            async with self._gpu_lock:
                return await asyncio.to_thread(
                    openai_compat.generate_with_backend, self.backend, messages, max_tokens, temperature
                )

        self._gpu_request_started()
        try:
            text, n_in, n_out = self._run_coro(_do(), timeout=240.0)
        except openai_compat.LocalModelUnavailable as exc:
            return 422, {"error": {"message": str(exc)}}
        except Exception as exc:
            return 500, {"error": {"message": f"errore del modello locale: {exc}"[:300]}}
        finally:
            self._gpu_request_done()
        if not text:
            return 502, {"error": {"message": "risposta vuota"}}
        # Salva solo le chat vere con il Capo (prompt di Kestra), non i lavori tecnici del cloud.
        sys_txt = " ".join(str(m.get("content") or "") for m in messages if isinstance(m, dict) and m.get("role") == "system")
        last_user = next(
            (m.get("content") for m in reversed(messages) if isinstance(m, dict) and m.get("role") == "user"), ""
        )
        if "Sei KESTRA" in sys_txt and isinstance(last_user, str):
            self._remember_exchange(last_user, text, source="cloud", device_id="worker")
        return 200, openai_compat.completion_payload(text, self.local_model_name(), n_in, n_out)

    def handle_chat(self, body: Dict[str, Any]) -> Dict[str, Any]:
        message = str(body.get("message") or "").strip()
        device_id = str(body.get("device_id") or "unknown").strip()
        image_b64 = body.get("image_b64")

        if not message and not image_b64:
            return {"ok": False, "error": "Campo 'message' o 'image_b64' richiesto.", "tts_mute": True}

        async def _do() -> Dict[str, Any]:
            assert self._gpu_lock is not None
            async with self._gpu_lock:
                # Se arriva un fotogramma remoto (es. webcam del portatile o camera del telefono)
                if image_b64 and hasattr(self.backend, "see_and_analyze"):
                    from PIL import Image

                    raw = base64.b64decode(str(image_b64).split(",")[-1])
                    img = Image.open(io.BytesIO(raw)).convert("RGB")
                    img.thumbnail((768, 768))
                    reply = await self.backend.see_and_analyze(
                        message or "Descrivi in modo conciso cosa vedi.",
                        img,
                        source=f"remote_camera:{device_id}",
                    )
                    return {
                        "ok": True,
                        "device_id": device_id,
                        "sleep_state": self.wake.state.value,
                        "reply": reply,
                        "channel": "hud_text_stream",
                        "tts_mute": True,
                        "neuro": self.neuro.telemetry(),
                    }

                low = message.lower()
                if any(w in low for w in ("errore", "non funziona", "rotto", "problema", "bloccato")):
                    self.neuro.apply_stimulus("user_frustration", intensity=0.8)
                elif any(w in low for w in ("grazie", "brava", "ottimo", "perfetto")):
                    self.neuro.apply_stimulus("positive_feedback", intensity=0.8)
                elif "?" in message:
                    self.neuro.apply_stimulus("novel_discovery", intensity=0.6)
                else:
                    self.neuro.apply_stimulus("bonding", intensity=0.35)
                self.neuro.sync_into_mental_state(self.mental_state)

                out = await self.orchestrator.process_stt_transcript(message, allow_open_session_followup=True)
                reply_text = (
                    out.ui_output.text
                    if out.ui_output is not None
                    else "[DEEP_SLEEP] Kestra è in letargo (0 LLM). Invia /api/core/wake."
                )
                if out.handled and out.ui_output is not None:
                    # "Unica Voce" del Worker: l'azione l'ha GIÀ fatta il cloud e qui chiede solo di riferirla.
                    # Debug 27/11: "70gr" salvato davvero, ma questa guardia diceva al Capo "non è salvato niente".
                    relayed = is_worker_relay(message)
                    reply_text = honest_reply(reply_text, executed_tools=len(out.tool_results) + (1 if relayed else 0))
                    self._remember_exchange(message, reply_text, source="lan", device_id=device_id)
                return {
                    "ok": out.handled,
                    "device_id": device_id,
                    "sleep_state": out.sleep_state.value,
                    "reply": reply_text,
                    "channel": out.ui_output.channel if out.ui_output else "hud_text_stream",
                    "earcon": out.ui_output.earcon.value if (out.ui_output and out.ui_output.earcon) else None,
                    "tts_mute": True,
                    "neuro": self.neuro.telemetry(),
                }

        self._gpu_request_started()
        try:
            return self._run_coro(_do())
        finally:
            self._gpu_request_done()

    def handle_stimulus(self, body: Dict[str, Any]) -> Dict[str, Any]:
        stim = str(body.get("stimulus") or "bonding").strip()
        intensity = float(body.get("intensity", 1.0))
        self.neuro.apply_stimulus(stim, intensity=intensity)
        self.neuro.sync_into_mental_state(self.mental_state)
        if hasattr(self.backend, "steering"):
            self.backend.steering.refresh_weights_from_neurochemistry()
        return {"ok": True, "stimulus": stim, "neuro": self.neuro.telemetry()}

    def handle_learn(self, body: Dict[str, Any]) -> Dict[str, Any]:
        expl = str(body.get("explanation") or "").strip()
        if not expl:
            return {"ok": False, "error": "Campo 'explanation' obbligatorio."}
        sit = str(body.get("situation_key") or expl[:60].lower())
        meth = str(body.get("correct_method") or "user_rule")
        lid = self.memory.learn_from_user_explanation(
            situation_key=sit,
            correct_method=meth,
            user_explanation=expl,
        )
        self.neuro.apply_stimulus("user_teaching", intensity=1.0)
        return {"ok": True, "lesson_id": lid, "saved": expl}


def create_brain_http_server(
    runtime: UnifiedBrainRuntime,
    host: str = "0.0.0.0",
    port: int = 47850,
) -> ThreadingHTTPServer:
    """Costruisce il `ThreadingHTTPServer` collegato a `UnifiedBrainRuntime`."""

    class BrainRequestHandler(BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:
            return  # log silenzioso

        def _send_json(self, code: int, payload: Dict[str, Any]) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.end_headers()
            self.wfile.write(raw)

        def _check_auth(self) -> bool:
            if not runtime.auth_token:
                return True
            hdr = self.headers.get("Authorization", "")
            if hdr == f"Bearer {runtime.auth_token}":
                return True
            self._send_json(401, {"ok": False, "error": "Token non valido o mancante."})
            return False

        def _read_json_body(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(min(length, 12 * 1024 * 1024))
            try:
                data = json.loads(raw.decode("utf-8"))
                return data if isinstance(data, dict) else {}
            except Exception:
                return {}

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/" or path == "/index.html":
                raw = MINI_HUD_HTML.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return

            if path == "/health":
                self._send_json(200, runtime.handle_health())
                return

            if not self._check_auth():
                return

            if path == "/api/core/state":
                self._send_json(200, runtime.handle_state())
                return

            if path == "/v1/models":
                self._send_json(200, {"object": "list", "data": [{"id": runtime.local_model_name(), "object": "model", "owned_by": "kestra"}] if runtime.llm_ready() else []})
                return

            if path == "/api/core/monologo":
                qs = urllib.parse.parse_qs(parsed.query)
                self._send_json(200, runtime.handle_monologue(int((qs.get("n") or ["50"])[0] or 50)))
                return

            if path == "/api/core/graph":
                qs = urllib.parse.parse_qs(parsed.query)
                q = (qs.get("q") or [""])[0].strip()
                if q:
                    nodes = runtime.graph.search_nodes(q, limit=15)
                    self._send_json(
                        200,
                        {"ok": True, "nodes": [{"id": n.node_id, "area": n.area, "label": n.label, "content": n.content} for n in nodes]},
                    )
                else:
                    self._send_json(200, {"ok": True, "summary": runtime.graph.user_identity_summary(max_nodes=20)})
                return

            self._send_json(404, {"ok": False, "error": f"Rotta non trovata: {path}"})

        def do_POST(self) -> None:
            path = urllib.parse.urlparse(self.path).path
            if not self._check_auth():
                return
            body = self._read_json_body()

            if path == "/v1/chat/completions":
                code, payload = runtime.handle_openai_chat(body)
                self._send_json(code, payload)
            elif path == "/api/core/chat":
                self._send_json(200, runtime.handle_chat(body))
            elif path == "/api/core/wake":
                self._send_json(200, runtime.handle_wake(body))
            elif path == "/api/core/sleep":
                self._send_json(200, runtime.handle_sleep())
            elif path == "/api/core/stimulus":
                self._send_json(200, runtime.handle_stimulus(body))
            elif path == "/api/core/observe":
                self._send_json(200, runtime.handle_observe(body))
            elif path == "/api/core/proposals/done":
                runtime.conversations.mark_proposal_done(int(body.get("id") or 0))
                self._send_json(200, {"ok": True})
            elif path == "/api/core/learn":
                self._send_json(200, runtime.handle_learn(body))
            elif path == "/api/core/graph/upsert":
                label = str(body.get("label") or "").strip()
                if not label:
                    self._send_json(400, {"ok": False, "error": "Campo 'label' obbligatorio."})
                    return
                area = str(body.get("area") or "preferenze")
                nid = str(body.get("node_id") or f"{area}:{label.lower().replace(' ', '_')[:32]}")
                node = runtime.graph.upsert_node(
                    node_id=nid, area=area, label=label, content=str(body.get("content") or ""), reason="lan_api_upsert"
                )
                self._send_json(200, {"ok": True, "node_id": node.node_id})
            else:
                self._send_json(404, {"ok": False, "error": f"Rotta non trovata: {path}"})

    return ThreadingHTTPServer((host, port), BrainRequestHandler)


def _detect_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return str(s.getsockname()[0])
    except Exception:
        return "127.0.0.1"


def main() -> None:
    parser = argparse.ArgumentParser(description="Avvia il Server HTTP/LAN del Cervello Unico di Kestra")
    parser.add_argument("--host", default="0.0.0.0", help="Indirizzo di bind (default 0.0.0.0 per tutta la LAN)")
    parser.add_argument("--port", type=int, default=47850, help="Porta HTTP (default 47850)")
    parser.add_argument("--mode", choices=("vision", "gpu", "mock"), default="vision", help="Modalità cervello")
    parser.add_argument("--model", default="Qwen/Qwen2.5-VL-7B-Instruct", help="Modello HuggingFace")
    parser.add_argument("--no-auth", action="store_true", help="Disabilita token in rete locale privata di test")
    parser.add_argument(
        "--openai-backend",
        default="",
        help="Server OpenAI-compatibile sul PC a cui inoltrare /v1/chat/completions (es. Ollama http://127.0.0.1:11434/v1)",
    )
    parser.add_argument("--openai-model", default="", help="Modello da usare sul backend (es. qwen2.5:14b)")
    parser.add_argument(
        "--pensieri-minuti",
        type=float,
        default=15.0,
        help="Ogni quanti minuti Kestra pensa da sola col modello locale (0 = mai)",
    )
    parser.add_argument(
        "--sync-ore", type=float, default=6.0, help="Ogni quante ore riscaricare tutti i ricordi dal cloud (0 = mai)"
    )
    parser.add_argument(
        "--monologo-secondi",
        type=float,
        default=90.0,
        help="Ogni quanti secondi Kestra ragiona tra sé a PC libero (0 = mai; sostituisce il pensiero ogni 15 minuti)",
    )
    args = parser.parse_args()

    runtime = UnifiedBrainRuntime(
        mode=args.mode,
        model_id=args.model,
        auth_token="" if args.no_auth else None,
        openai_backend=args.openai_backend,
        openai_model=args.openai_model,
        thought_minutes=args.pensieri_minuti,
        cloud_sync_hours=args.sync_ore,
        monologue_seconds=args.monologo_secondi,
    )
    server = create_brain_http_server(runtime, host=args.host, port=args.port)
    lan_ip = _detect_lan_ip()
    print("\n========================================================")
    print("  ◆ KESTRA · CERVELLO UNICO LAN ATTIVO (TTS = MUTE)")
    print(f"  Modalità:   {args.mode} ({args.model})")
    print(f"  Locale PC:  http://127.0.0.1:{args.port}")
    print(f"  LAN (WiFi): http://{lan_ip}:{args.port}")
    print(f"  Auth Token: {'ATTIVO (da config.local.json / env)' if runtime.auth_token else 'DISATTIVATO (--no-auth)'}")
    print("========================================================\n")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nArresto server Kestra Cervello Unico...")
    finally:
        server.server_close()
        runtime.close()


if __name__ == "__main__":
    main()
