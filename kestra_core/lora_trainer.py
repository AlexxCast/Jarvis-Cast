"""
lora_trainer.py — Addestra il carattere e i ricordi di Kestra DENTRO il modello locale (LoRA).

Cosa fa:
1. Raccoglie gli esempi da cui imparare:
   - `carattere_kestra.jsonl`: come parla e chi è Kestra (scritti a mano, niente fatti inventati sul Capo);
   - le chat vere salvate in `E:\\kestra_data\\conversations.db` (anche quelle arrivate dal cloud);
   - le ultime chat e i ricordi del server Cloudflare (`/api/history`, `/api/memory`), se c'è il token;
   - i nodi del grafo locale e le lezioni insegnate dal Capo (`adaptive_memory.db`).
2. Addestra un adattatore LoRA (QLoRA 4-bit) sui layer di attenzione del modello di testo,
   con la perdita calcolata SOLO sulle risposte di Kestra.
3. Salva l'adattatore in `E:\\kestra_models\\lora_adapters\\carattere_<data>` e lo rende attivo
   scrivendo `attivo.json`. Al prossimo avvio il Cervello Unico lo carica da solo.

Gli adattatori vecchi non vengono mai cancellati: per tornare indietro basta cambiare `attivo.json`
oppure avviare il server con `KESTRA_NO_LORA=1`.

Uso (con il Cervello Unico SPENTO, perché la scheda video ha 12 GB):
    python -m kestra_core.lora_trainer --solo-dataset      # prepara e conta gli esempi, niente GPU
    python -m kestra_core.lora_trainer                     # addestra e attiva
oppure doppio clic su `kestra_core\\Addestra_Carattere_Kestra.bat`, che spegne e riaccende il server.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import random
import re
import sys
import time
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple
import urllib.request

from .neural_steering import ACTIVE_LORA_FILE, DEFAULT_MODELS_DIR, configure_model_cache_dir

# SUBITO, prima che qualunque import carichi transformers/huggingface_hub: la cache dei modelli sta su E:.
# (Il 26/11 era impostata dopo l'import di peft: il modello è stato riscaricato su C: e il disco si è riempito.)
configure_model_cache_dir(DEFAULT_MODELS_DIR)
HF_HUB_CACHE = DEFAULT_MODELS_DIR / "hf_cache" / "hub"

KESTRA_SYSTEM = (
    "Sei Kestra, l'assistente personale di Alessio, che chiami sempre \"Capo\". "
    "Parli al femminile, in italiano naturale e breve (1-4 frasi), calda, sveglia, sincera e un po' ironica. "
    "Ricordi quello che avete vissuto insieme e non inventi mai dati o azioni che non hai fatto."
)

SEED_PATH = Path(__file__).resolve().parent / "carattere_kestra.jsonl"
DEFAULT_DATA_DIR = Path(r"E:\kestra_data")

# Risposte che non insegnano niente (placeholder, errori, JSON grezzo).
_SKIP_REPLY = re.compile(r"^\s*(\[|\{)|DEEP_SLEEP|letargo \(0 LLM\)|errore del modello|nessuna risposta", re.IGNORECASE)


# --------------------------------------------------------------------------- raccolta esempi
# Nelle chat del cloud "ho registrato il pranzo" era vero perché c'era l'azione nel JSON; nell'esempio di
# addestramento l'azione non c'è, quindi il modello imparerebbe a dire di aver fatto cose senza farle.
# Prova del 26/11: alla domanda "Hai salvato il pranzo?" la prima LoRA si è inventata riso e salsa di soia.
_ACTION_CLAIM = re.compile(
    r"\b(ho|l'ho|li ho|le ho|l’ho)\s+(già\s+)?(registrat|salvat|aggiunt|segnat|impostat|creat|cancellat|tolt|"
    r"mess|spostat|inviat|mandat|aperto|avviat|programmat|aggiornat|annotat|memorizzat|calcolat)\w*"
    r"|\b(fatto|registrato|salvato|aggiunto|segnato)[!.,]",
    re.IGNORECASE,
)
# Kestra parla al femminile: le risposte vecchie al maschile ("sono stanco") non si usano.
_MASCULINE_SELF = re.compile(
    r"\bsono\s+(un po'?\s+|un po’\s+|molto\s+|davvero\s+)?(stanco|pronto|contento|sicuro|rilassato|occupato|"
    r"carico|tranquillo|felice di essere stato|curioso|preoccupato|stato)\b",
    re.IGNORECASE,
)


def usable_for_training(reply: str) -> bool:
    """Risposta adatta a insegnare il carattere: niente azioni dichiarate senza prova, niente maschile."""
    return bool(reply) and not _ACTION_CLAIM.search(reply) and not _MASCULINE_SELF.search(reply)


def clean_reply(text: str) -> str:
    """Testo pulito della risposta di Kestra, oppure stringa vuota se non è adatto all'addestramento."""
    t = str(text or "").strip()
    if t.startswith("{"):
        try:
            t = str(json.loads(t).get("reply") or "").strip()
        except Exception:
            return ""
    if not t or _SKIP_REPLY.search(t) or len(t) < 2:
        return ""
    return t[:1500]


