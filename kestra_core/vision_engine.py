"""
vision_engine.py — Vista Locale Multimodale (Webcam + Schermo) con Qwen2.5-VL-7B + Activation Steering.

Architettura:
- Un unico cervello multimodale locale (`Qwen/Qwen2.5-VL-7B-Instruct`, ~6 GB VRAM in 4-bit
  sulla RTX 5070, salvato su E:\\kestra_models) che:
    1. Ragiona e chiama tool come `LocalSteeredLLM`.
    2. Vede la webcam (es. te, postura, oggetti) e lo schermo del PC (per diagnosi OS / finestre).
    3. Riceve gli stessi PyTorch forward hook (`ActivationSteeringEngine`) sui layer del decoder,
       così i 7 neurotrasmettitori modulano fisicamente la rete anche durante l'analisi visiva.
- Dipendenze opzionali (`pillow`, `opencv-python`, `qwen-vl-utils`): il modulo resta
  importabile senza errori anche durante unit test senza GPU/webcam.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
import logging
from pathlib import Path
from typing import Any, Callable, Dict, List, Mapping, Optional, Sequence, Tuple

from .kestra_state import SamplingConstraints
from .neural_steering import (
    ActivationSteeringEngine,
    attach_active_lora,
    DEFAULT_MODELS_DIR,
    LocalSteeredLLM,
    SteeringConfig,
    configure_model_cache_dir,
)
from .neurochemistry import NeurochemicalEngine
from .orchestrator import ReasoningDecision, ToolExecutionResult

logger = logging.getLogger("kestra.vision")


def capture_webcam_frame(camera_index: int = 0, max_size: int = 768) -> Any:
    """Cattura un singolo fotogramma RGB dalla webcam come `PIL.Image.Image`."""
    import cv2
    from PIL import Image

    backend = getattr(cv2, "CAP_DSHOW", 0)
    cap = cv2.VideoCapture(camera_index, backend) if backend else cv2.VideoCapture(camera_index)
    if not cap.isOpened():
        cap.release()
        raise RuntimeError(f"Impossibile aprire la webcam (indice {camera_index}).")
    try:
        # Scarta 2 frame iniziali per stabilizzare l'esposizione automatica
        frame = None
        for _ in range(3):
            ok, f = cap.read()
            if ok and f is not None:
                frame = f
        if frame is None:
            raise RuntimeError("La webcam non ha restituito nessun fotogramma.")
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        img = Image.fromarray(rgb)
        img.thumbnail((max_size, max_size))
        return img
    finally:
        cap.release()


def capture_screen_frame(max_size: int = 1024) -> Any:
    """Cattura uno screenshot del monitor principale come `PIL.Image.Image`."""
    from PIL import ImageGrab

    img = ImageGrab.grab()
    img.thumbnail((max_size, max_size))
    return img


@dataclass(frozen=True)
class VisionConfig:
    """Configurazione del modello multimodale locale (RTX 5070 12 GB)."""

    model_id: str = "Qwen/Qwen2.5-VL-7B-Instruct"
    models_dir: Path = DEFAULT_MODELS_DIR
    load_in_4bit: bool = True
    target_layers: Tuple[int, ...] = (12, 15, 18, 21)
    steering_strength: float = 0.85
    vectors_filename: str = "steering_vectors_vl.pt"


class LocalVisionSteeredLLM:
    """
    Cervello unico multimodale locale (`Qwen2.5-VL-7B-Instruct`) con:
    - Activation Steering sui layer del language decoder;
    - Function Calling compatibile con `KestraOrchestrator`;
    - Analisi diretta di webcam e schermo (`see_and_analyze`).
    """

    def __init__(self, neuro: NeurochemicalEngine, config: Optional[VisionConfig] = None) -> None:
        self.neuro = neuro
        self.config = config or VisionConfig()
        configure_model_cache_dir(self.config.models_dir)
        steer_cfg = SteeringConfig(
            model_id=self.config.model_id,
            models_dir=self.config.models_dir,
            load_in_4bit=self.config.load_in_4bit,
            target_layers=self.config.target_layers,
            steering_strength=self.config.steering_strength,
            vectors_filename=self.config.vectors_filename,
        )
        self.steering = ActivationSteeringEngine(neuro=self.neuro, config=steer_cfg)
        self._model: Any = None
        self.active_lora: Optional[str] = None
        self._processor: Any = None
        self._chat_history: List[Dict[str, str]] = []
        self._max_history_turns: int = 12
        self._rolling_summary: List[str] = []
        self._learned_rules_provider: Optional[Any] = None
        self._identity_provider: Optional[Any] = None

    def set_learned_rules_provider(self, provider: Any) -> None:
        self._learned_rules_provider = provider

    def set_identity_provider(self, provider: Any) -> None:
        self._identity_provider = provider

    def load(self) -> None:
        """Carica Qwen2.5-VL-7B-Instruct in 4-bit su CUDA e aggancia gli hook PyTorch."""
        import torch
        from transformers import AutoProcessor, BitsAndBytesConfig, Qwen2_5_VLForConditionalGeneration

        already_4bit = "bnb-4bit" in self.config.model_id.lower()
        quant_cfg = (
            BitsAndBytesConfig(
                load_in_4bit=True,
                bnb_4bit_quant_type="nf4",
                bnb_4bit_compute_dtype=torch.bfloat16,
                bnb_4bit_use_double_quant=True,
                llm_int8_skip_modules=["visual", "lm_head"],
            )
            if (self.config.load_in_4bit and not already_4bit)
            else None
        )
        self._processor = AutoProcessor.from_pretrained(self.config.model_id)
        # Forza tutto il modello (vision tower + decoder) su cuda:0 per evitare layer FP4/NF4 non inizializzati
        device_map: Any = {"": 0} if torch.cuda.is_available() else "auto"
        load_kwargs: Dict[str, Any] = {
            "device_map": device_map,
            "torch_dtype": torch.bfloat16 if torch.cuda.is_available() else torch.float32,
        }
        if quant_cfg is not None:
            load_kwargs["quantization_config"] = quant_cfg
        # Attenzione "sdpa" (memory-efficient): con quella di default un prompt del Worker da ~9.500 token
        # chiedeva 9-14 GiB solo per la matrice d'attenzione → CUDA out of memory (diagnosi 27/11).
        try:
            self._model = Qwen2_5_VLForConditionalGeneration.from_pretrained(
                self.config.model_id, attn_implementation="sdpa", **load_kwargs,
            )
        except (TypeError, ValueError, ImportError):
            self._model = Qwen2_5_VLForConditionalGeneration.from_pretrained(
                self.config.model_id,
                **load_kwargs,
            )
        # Inizializza eventuali layer Linear4bit/LinearFP4 nella vision tower lasciati senza quant_state
        # Nota: se il peso è già su cuda:0, `.to("cuda:0")` è un no-op; serve il passaggio cpu -> cuda:0
        # per forzare `Params4bit.cuda()` a creare `quant_state`.
        if torch.cuda.is_available():
            for mod in self._model.modules():
                w = getattr(mod, "weight", None)
                if w is not None and "4bit" in type(w).__name__.lower():
                    if getattr(w, "quant_state", None) is None:
                        mod.to("cpu")
                        mod.to("cuda:0")
        if hasattr(self._model, "generation_config") and self._model.generation_config is not None:
            self._model.generation_config.max_length = None
        # Aggancia gli hook ai layer del decoder testuale se individuabili
        try:
            tokenizer = getattr(self._processor, "tokenizer", self._processor)
            self.steering.calibrate_or_load_vectors(self._model, tokenizer)
            self.steering.attach_to_model(self._model)
        except Exception as exc:
            logger.warning("Steering sui layer VL non agganciato (%s): continuo in modalità standard.", exc)
        # Carattere addestrato con `lora_trainer.py` (se c'è un adattatore attivo).
        self.active_lora = attach_active_lora(self._model, self.config.models_dir, self.config.model_id)

    async def see_and_analyze(
        self,
        question: str,
        image: Any,
        source: str = "webcam",
        max_new_tokens: int = 240,
    ) -> str:
        """Analizza un fotogramma (webcam o schermo) con i layer modulati dalla chimica."""
        if self._model is None or self._processor is None:
            raise RuntimeError("Chiama `load()` prima di usare `see_and_analyze()`.")

        import torch

        self.steering.refresh_weights_from_neurochemistry()
        self.neuro.apply_stimulus("novel_discovery", intensity=0.5)

        def _infer() -> str:
            sys_msg = (
                "Sei Kestra, l'orchestratrice autonoma di Jarvis-Cast. "
                "Parla al femminile in italiano, in modo diretto, preciso e conciso. "
                f"Stai guardando un'immagine reale catturata da: {source}."
            )
            messages = [
                {"role": "system", "content": [{"type": "text", "text": sys_msg}]},
                {
                    "role": "user",
                    "content": [
                        {"type": "image", "image": image},
                        {"type": "text", "text": question},
                    ],
                },
            ]
            text_prompt = self._processor.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=True
            )
            inputs = self._processor(
                text=[text_prompt],
                images=[image],
                padding=True,
                return_tensors="pt",
            ).to(self._model.device)

            with torch.no_grad():
                out_ids = self._model.generate(
                    **inputs,
                    max_new_tokens=max_new_tokens,
                    do_sample=True,
                    temperature=0.45,
                    top_p=0.9,
                )
            gen_ids = out_ids[0][inputs["input_ids"].shape[1] :]
            return str(self._processor.decode(gen_ids, skip_special_tokens=True)).strip()

        return await asyncio.to_thread(_infer)

    async def decide(
        self,
        user_input: str,
        state_context_block: str,
        sampling: SamplingConstraints,
        tool_schemas: Sequence[Dict[str, Any]],
        tool_history: Sequence[ToolExecutionResult],
    ) -> ReasoningDecision:
        """Implementa `ReasoningBackend` per il testo + Function Calling."""
        if self._model is None or self._processor is None:
            raise RuntimeError("Chiama `load()` prima di usare `LocalVisionSteeredLLM.decide()`.")

        import torch

        self.steering.refresh_weights_from_neurochemistry()
        prompt = LocalSteeredLLM._build_minimal_prompt(user_input, tool_schemas, tool_history)
        learned_block = ""
        if self._learned_rules_provider is not None:
            try:
                learned_block = str(self._learned_rules_provider(user_input) or "").strip()
            except Exception:
                learned_block = ""
        identity_block = ""
        if self._identity_provider is not None:
            try:
                identity_block = str(self._identity_provider() or "").strip()
            except Exception:
                identity_block = ""

        def _generate() -> str:
            if tool_history:
                sys_content = (
                    "Sei Kestra, l'orchestratrice autonoma di Jarvis-Cast. "
                    "Parla al femminile in italiano, in modo diretto, naturale e conciso.\n"
                    "L'azione operativa è GIA' stata eseguita: leggi 'Esiti tool già eseguiti' "
                    "e rispondi al Capo in italiano naturale riportando l'esito reale. NON scrivere JSON."
                )
            else:
                sys_content = (
                    "Sei Kestra, l'orchestratrice autonoma di Jarvis-Cast. "
                    "Parla al femminile in italiano, in modo vivo, diretto, personale e mai robotico. "
                    "Non ripetere frasi già dette nei turni precedenti e non usare formule generiche tipo 'Come posso aiutarti oggi?'.\n"
                    "REGOLE TOOL:\n"
                    "- Per saluti, chiacchiere, stati fisici/emotivi, opinioni o riflessioni, NON chiamare NESSUN tool: "
                    "rispondi subito in italiano naturale.\n"
                    "- Chiama un tool SOLO quando il Capo chiede esplicitamente un'azione operativa concreta "
                    "(aprire un'app, cercare su YouTube/web, guardare lo schermo/webcam, controllare un processo, "
                    "salvare o cercare esplicitamente nel grafo): in quel solo caso rispondi ESCLUSIVAMENTE con JSON:\n"
                    '{"tool_call": {"name": "<nome_tool>", "arguments": {...}}}'
                )
            if identity_block:
                sys_content += f"\n\n{identity_block}"
            if self._rolling_summary:
                summary_txt = "\n".join(self._rolling_summary[-8:])
                sys_content += f"\n\nRiassunto della parte precedente della sessione:\n{summary_txt}"
            if learned_block:
                sys_content += f"\n\nRegole permanenti insegnate dal Capo (da seguire SEMPRE):\n{learned_block}"

            messages: List[Dict[str, Any]] = [
                {"role": "system", "content": [{"type": "text", "text": sys_content}]}
            ]
            for h in self._chat_history[-(self._max_history_turns * 2) :]:
                messages.append({"role": h["role"], "content": [{"type": "text", "text": h["content"]}]})
            messages.append({"role": "user", "content": [{"type": "text", "text": prompt}]})

            formatted = self._processor.apply_chat_template(
                messages, tokenize=False, add_generation_prompt=True
            )
            inputs = self._processor(text=[formatted], padding=True, return_tensors="pt").to(self._model.device)
            with torch.no_grad():
                out_ids = self._model.generate(
                    **inputs,
                    max_new_tokens=sampling.max_output_tokens,
                    do_sample=True,
                    temperature=max(0.15, sampling.temperature),
                    top_p=sampling.top_p,
                    repetition_penalty=1.18,
                )
            gen_ids = out_ids[0][inputs["input_ids"].shape[1] :]
            return str(self._processor.decode(gen_ids, skip_special_tokens=True)).strip()

        text = await asyncio.to_thread(_generate)
        if tool_schemas and not tool_history:
            parsed_calls = LocalSteeredLLM._parse_tool_calls(text)
            if parsed_calls:
                return ReasoningDecision(tool_calls=parsed_calls)

        if tool_history and LocalSteeredLLM._parse_tool_calls(text):
            text = " ".join(r.output_summary or r.error or "operazione conclusa" for r in tool_history)

        self._chat_history.append({"role": "user", "content": user_input})
        self._chat_history.append({"role": "assistant", "content": text})
        while len(self._chat_history) > self._max_history_turns * 2:
            old_u = self._chat_history.pop(0)["content"][:90]
            old_a = self._chat_history.pop(0)["content"][:90]
            self._rolling_summary.append(f"- Capo: {old_u} -> Kestra: {old_a}")
            if len(self._rolling_summary) > 12:
                self._rolling_summary = self._rolling_summary[-12:]
        return ReasoningDecision(text_response=text)


class VisionInspectTool:
    """
    Tool operativo che permette a Kestra di guardare webcam o schermo su richiesta
    (es. 'mi vedi?', 'guarda lo schermo', 'la finestra è tagliata?').
    """

    def __init__(
        self,
        analyzer: Callable[[str, Any, str], Any],
        webcam_capture: Callable[[], Any] = capture_webcam_frame,
        screen_capture: Callable[[], Any] = capture_screen_frame,
    ) -> None:
        self.name = "see_camera_or_screen"
        self.description = (
            "Scatta un fotogramma dalla webcam (source='webcam') o dallo schermo del PC (source='screen') "
            "e lo descrive/analizza visivamente per rispondere al Capo."
        )
        self.irreversible = False
        self._analyzer = analyzer
        self._webcam_capture = webcam_capture
        self._screen_capture = screen_capture

    def schema(self) -> Dict[str, Any]:
        return {
            "type": "object",
            "properties": {
                "source": {"type": "string", "enum": ["webcam", "screen"]},
                "question": {"type": "string", "description": "Cosa osservare nell'immagine."},
            },
            "required": ["source"],
        }

    async def execute(self, arguments: Mapping[str, Any], call_id: str) -> ToolExecutionResult:
        source = str(arguments.get("source", "webcam")).strip().lower()
        question = str(arguments.get("question") or "Descrivi in modo conciso cosa vedi.").strip()
        try:
            capture_fn = self._screen_capture if source == "screen" else self._webcam_capture
            img = await asyncio.to_thread(capture_fn)
            res = self._analyzer(question, img, source)
            description = await res if asyncio.iscoroutine(res) else str(res)
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=True,
                silent=True,
                output_summary=description,
            )
        except Exception as exc:
            err_detail = str(exc).strip() or repr(exc)
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=False,
                silent=True,
                exit_code=1,
                error=f"Errore vista ({source}): {err_detail}",
            )
