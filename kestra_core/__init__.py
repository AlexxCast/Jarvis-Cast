"""
Pacchetto core dell'orchestratore autonomo Kestra per Jarvis-Cast.

Moduli:
- kestra_state: spazio vettoriale omeostatico base e vincoli di sampling.
- neurochemistry: 7 neurotrasmettitori, 6 emozioni, Valenza x Arousal, Sentimento e Stato d'animo.
- neural_steering: Activation Steering sui layer PyTorch + Dynamic LoRA + consolidamento DEEP_SLEEP.
- adaptive_memory: cambio strategia automatico e apprendimento permanente dalle spiegazioni del Capo.
- knowledge_graph: mirror locale SQLite del grafo a nodi di Jarvis-Cast con sync bidirezionale.
- self_evolution: osservatore del contesto, proposte proattive e auto-fix sicuro su branch + test.
- consciousness_loop: ciclo continuo di pensiero/introspezione e watchdog a 0 token.
- wake_pipeline: FSM DEEP_SLEEP / AWAKE con risveglio a doppio fattore.
- orchestrator: loop di orchestrazione disaccoppiato (Tool Use) con vincolo Strict Audio Mute.
"""

from .adaptive_memory import AdaptiveMemory, PendingLoRALesson, StrategyChoice
from .brain_client import BrainReply, UnifiedBrainClient
from .brain_server import UnifiedBrainRuntime, create_brain_http_server
from .consciousness_loop import ConsciousnessBeatReport, ConsciousnessLoop, ProcessHealthStatus
from .kestra_state import (
    FormaMentis,
    KestraMentalState,
    SamplingConstraints,
    StateEventType,
    StateSnapshot,
)
from .knowledge_graph import GraphNode, KnowledgeGraphStore
from .neural_steering import (
    ActivationSteeringEngine,
    DynamicLoRABlender,
    LocalSteeredLLM,
    MockLocalSteeredBackend,
    SleepLoRAConsolidator,
    SteeringConfig,
    configure_model_cache_dir,
)
from .neurochemistry import (
    AffectiveAxes,
    BasicEmotions,
    FeelingState,
    MoodState,
    NeurochemicalEngine,
    Neurotransmitters,
    ThoughtAppraisal,
)
from .orchestrator import (
    AudioMuteViolationError,
    EarconCue,
    KestraOrchestrator,
    OrchestratorOutput,
    OperationalTool,
    ReasoningBackend,
    ReasoningDecision,
    StrictOutputPolicyEnforcer,
    TextUIOutput,
    ToolCallRequest,
    ToolExecutionResult,
    ToolRegistry,
)
from .self_evolution import (
    CodeEvolutionBackend,
    ContextObservation,
    ContextWatcher,
    EvolutionResult,
    FixProposal,
    PatchBundle,
    SelfEvolutionEngine,
)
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
from .wake_pipeline import (
    AcousticFrame,
    AcousticPatternMatcher,
    AcousticSignature,
    SemanticPassphraseMatcher,
    SleepState,
    WakeDecision,
    WakePipeline,
    WakePipelineConfig,
)

__all__ = [
    "AdaptiveMemory",
    "PendingLoRALesson",
    "StrategyChoice",
    "ConsciousnessBeatReport",
    "ConsciousnessLoop",
    "ProcessHealthStatus",
    "FormaMentis",
    "KestraMentalState",
    "SamplingConstraints",
    "StateEventType",
    "StateSnapshot",
    "GraphNode",
    "KnowledgeGraphStore",
    "ActivationSteeringEngine",
    "DynamicLoRABlender",
    "LocalSteeredLLM",
    "MockLocalSteeredBackend",
    "SleepLoRAConsolidator",
    "SteeringConfig",
    "configure_model_cache_dir",
    "AffectiveAxes",
    "BasicEmotions",
    "FeelingState",
    "MoodState",
    "NeurochemicalEngine",
    "Neurotransmitters",
    "ThoughtAppraisal",
    "AudioMuteViolationError",
    "EarconCue",
    "KestraOrchestrator",
    "OrchestratorOutput",
    "OperationalTool",
    "ReasoningBackend",
    "ReasoningDecision",
    "StrictOutputPolicyEnforcer",
    "TextUIOutput",
    "ToolCallRequest",
    "ToolExecutionResult",
    "ToolRegistry",
    "CodeEvolutionBackend",
    "ContextObservation",
    "ContextWatcher",
    "EvolutionResult",
    "FixProposal",
    "PatchBundle",
    "SelfEvolutionEngine",
    "AcousticFrame",
    "AcousticPatternMatcher",
    "AcousticSignature",
    "SemanticPassphraseMatcher",
    "SleepState",
    "WakeDecision",
    "WakePipeline",
    "WakePipelineConfig",
]