def clean_user(text: str) -> str:
    t = " ".join(str(text or "").split())
    # Il cloud mette blocchi di contesto prima della domanda vera: teniamo solo la coda.
    return t[-800:] if len(t) > 800 else t


def load_seed(path: Path = SEED_PATH) -> List[Tuple[str, str]]:
    out: List[Tuple[str, str]] = []
    if not path.exists():
        return out
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            d = json.loads(line)
        except Exception:
            continue
        u, a = str(d.get("user") or "").strip(), str(d.get("assistant") or "").strip()
        if u and a:
            out.append((u, a))
    return out


def pairs_from_history(messages: Sequence[Dict[str, Any]]) -> List[Tuple[str, str]]:
    """Coppie (Capo, Kestra) consecutive da una lista di messaggi `role`/`text`."""
    out: List[Tuple[str, str]] = []
    last_user = ""
    for m in messages:
        role = str(m.get("role") or "")
        text = str(m.get("text") if m.get("text") is not None else m.get("content") or "")
        if role == "user":
            last_user = clean_user(text)
        elif role == "assistant" and last_user:
            reply = clean_reply(text)
            if reply:
                out.append((last_user, reply))
            last_user = ""
    return out


def pairs_from_export(export: Dict[str, Any], max_pairs: int = 1200) -> List[Tuple[str, str]]:
    """Coppie (Capo, Kestra) da tutta la cronologia dell'export, conversazione per conversazione."""
    by_session: Dict[str, List[Dict[str, Any]]] = {}
    for m in export.get("messages") or []:
        if isinstance(m, dict):
            by_session.setdefault(str(m.get("session") or "main"), []).append(m)
    out: List[Tuple[str, str]] = []
    for msgs in by_session.values():
        out.extend(pairs_from_history(msgs))
    return out[-max_pairs:]  # le più recenti, se sono troppe


def monologue_samples(records: Iterable[Any]) -> List[Tuple[str, str]]:
    """Giri del ragionamento interno → esempi: dato ciò che vede, come pensa Kestra (al femminile, senza azioni)."""
    out: List[Tuple[str, str]] = []
    for r in records:
        # Se il cervello di supporto ha aiutato, Kestra impara la sua versione rielaborata (migliore).
        thought = " ".join(str(getattr(r, "pensiero_migliore", "") or getattr(r, "pensiero", "") or "").split())
        seen = " ".join(str(getattr(r, "osservazione", "") or "").split())[:500]
        # Solo i giri ben fatti (con la previsione): quelli confusi non devono diventare esempi.
        if thought and seen and getattr(r, "previsione", "") and usable_for_training(thought):
            out.append((f"Momento di riflessione, nessuno ti parla. Cosa noti: {seen}", thought))
    return out


