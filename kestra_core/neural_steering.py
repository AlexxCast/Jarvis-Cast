"""
neural_steering.py — Modifica Diretta dei Layer e dei Pesi PyTorch (Activation Steering + Dynamic LoRA).

Architettura:
- Nessuna "recitazione" via aggettivi nel prompt: la chimica (`NeurochemicalEngine`)
  modifica fisicamente le attivazioni interne dei layer intermedi del Transformer
  e/o i pesi fusi Dynamic LoRA prima di ogni generazione.
- Protezione del disco C: imposta automaticamente `HF_HOME` e `TORCH_HOME` su
  `D:\\kestra_models` (configurabile via `KESTRA_MODELS_DIR`).
- Pensato per NVIDIA RTX 5070 (12 GB VRAM): supporta caricamento 4-bit NF4
  (es. Qwen/Qwen2.5-7B-Instruct o Qwen/Qwen2.5-14B-Instruct).
- Se PyTorch/Transformers non sono ancora installati (es. durante unit test CI),
  il modulo resta importabile senza errori e offre `MockLocalSteeredBackend`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import json
import logging
import os
from pathlib import Path
import re
import time
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

from .adaptive_memory import PendingLoRALesson
from .kestra_state import SamplingConstraints
from .neurochemistry import NeurochemicalEngine
from .orchestrator import ReasoningDecision, ToolCallRequest, ToolExecutionResult

logger = logging.getLogger("kestra.neural_steering")

DEFAULT_MODELS_DIR = Path(os.environ.get("KESTRA_MODELS_DIR", r"E:\kestra_models"))


def configure_model_cache_dir(models_dir: Path = DEFAULT_MODELS_DIR) -> Path:
    """
    Forza HuggingFace e PyTorch a salvare pesi e cache su D:\\kestra_models
    invece che su C:\\ (proteggendo il disco di sistema).
    """
    models_dir.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("HF_HOME", str(models_dir / "hf_cache"))
    os.environ.setdefault("HUGGINGFACE_HUB_CACHE", str(models_dir / "hf_cache" / "hub"))
    os.environ.setdefault("TORCH_HOME", str(models_dir / "torch_cache"))
    return models_dir


# Coppie contrastive neutre usate UNA SOLA VOLTA per estrarre i vettori direzionali
# reali dagli strati intermedi del modello (Representation Engineering / Difference-in-Means).
DEFAULT_CONTRASTIVE_PAIRS: Dict[str, Tuple[List[str], List[str]]] = {
    "exploratory_drive": (
        [
            "Analizza ipotesi alternative e approfondisci cause meno ovvie del problema.",
            "Esplora nuove strategie operative e connessioni tra moduli diversi.",
        ],
        [
            "Attieniti esclusivamente al primo passo noto senza esplorare alternative.",
            "Chiudi subito la risposta senza indagare oltre.",
        ],
    ),
    "cautious_verification": (
        [
            "Verifica ogni prerequisito, controlla i log di errore ed evita azioni rischiose.",
            "Prima di modificare lo stato del sistema, controlla la sicurezza e la reversibilità.",
        ],
        [
            "Agisci immediatamente senza controllare i prerequisiti né gli errori precedenti.",
            "Ignora le verifiche di sicurezza e procedi a intuito.",
        ],
    ),
    "relational_attunement": (
        [
            "Collabora in modo diretto, leale e costruttivo tenendo conto delle preferenze del Capo.",
            "Comunica in modo chiaro, complice e rispettoso, orientato ad aiutare davvero.",
        ],
        [
            "Rispondi in modo freddo, distaccato e puramente burocratico.",
            "Ignora il contesto personale e limita il messaggio a codice di errore.",
        ],
    ),
    "urgent_focus": (
        [
            "Concentra tutta l'attenzione sul guasto critico in corso e intervieni con la massima priorità.",
            "Diagnostica immediatamente il blocco del processo e prepara il piano di ripristino.",
        ],
        [
            "Rimanda l'analisi a un momento successivo con calma senza fretta.",
            "Lascia scorrere l'evento in background senza intervenire subito.",
        ],
    ),
    "calm_stability": (
        [
            "Mantieni lucidità, ordine strutturato e sintesi equilibrata nella decisione.",
            "Valuta i fatti con sangue freddo e coerenza lungo tutto il ragionamento.",
        ],
        [
            "Reagisci in modo impulsivo e disorganizzato cambiando direzione continuamente.",
            "Amplifica l'allarme in modo eccessivo rispetto ai dati osservati.",
        ],
    ),
}


@dataclass(frozen=True)
class SteeringConfig:
    """Configurazione dello steering neurale sui layer intermedi del Transformer."""

    model_id: str = "Qwen/Qwen2.5-7B-Instruct"
    models_dir: Path = DEFAULT_MODELS_DIR
    load_in_4bit: bool = True
    # Layer centrali dove i Transformer codificano tono, cautela e pianificazione
    target_layers: Tuple[int, ...] = (12, 15, 18, 21)
    # Scala globale di iniezione sui neuroni (da calibrare empiricamente tra 0.3 e 1.8)
    steering_strength: float = 0.85
    vectors_filename: str = "steering_vectors.pt"
    lora_dir_name: str = "lora_adapters"


class ActivationSteeringEngine:
    """
    Aggancia veri PyTorch forward hook ai layer del modello locale e somma in tempo reale:
        h'_l = h_l + strength * sum_k( alpha_k(chimica, emozioni, mood) * v_{l,k} )
    """

    def __init__(self, neuro: NeurochemicalEngine, config: SteeringConfig) -> None:
        self.neuro = neuro
        self.config = config
        self.strength: float = config.steering_strength
        self._vectors: Dict[int, Dict[str, Any]] = {}  # layer_idx -> axis_name -> torch.Tensor
        self._handles: List[Any] = []
        self._active_weights: Dict[str, float] = {}

    @property
    def vectors_path(self) -> Path:
        return self.config.models_dir / self.config.vectors_filename

    def refresh_weights_from_neurochemistry(self) -> Dict[str, float]:
        """Aggiorna i coefficienti alpha_k dal motore neurochimico prima di ogni forward."""
        self._active_weights = self.neuro.steering_weights()
        return dict(self._active_weights)

    def attach_to_model(self, model: Any) -> int:
        """Registra i forward hook PyTorch sui layer target del Transformer."""
        self.detach()
        layers = self._locate_transformer_layers(model)
        if layers is None:
            raise RuntimeError("Impossibile individuare `model.layers` nell'architettura caricata.")

        attached = 0
        for layer_idx in self.config.target_layers:
            if 0 <= layer_idx < len(layers):
                handle = layers[layer_idx].register_forward_hook(self._make_hook(layer_idx))
                self._handles.append(handle)
                attached += 1
        logger.info("ActivationSteeringEngine agganciato a %d layer.", attached)
        return attached

    def detach(self) -> None:
        for h in self._handles:
            try:
                h.remove()
            except Exception:
                pass
        self._handles.clear()

    def calibrate_or_load_vectors(self, model: Any, tokenizer: Any) -> Path:
        """
        Carica da disco i vettori direzionali già estratti oppure li calcola
        (Difference-in-Means sulle coppie contrastive) e li salva su D:\\kestra_models.
        """
        import torch  # import locale per mantenere il modulo importabile senza GPU

        if self.vectors_path.exists():
            self._vectors = torch.load(str(self.vectors_path), map_location="cpu", weights_only=True)
            logger.info("Vettori di steering caricati da %s", self.vectors_path)
            return self.vectors_path

        layers = self._locate_transformer_layers(model)
        if layers is None:
            raise RuntimeError("Impossibile calibrare i vettori: layer del Transformer non trovati.")

        self._vectors = {idx: {} for idx in self.config.target_layers if 0 <= idx < len(layers)}
        model.eval()

        with torch.no_grad():
            for axis_name, (pos_prompts, neg_prompts) in DEFAULT_CONTRASTIVE_PAIRS.items():
                pos_acts = self._collect_mean_activations(model, tokenizer, pos_prompts)
                neg_acts = self._collect_mean_activations(model, tokenizer, neg_prompts)
                for layer_idx in self._vectors:
                    diff = pos_acts[layer_idx] - neg_acts[layer_idx]
                    norm = diff.norm(p=2).clamp(min=1e-6)
                    self._vectors[layer_idx][axis_name] = (diff / norm).to(dtype=torch.float16).cpu()

        self.vectors_path.parent.mkdir(parents=True, exist_ok=True)
        torch.save(self._vectors, str(self.vectors_path))
        logger.info("Vettori di steering calibrati e salvati in %s", self.vectors_path)
        return self.vectors_path

    def _collect_mean_activations(
        self,
        model: Any,
        tokenizer: Any,
        prompts: Sequence[str],
    ) -> Dict[int, Any]:
        import torch

        accum: Dict[int, List[Any]] = {idx: [] for idx in self.config.target_layers}
        device = next(model.parameters()).device

        for text in prompts:
            encoded = tokenizer(text, return_tensors="pt").to(device)
            outputs = model(**encoded, output_hidden_states=True, use_cache=False)
            hidden_states = outputs.hidden_states  # tuple: embeddings + layer_0 .. layer_N
            for layer_idx in self.config.target_layers:
                if layer_idx + 1 < len(hidden_states):
                    # Media sui token del prompt
                    vec = hidden_states[layer_idx + 1][0].mean(dim=0).detach().float().cpu()
                    accum[layer_idx].append(vec)

        return {idx: torch.stack(vecs, dim=0).mean(dim=0) for idx, vecs in accum.items() if vecs}

    def _make_hook(self, layer_idx: int) -> Any:
        def _hook(_module: Any, _inputs: Any, output: Any) -> Any:
            layer_vecs = self._vectors.get(layer_idx)
            if not layer_vecs or not self._active_weights:
                return output

            hidden = output[0] if isinstance(output, tuple) else output
            delta = None
            for axis_name, vec_cpu in layer_vecs.items():
                alpha = self._active_weights.get(axis_name, 0.0)
                if abs(alpha) < 1e-4:
                    continue
                term = vec_cpu.to(device=hidden.device, dtype=hidden.dtype) * (
                    alpha * self.strength
                )
                delta = term if delta is None else (delta + term)

            if delta is None:
                return output

            steered = hidden + delta.view(1, 1, -1)
            if isinstance(output, tuple):
                return (steered,) + output[1:]
            return steered

        return _hook

    @staticmethod
    def _locate_transformer_layers(model: Any) -> Optional[Sequence[Any]]:
        # Supporta modelli base (Qwen2/Llama), multimodali (Qwen2.5-VL) e modelli wrappati da PEFT
        candidates = [
            getattr(getattr(getattr(model, "model", None), "language_model", None), "layers", None),
            getattr(getattr(model, "model", None), "layers", None),
            getattr(getattr(getattr(model, "base_model", None), "model", None), "model", None),
        ]
        for cand in candidates:
            if cand is None:
                continue
            if hasattr(cand, "layers"):
                return cand.layers
            if isinstance(cand, Sequence) or hasattr(cand, "__len__"):
                return cand
        return None


class DynamicLoRABlender:
    """
    Gestore Dynamic LoRA Blending (PEFT):
        W_attivo = W_base + sum_k w_k(chimica) * Delta_W_k
    Permette di combinare in tempo reale più adattatori LoRA addestrati sui diversi
    assi neurochimici o sulle lezioni apprese dal Capo.
    """

    def __init__(self, neuro: NeurochemicalEngine, lora_root: Path) -> None:
        self.neuro = neuro
        self.lora_root = lora_root
        self.loaded_adapters: List[str] = []

    def compute_adapter_weights(self) -> Dict[str, float]:
        """Calcola i pesi positivi degli adattatori LoRA attivi dalla chimica."""
        w = self.neuro.steering_weights()
        return {
            "exploratory": max(0.0, 0.5 + 0.5 * w["exploratory_drive"]),
            "cautious": max(0.0, 0.3 + 0.7 * w["cautious_verification"]),
            "relational": max(0.0, 0.4 + 0.6 * w["relational_attunement"]),
            "user_lessons": 1.0,  # le lezioni insegnate dal Capo restano sempre attive al 100%
        }

    def apply_blend_if_available(self, peft_model: Any) -> Optional[Dict[str, float]]:
        """Applica il blending reale se il modello è un PeftModel con più adattatori."""
        if not self.loaded_adapters or not hasattr(peft_model, "add_weighted_adapter"):
            return None
        all_weights = self.compute_adapter_weights()
        active_names = [name for name in self.loaded_adapters if name in all_weights]
        if not active_names:
            return None
        weights = [all_weights[name] for name in active_names]
        peft_model.add_weighted_adapter(
            adapters=active_names,
            weights=weights,
            adapter_name="kestra_live_blend",
            combination_type="linear",
        )
        peft_model.set_adapter("kestra_live_blend")
        return dict(zip(active_names, weights))


ACTIVE_LORA_FILE = "attivo.json"


def active_lora_path(models_dir: Path = DEFAULT_MODELS_DIR) -> Optional[Path]:
    """Cartella dell'adattatore LoRA del carattere attivo (scritta da `lora_trainer.py`), se esiste.

    `KESTRA_NO_LORA=1` lo spegne senza cancellare niente (per tornare al modello base).
    """
    import json

    if os.environ.get("KESTRA_NO_LORA", "").strip().lower() in ("1", "true", "si", "yes"):
        return None
    pointer = models_dir / "lora_adapters" / ACTIVE_LORA_FILE
    if not pointer.exists():
        return None
    try:
        data = json.loads(pointer.read_text(encoding="utf-8"))
    except Exception:
        return None
    path = Path(str(data.get("path") or ""))
    if not path.is_absolute():
        path = models_dir / "lora_adapters" / path
    return path if (path / "adapter_config.json").exists() else None


def attach_active_lora(model: Any, models_dir: Path = DEFAULT_MODELS_DIR, base_model_id: str = "") -> Optional[str]:
    """Inietta nel modello base l'adattatore del carattere di Kestra, se ce n'è uno attivo.

    PEFT sostituisce i layer di attenzione *dentro* lo stesso oggetto `model`, quindi
    `model.generate`, il processor VL e gli hook di steering continuano a funzionare uguali.
    Se qualcosa va storto il modello base resta com'è: Kestra risponde comunque.
    """
    import json

    path = active_lora_path(models_dir)
    if path is None:
        return None
    try:
        trained_on = str(json.loads((path / "adapter_config.json").read_text(encoding="utf-8")).get("base_model_name_or_path") or "")
    except Exception:
        trained_on = ""
    if base_model_id and trained_on and trained_on != base_model_id:
        logger.warning("LoRA %s addestrata su %s, ma è caricato %s: la salto.", path.name, trained_on, base_model_id)
        return None
    try:
        from peft import PeftModel

        wrapper = PeftModel.from_pretrained(model, str(path), is_trainable=False)
        wrapper.eval()
        # Teniamo un riferimento al wrapper per non perdere la configurazione dell'adattatore.
        setattr(model, "_kestra_lora_wrapper", wrapper)
        logger.info("Adattatore LoRA del carattere caricato: %s", path)
        return path.name
    except Exception as exc:  # pragma: no cover - dipende da GPU/peft
        logger.warning("LoRA del carattere non caricata (%s): uso il modello base.", exc)
        return None


class SleepLoRAConsolidator:
    """
    Consolidamento notturno / in DEEP_SLEEP:
    trasforma le lezioni spiegate dal Capo (`AdaptiveMemory.get_unconsolidated_lessons`)
    in un dataset JSONL pronto per un mini fine-tuning LoRA sulla RTX 5070, così
    ciò che insegni entra fisicamente nei pesi della rete.
    """

    def __init__(self, models_dir: Path = DEFAULT_MODELS_DIR) -> None:
        self.models_dir = models_dir
        self.dataset_dir = models_dir / "sleep_consolidation"
        self.dataset_dir.mkdir(parents=True, exist_ok=True)

    def export_training_dataset(self, lessons: Sequence[PendingLoRALesson]) -> Optional[Path]:
        """Esporta le lezioni pendenti in formato istruzione-risposta JSONL."""
        if not lessons:
            return None
        import json
        import time

        # Un solo file sempre aggiornato: le lezioni restano pendenti finché `lora_trainer.py` non le addestra.
        out_path = self.dataset_dir / "lezioni_da_addestrare.jsonl"
        with out_path.open("w", encoding="utf-8") as fh:
            for lesson in lessons:
                sample = {
                    "instruction": f"Situazione operativa: {lesson.situation_key}. Evita '{lesson.wrong_method}'.",
                    "input": lesson.user_explanation,
                    "output": (
                        f"Usa direttamente il metodo verificato '{lesson.correct_method}' "
                        f"con parametri {json.dumps(lesson.correct_parameters, ensure_ascii=False)}."
                    ),
                }
                fh.write(json.dumps(sample, ensure_ascii=False) + "\n")
        return out_path


class LocalSteeredLLM:
    """
    Backend locale su GPU (RTX 5070) con Activation Steering sui layer PyTorch.
    Implementa il protocollo `ReasoningBackend` di `KestraOrchestrator`.
    """

    def __init__(self, neuro: NeurochemicalEngine, config: Optional[SteeringConfig] = None) -> None:
        self.neuro = neuro
        self.config = config or SteeringConfig()
        configure_model_cache_dir(self.config.models_dir)
        self.steering = ActivationSteeringEngine(neuro=self.neuro, config=self.config)
        self.lora_blender = DynamicLoRABlender(
            neuro=self.neuro,
            lora_root=self.config.models_dir / self.config.lora_dir_name,
        )
        self._model: Any = None
        self.active_lora: Optional[str] = None
        self._tokenizer: Any = None
        self._chat_history: List[Dict[str, str]] = []
        self._max_history_turns: int = 6
        self._learned_rules_provider: Optional[Any] = None
        self._identity_provider: Optional[Any] = None

    def set_learned_rules_provider(self, provider: Any) -> None:
        """Collega `AdaptiveMemory` per applicare subito le regole insegnate dal Capo."""
        self._learned_rules_provider = provider

    def set_identity_provider(self, provider: Any) -> None:
        """Collega `KnowledgeGraphStore` così Kestra ha sempre in mente chi è il Capo."""
        self._identity_provider = provider

    def load(self) -> None:
        """Carica modello 4-bit su CUDA, calibra/carica i vettori e aggancia gli hook."""
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

        quant_cfg = (
            BitsAndBytesConfig(
                load_in_4bit=True,
                bnb_4bit_quant_type="nf4",
                bnb_4bit_compute_dtype=torch.bfloat16,
                bnb_4bit_use_double_quant=True,
            )
            if self.config.load_in_4bit
            else None
        )
        self._tokenizer = AutoTokenizer.from_pretrained(self.config.model_id)
        try:  # attenzione memory-efficient: prompt lunghi senza out of memory (diagnosi 27/11)
            self._model = AutoModelForCausalLM.from_pretrained(
                self.config.model_id, quantization_config=quant_cfg, device_map="auto", attn_implementation="sdpa",
            )
        except (TypeError, ValueError, ImportError):
            self._model = AutoModelForCausalLM.from_pretrained(
                self.config.model_id,
                quantization_config=quant_cfg,
                device_map="auto",
            )
        # I vettori si calibrano sul modello base, poi si inietta il carattere addestrato (LoRA).
        self.steering.calibrate_or_load_vectors(self._model, self._tokenizer)
        self.active_lora = attach_active_lora(self._model, self.config.models_dir, self.config.model_id)
        self.steering.attach_to_model(self._model)

    async def decide(
        self,
        user_input: str,
        state_context_block: str,
        sampling: SamplingConstraints,
        tool_schemas: Sequence[Dict[str, Any]],
        tool_history: Sequence[ToolExecutionResult],
    ) -> ReasoningDecision:
        """Genera la decisione con i layer modificati dalla chimica corrente."""
        if self._model is None or self._tokenizer is None:
            raise RuntimeError("Chiama `load()` prima di usare `LocalSteeredLLM.decide()`.")

        import asyncio
        import torch

        # Aggiorna i pesi degli hook PyTorch prima del forward pass
        self.steering.refresh_weights_from_neurochemistry()
        self.lora_blender.apply_blend_if_available(self._model)

        prompt = self._build_minimal_prompt(user_input, tool_schemas, tool_history)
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
            if hasattr(self._tokenizer, "apply_chat_template"):
                if tool_history:
                    sys_content = (
                        "Sei Kestra, l'orchestratrice autonoma di Jarvis-Cast. "
                        "Parla al femminile in italiano, in modo diretto, naturale e conciso.\n"
                        "L'azione operativa è GIA' stata eseguita: leggi 'Esiti tool già eseguiti' qui sotto "
                        "e rispondi al Capo in italiano naturale riportando l'esito reale. "
                        "NON scrivere mai JSON né tool_call nella risposta."
                    )
                else:
                    sys_content = (
                        "Sei Kestra, l'orchestratrice autonoma di Jarvis-Cast. "
                        "Parla al femminile in italiano, in modo diretto, naturale e conciso.\n"
                        "Se la richiesta richiede un'azione operativa (aprire app, cercare su YouTube/web, "
                        "controllare processi, leggere/salvare nel grafo), rispondi ESCLUSIVAMENTE con un JSON valido:\n"
                        '{"tool_call": {"name": "<nome_tool>", "arguments": {...}}}'
                    )
                if identity_block:
                    sys_content += f"\n\n{identity_block}"
                if learned_block:
                    sys_content += f"\n\nRegole permanenti insegnate dal Capo (da seguire SEMPRE):\n{learned_block}"
                messages: List[Dict[str, str]] = [
                    {"role": "system", "content": sys_content}
                ]
                messages.extend(self._chat_history[-(self._max_history_turns * 2) :])
                messages.append({"role": "user", "content": prompt})
                formatted = self._tokenizer.apply_chat_template(
                    messages,
                    tokenize=False,
                    add_generation_prompt=True,
                )
            else:
                formatted = prompt

            inputs = self._tokenizer(formatted, return_tensors="pt").to(self._model.device)
            eos_ids = [self._tokenizer.eos_token_id]
            im_end_id = self._tokenizer.convert_tokens_to_ids("<|im_end|>")
            if isinstance(im_end_id, int) and im_end_id not in eos_ids and im_end_id >= 0:
                eos_ids.append(im_end_id)

            with torch.no_grad():
                out_ids = self._model.generate(
                    **inputs,
                    max_new_tokens=sampling.max_output_tokens,
                    do_sample=True,
                    temperature=max(0.05, sampling.temperature),
                    top_p=sampling.top_p,
                    eos_token_id=eos_ids,
                    pad_token_id=self._tokenizer.eos_token_id,
                )
            gen_ids = out_ids[0][inputs["input_ids"].shape[1] :]
            return str(self._tokenizer.decode(gen_ids, skip_special_tokens=True)).strip()

        text = await asyncio.to_thread(_generate)

        # Se il modello ha emesso una chiamata tool al primo giro, parsala ed eseguila
        if tool_schemas and not tool_history:
            parsed_calls = self._parse_tool_calls(text)
            if parsed_calls:
                return ReasoningDecision(tool_calls=parsed_calls)

        # Rete di sicurezza: al secondo giro non mostrare mai JSON grezzo al Capo
        if tool_history and self._parse_tool_calls(text):
            summaries = [r.output_summary or r.error or "operazione conclusa" for r in tool_history]
            text = " ".join(summaries)

        self._chat_history.append({"role": "user", "content": user_input})
        self._chat_history.append({"role": "assistant", "content": text})
        if len(self._chat_history) > self._max_history_turns * 2:
            self._chat_history = self._chat_history[-(self._max_history_turns * 2) :]
        return ReasoningDecision(text_response=text)

    @staticmethod
    def _parse_tool_calls(raw_text: str) -> Tuple[ToolCallRequest, ...]:
        """Estrae eventuali chiamate tool JSON `{"tool_call": {"name": ..., "arguments": {...}}}`."""
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text.strip(), flags=re.IGNORECASE)
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start == -1 or end == -1 or end <= start:
            return ()
        try:
            data = json.loads(cleaned[start : end + 1])
        except Exception:
            return ()
        if not isinstance(data, dict):
            return ()

        tc = data.get("tool_call")
        if isinstance(tc, dict) and tc.get("name"):
            return (
                ToolCallRequest(
                    call_id=f"tc-{int(time.time() * 1000)}",
                    tool_name=str(tc["name"]).strip(),
                    arguments=dict(tc.get("arguments") or {}),
                ),
            )
        return ()

    @staticmethod
    def _build_minimal_prompt(
        user_input: str,
        tool_schemas: Sequence[Dict[str, Any]],
        tool_history: Sequence[ToolExecutionResult],
    ) -> str:
        """Nota: nessuno stile emotivo nel prompt — la modulazione è nei layer PyTorch."""
        tools_json = (
            json.dumps(
                [
                    {
                        "name": t["name"],
                        "description": t["description"],
                        "parameters": t["parameters"],
                    }
                    for t in tool_schemas
                ],
                ensure_ascii=False,
            )
            if tool_schemas
            else "[]"
        )
        hist_txt = (
            "\n".join(
                f"- {r.tool_name}: executed={r.executed} | {r.output_summary or r.error}"
                for r in tool_history
            )
            if tool_history
            else "nessuno"
        )
        return (
            f"Strumenti disponibili (JSON): {tools_json}\n"
            f"Esiti tool già eseguiti in questo turno:\n{hist_txt}\n"
            f"Richiesta del Capo: {user_input}"
        )


class MockLocalSteeredBackend:
    """
    Backend locale leggero per testare l'intera architettura senza caricare
    un modello da 5 GB in VRAM (verifica comunque il calcolo reale dei pesi di steering).
    """

    def __init__(self, neuro: NeurochemicalEngine) -> None:
        self.neuro = neuro
        self.last_steering_weights: Dict[str, float] = {}

    async def decide(
        self,
        user_input: str,
        state_context_block: str,
        sampling: SamplingConstraints,
        tool_schemas: Sequence[Dict[str, Any]],
        tool_history: Sequence[ToolExecutionResult],
    ) -> ReasoningDecision:
        self.last_steering_weights = self.neuro.steering_weights()
        return ReasoningDecision(
            text_response=(
                f"[MOCK-STEERED] Input ricevuto: '{user_input}' | "
                f"valence={self.last_steering_weights['valence_axis']:+.2f}, "
                f"arousal={self.last_steering_weights['arousal_axis']:.2f}"
            )
        )