def memory_samples(memories: Sequence[Tuple[str, str]], per_sample: int = 4) -> List[Tuple[str, str]]:
    """Trasforma i ricordi (modulo, testo) in domande/risposte, così finiscono nei pesi."""
    by_module: Dict[str, List[str]] = {}
    for module, text in memories:
        t = " ".join(str(text or "").split()).strip()
        if t:
            by_module.setdefault(str(module or "generale").strip() or "generale", []).append(t)
    out: List[Tuple[str, str]] = []
    for module, texts in sorted(by_module.items()):
        for i in range(0, len(texts), per_sample):
            chunk = texts[i : i + per_sample]
            # I ricordi sono scritti in persone diverse ("ieri ho parlato..."): li citiamo come appunti,
            # così Kestra non si attribuisce cose dette dal Capo.
            notes = " · ".join(c.rstrip(".") for c in chunk)
            answer = f"Sì, Capo. Nei miei appunti su {module} ho: {notes}."
            out.append((f"Cosa ricordi su {module}?", answer))
    return out


def lesson_samples(lessons: Iterable[Any]) -> List[Tuple[str, str]]:
    out: List[Tuple[str, str]] = []
    for l in lessons:
        expl = str(getattr(l, "user_explanation", "") or "").strip()
        if expl:
            out.append((expl, f"Ricevuto, Capo. D'ora in poi lo faccio così: {expl}"))
    return out


def build_samples(
    seed: Sequence[Tuple[str, str]],
    exchanges: Sequence[Tuple[str, str]],
    memories: Sequence[Tuple[str, str]],
    lessons: Iterable[Any] = (),
    seed_repeat: int = 4,
    shuffle_seed: int = 7,
) -> List[Dict[str, Any]]:
    """Esempi in formato chat (`messages`), senza doppioni, mescolati in modo riproducibile."""
    pairs: List[Tuple[str, str]] = []
    pairs.extend(list(seed) * max(1, seed_repeat))  # il carattere pesa di più finché le chat vere sono poche
    pairs.extend(exchanges)
    pairs.extend(memory_samples(memories))
    pairs.extend(lesson_samples(lessons))

    seen: Dict[Tuple[str, str], int] = {}
    samples: List[Dict[str, Any]] = []
    for u, a in pairs:
        key = (u.strip().lower(), a.strip().lower())
        seen[key] = seen.get(key, 0) + 1
        # i doppioni veri (stessa chat salvata due volte) contano una volta; il seed può ripetersi
        if seen[key] > max(1, seed_repeat):
            continue
        samples.append(
            {
                "messages": [
                    {"role": "system", "content": KESTRA_SYSTEM},
                    {"role": "user", "content": u},
                    {"role": "assistant", "content": a},
                ]
            }
        )
    random.Random(shuffle_seed).shuffle(samples)
    return samples


def _http_json(url: str, token: str, timeout_s: float = 10.0) -> Optional[Dict[str, Any]]:
    # User-Agent obbligatorio: Cloudflare blocca con 403 quello predefinito di Python-urllib.
    req = urllib.request.Request(
        url, headers={"Authorization": f"Bearer {token}", "Accept": "application/json", "User-Agent": "KestraCore/1.0"}
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data if isinstance(data, dict) else None
    except Exception:
        return None


def fetch_cloud(base_url: str, token: str) -> Tuple[List[Tuple[str, str]], List[Tuple[str, str]]]:
    """(chat recenti, ricordi) dal server Cloudflare. Liste vuote se non raggiungibile."""
    if not base_url or not token:
        return [], []
    base = base_url.rstrip("/")
    hist = _http_json(f"{base}/api/history", token) or {}
    mem = _http_json(f"{base}/api/memory", token) or {}
    exchanges = pairs_from_history(hist.get("messages") or [])
    memories = [(str(e.get("module") or ""), str(e.get("text") or "")) for e in (mem.get("entries") or [])]
    return exchanges, memories


def collect_dataset(data_dir: Path = DEFAULT_DATA_DIR, use_cloud: bool = True) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    from .adaptive_memory import AdaptiveMemory
    from .conversation_store import ConversationStore
    from .knowledge_graph import KnowledgeGraphStore
    from .system_tools import load_cloud_sync_credentials

    store = ConversationStore(data_dir / "conversations.db")
    local_ex = [(clean_user(e.user_text), clean_reply(e.assistant_text)) for e in store.all_exchanges()]
    local_ex = [(u, a) for u, a in local_ex if u and a]
    # I momenti più importanti del ragionamento interno (salienza α alta, ultimi 7 giorni).
    inner = monologue_samples(store.salient_monologue(min_alpha=0.55, since=time.time() - 7 * 86400, limit=60))
    store.close()

    graph = KnowledgeGraphStore(db_path=data_dir / "knowledge_graph.db")
    # Solo ricordi veri e riassunti: gli argomenti della mappa (`topic:`) sono parole chiave senza frase
    # e insegnavano risposte senza senso ("assistenza online · 2023-07-25").
    graph_mem = [
        (n.area, f"{n.label}: {n.content}" if n.content else n.label)
        for n in graph.search_nodes("", limit=1000)
        if not n.node_id.startswith(("topic:", "mem:"))  # i mem: arrivano già dall'export del cloud
    ]
    graph.close()

    memory = AdaptiveMemory(db_path=data_dir / "adaptive_memory.db")
    lessons = memory.get_unconsolidated_lessons(limit=500)
    memory.close()

    cloud_ex: List[Tuple[str, str]] = []
    cloud_mem: List[Tuple[str, str]] = []
    from . import cloud_memory_sync

    # Prima scelta: l'export completo del cloud (tutta la cronologia, non solo le ultime 80 chat).
    export = None
    if use_cloud:
        url, token = load_cloud_sync_credentials()
        export = cloud_memory_sync.fetch_export(url, token)
        if export is not None:
            cloud_memory_sync.save_export(export, data_dir)
    if export is None:
        export = cloud_memory_sync.load_saved_export(data_dir)  # l'ultima copia scaricata dal Cervello
    cloud_total = 0
    if export is not None:
        all_cloud = pairs_from_export(export, max_pairs=10**9)
        cloud_total = len(all_cloud)
        cloud_ex = all_cloud[-1200:]  # le più recenti
        cloud_mem = [
            (str(m.get("module") or ""), str(m.get("text") or ""))
            for m in (export.get("memories") or [])
            if isinstance(m, dict) and not str(m.get("module") or "").startswith("p:")
        ]
    elif use_cloud:
        cloud_ex, cloud_mem = fetch_cloud(url, token)

    seed = load_seed()
    chats = [(u, a) for u, a in local_ex + cloud_ex if usable_for_training(a)] + inner
    stats_scartate = len(local_ex) + len(cloud_ex) - len(chats)
    samples = build_samples(seed, chats, cloud_mem + graph_mem, lessons)
    stats = {
        "carattere": len(seed),
        "chat_locali": len(local_ex),
        "chat_cloud": len(cloud_ex),
        "chat_cloud_totali": cloud_total or len(cloud_ex),
        "ricordi": len(cloud_mem) + len(graph_mem),
        "lezioni": len(lessons),
        "pensieri_salienti": len(inner),
        "chat_scartate": stats_scartate,
        "esempi_totali": len(samples),
    }
    return samples, stats


# --------------------------------------------------------------------------- tokenizzazione
def tokenize_sample(tokenizer: Any, messages: Sequence[Dict[str, str]], max_len: int = 768) -> Optional[Dict[str, List[int]]]:
    """input_ids + labels con la perdita SOLO sulla risposta di Kestra (il resto è -100)."""
    full = tokenizer.apply_chat_template(list(messages), tokenize=False, add_generation_prompt=False)
    prefix = tokenizer.apply_chat_template(list(messages[:-1]), tokenize=False, add_generation_prompt=True)
    full_ids = tokenizer(full, add_special_tokens=False)["input_ids"]
    prefix_ids = tokenizer(prefix, add_special_tokens=False)["input_ids"]
    if len(prefix_ids) >= len(full_ids):
        return None
    if len(full_ids) > max_len:
        # tagliamo l'inizio del contesto, mai la risposta
        cut = len(full_ids) - max_len
        if cut >= len(prefix_ids):
            return None
        full_ids = full_ids[cut:]
        prefix_len = len(prefix_ids) - cut
    else:
        prefix_len = len(prefix_ids)
    labels = [-100] * prefix_len + full_ids[prefix_len:]
    return {"input_ids": full_ids, "labels": labels}


# --------------------------------------------------------------------------- addestramento GPU
NOVITA_KEYS = ("chat_locali", "chat_cloud_totali", "lezioni", "ricordi", "pensieri_salienti")


def new_material(stats: Dict[str, int], previous: Dict[str, int]) -> int:
    """Quanti ricordi, chat e lezioni nuovi ci sono rispetto all'ultimo addestramento attivo."""
    prev = dict(previous or {})
    if "chat_cloud_totali" not in prev:  # adattatori del 26/11, prima di questo campo
        prev["chat_cloud_totali"] = prev.get("chat_cloud", 0)
    return sum(max(0, int(stats.get(k, 0)) - int(prev.get(k, 0))) for k in NOVITA_KEYS)


def active_info(models_dir: Path = DEFAULT_MODELS_DIR) -> Dict[str, Any]:
    try:
        return json.loads((models_dir / "lora_adapters" / ACTIVE_LORA_FILE).read_text(encoding="utf-8"))
    except Exception:
        return {}


def brain_server_busy(url: str = "http://127.0.0.1:47850/health") -> bool:
    """True se il Cervello Unico è acceso con un modello in VRAM (allora non c'è posto per addestrare)."""
    try:
        with urllib.request.urlopen(url, timeout=2.0) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return bool(data.get("llm_ready", data.get("mode") in ("vision", "gpu")))
    except Exception:
        return False


def _model_already_on_disk(model_id: str, cache_dir: Path = HF_HUB_CACHE) -> bool:
    """I pesi del modello ci sono già nella cache su E: (quella usata dal Cervello Unico)?"""
    snaps = cache_dir / ("models--" + model_id.replace("/", "--")) / "snapshots"
    if not snaps.exists():
        return False
    for snap in snaps.iterdir():
        index = snap / "model.safetensors.index.json"
        if index.exists():
            try:
                shards = set(json.loads(index.read_text(encoding="utf-8")).get("weight_map", {}).values())
            except Exception:
                continue
            if shards and all((snap / f).exists() for f in shards):
                return True
        elif (snap / "model.safetensors").exists():
            return True
    return False


def _load_for_training(model_id: str) -> Tuple[Any, Any]:
    import torch
    from transformers import AutoTokenizer, BitsAndBytesConfig

    quant = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_compute_dtype=torch.bfloat16,
        bnb_4bit_use_double_quant=True,
        llm_int8_skip_modules=["visual", "lm_head"],
    )
    # Sempre la cache su E:, e se il modello c'è già niente rete: mai un secondo download da 16 GB.
    local_only = _model_already_on_disk(model_id)
    if not local_only:
        print(f"[LoRA] {model_id} non è ancora in {HF_HUB_CACHE}: lo scarico lì (circa 16 GB).")
    common: Dict[str, Any] = {"cache_dir": str(HF_HUB_CACHE), "local_files_only": local_only}
    tokenizer = AutoTokenizer.from_pretrained(model_id, **common)
    kwargs: Dict[str, Any] = {
        "quantization_config": quant,
        "device_map": {"": 0},
        "torch_dtype": torch.bfloat16,
        **common,
    }
    if "vl" in model_id.lower():
        from transformers import Qwen2_5_VLForConditionalGeneration

        model = Qwen2_5_VLForConditionalGeneration.from_pretrained(model_id, **kwargs)
    else:
        from transformers import AutoModelForCausalLM

        model = AutoModelForCausalLM.from_pretrained(model_id, **kwargs)
    return model, tokenizer


def train(
    samples: Sequence[Dict[str, Any]],
    model_id: str,
    models_dir: Path = DEFAULT_MODELS_DIR,
    epochs: int = 2,
    max_steps: int = 0,
    lr: float = 2e-4,
    rank: int = 16,
    grad_accum: int = 8,
    max_len: int = 768,
    activate: bool = True,
    stats: Optional[Dict[str, int]] = None,
) -> Path:
    import torch
    from peft import LoraConfig, get_peft_model

    if not torch.cuda.is_available():
        raise RuntimeError("Serve la scheda video (CUDA) per addestrare la LoRA.")

    configure_model_cache_dir(models_dir)
    model, tokenizer = _load_for_training(model_id)
    model.config.use_cache = False
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    model.enable_input_require_grads()

    # Solo l'attenzione del modello di testo: nella vista di Qwen2.5-VL i layer si chiamano qkv/proj,
    # quindi la parte che guarda le immagini resta intatta.
    cfg = LoraConfig(
        r=rank,
        lora_alpha=rank * 2,
        lora_dropout=0.05,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
        bias="none",
        task_type="CAUSAL_LM",
    )
    model = get_peft_model(model, cfg)
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    print(f"[LoRA] parametri addestrabili: {trainable:,}")

    data = [t for t in (tokenize_sample(tokenizer, s["messages"], max_len=max_len) for s in samples) if t]
    if not data:
        raise RuntimeError("Nessun esempio utilizzabile dopo la tokenizzazione.")

    params = [p for p in model.parameters() if p.requires_grad]
    try:
        import bitsandbytes as bnb

        optim: Any = bnb.optim.PagedAdamW8bit(params, lr=lr, weight_decay=0.0)
    except Exception:
        optim = torch.optim.AdamW(params, lr=lr, weight_decay=0.0)

    total_steps = max_steps if max_steps > 0 else max(1, (len(data) * epochs) // grad_accum)
    device = next(model.parameters()).device
    model.train()
    step = 0
    micro = 0
    running = 0.0
    started = time.time()
    rng = random.Random(11)
    done = False
    for epoch in range(max(1, epochs)):
        order = list(range(len(data)))
        rng.shuffle(order)
        for idx in order:
            ex = data[idx]
            ids = torch.tensor([ex["input_ids"]], device=device)
            labels = torch.tensor([ex["labels"]], device=device)
            with torch.autocast("cuda", dtype=torch.bfloat16):
                out = model(input_ids=ids, attention_mask=torch.ones_like(ids), labels=labels)
            loss = out.loss / grad_accum
            loss.backward()
            running += float(out.loss.detach())
            micro += 1
            if micro % grad_accum == 0:
                # warmup breve + discesa lineare del learning rate
                warm = max(1, total_steps // 10)
                scale = (step + 1) / warm if step < warm else max(0.05, 1.0 - (step - warm) / max(1, total_steps - warm))
                for g in optim.param_groups:
                    g["lr"] = lr * scale
                torch.nn.utils.clip_grad_norm_(params, 1.0)
                optim.step()
                optim.zero_grad(set_to_none=True)
                step += 1
                print(f"[LoRA] passo {step}/{total_steps} · epoca {epoch + 1} · perdita {running / grad_accum:.3f}")
                running = 0.0
                if step >= total_steps:
                    done = True
                    break
        if done:
            break

    stamp = time.strftime("%Y%m%d_%H%M")
    lora_root = models_dir / "lora_adapters"
    out_dir = lora_root / f"carattere_{stamp}"
    out_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(out_dir))
    info = {
        "path": out_dir.name,
        "modello_base": model_id,
        "creato": time.strftime("%Y-%m-%d %H:%M"),
        "esempi": len(data),
        "passi": step,
        "minuti": round((time.time() - started) / 60, 1),
        "fonti": stats or {},
    }
    (out_dir / "kestra_info.json").write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
    if activate:
        tmp = lora_root / (ACTIVE_LORA_FILE + ".tmp")
        tmp.write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(lora_root / ACTIVE_LORA_FILE)
        print(f"[LoRA] attivato: {out_dir}")
    else:
        print(f"[LoRA] salvato (non attivo): {out_dir}")
    return out_dir


def main(argv: Optional[Sequence[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Addestra il carattere di Kestra nel modello locale (LoRA)")
    ap.add_argument("--modello", default="Qwen/Qwen2.5-VL-7B-Instruct", help="Stesso modello del Cervello Unico")
    ap.add_argument("--dati", default=str(DEFAULT_DATA_DIR), help="Cartella dei ricordi locali")
    ap.add_argument("--epoche", type=int, default=1)
    ap.add_argument("--max-passi", type=int, default=0, help="Ferma dopo N passi (0 = tutte le epoche)")
    ap.add_argument("--solo-dataset", action="store_true", help="Prepara e salva gli esempi senza usare la GPU")
    ap.add_argument("--senza-cloud", action="store_true", help="Non scaricare chat e ricordi dal server Cloudflare")
    ap.add_argument("--non-attivare", action="store_true", help="Salva l'adattatore ma non lo rende attivo")
    ap.add_argument("--forza", action="store_true", help="Addestra anche se il Cervello Unico sembra acceso")
    ap.add_argument(
        "--controlla-novita",
        type=int,
        default=0,
        metavar="N",
        help="Solo controllo (senza GPU): esce con 0 se ci sono almeno N ricordi/chat/lezioni nuovi, altrimenti 3",
    )
    args = ap.parse_args(argv)

    samples, stats = collect_dataset(Path(args.dati), use_cloud=not args.senza_cloud)
    print("[LoRA] esempi raccolti: " + ", ".join(f"{k} {v}" for k, v in stats.items()))
    out_jsonl = DEFAULT_MODELS_DIR / "sleep_consolidation" / "dataset_carattere.jsonl"
    out_jsonl.parent.mkdir(parents=True, exist_ok=True)
    with out_jsonl.open("w", encoding="utf-8") as fh:
        for s in samples:
            fh.write(json.dumps(s, ensure_ascii=False) + "\n")
    print(f"[LoRA] dataset salvato in {out_jsonl}")
    if args.controlla_novita > 0:
        nuovi = new_material(stats, active_info().get("fonti") or {})
        print(f"[LoRA] novità dall'ultimo addestramento: {nuovi} (soglia {args.controlla_novita})")
        return 0 if nuovi >= args.controlla_novita else 3
    if args.solo_dataset:
        return 0

    if brain_server_busy() and not args.forza:
        print("[LoRA] Il Cervello Unico è acceso e occupa la scheda video. Spegnilo prima (lo fa da solo"
              " Addestra_Carattere_Kestra.bat) oppure usa --forza.")
        return 2

    lock = DEFAULT_DATA_DIR / "addestramento.lock"
    try:
        # Lucchetto: il supervisore non riaccende il Cervello Unico mentre la GPU addestra (diagnosi 28/11).
        try:
            lock.parent.mkdir(parents=True, exist_ok=True)
            lock.write_text(str(os.getpid()), encoding="utf-8")
        except OSError:
            pass
        train(
            samples,
            model_id=args.modello,
            epochs=args.epoche,
            max_steps=args.max_passi,
            activate=not args.non_attivare,
            stats=stats,
        )
    except Exception:
        import traceback

        print("[LoRA] ERRORE durante l'addestramento (l'adattatore di prima resta attivo):")
        traceback.print_exc(file=sys.stdout)
        return 1
    finally:
        try:
            lock.unlink()
        except OSError:
            pass
    return 0


class _Tee:
    """Scrive l'output anche in `E:\\kestra_data\\addestramento.log`, così un errore non si perde con la finestra."""

    def __init__(self, stream: Any, path: Path) -> None:
        self._stream = stream
        path.parent.mkdir(parents=True, exist_ok=True)
        self._fh = path.open("a", encoding="utf-8")
        self._fh.write(f"\n===== {time.strftime('%Y-%m-%d %H:%M:%S')} =====\n")

    def write(self, data: str) -> int:
        try:
            self._stream.write(data)
        except Exception:
            pass
        self._fh.write(data)
        self._fh.flush()
        return len(data)

    def flush(self) -> None:
        try:
            self._stream.flush()
        except Exception:
            pass
        self._fh.flush()


if __name__ == "__main__":
    sys.stdout = _Tee(sys.stdout, DEFAULT_DATA_DIR / "addestramento.log")  # type: ignore[assignment]
    sys.exit(main())
