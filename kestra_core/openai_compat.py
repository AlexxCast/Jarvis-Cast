"""
openai_compat.py — Endpoint OpenAI-compatibile (`/v1/chat/completions`) del Cervello Unico.

Perché esiste (regola di Alessio, 26/11/2026): quando il server locale è acceso deve rispondere
SOLO il modello locale. Il Worker Cloudflare manda qui le stesse richieste che manderebbe a
Gemini/Groq (prompt di Kestra con memoria, regole e azioni JSON), così anche dieta, agenda,
telefono e PC passano dal modello sulla RTX 5070 e non più dai modelli cloud.

Due modi di funzionare:
- modello caricato da `brain_server` (`--mode gpu|vision`): genera con lo stesso modello e gli stessi
  hook di steering (la chimica del momento modula ancora i layer);
- `--openai-backend http://127.0.0.1:11434/v1` (Ollama, LM Studio, vLLM, llama.cpp): inoltra la richiesta
  a quel server. Utile con un server dedicato a più modelli.
"""

from __future__ import annotations

import base64
import io
import json
import time
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple
import urllib.error
import urllib.request


# Diagnosi 27/11 sulla RTX 5070 (12 GB): 3.200 token in 4,5 s, 6.400 token in 91 s, 9.500 token → out of memory.
# Oltre questa soglia il prompt viene accorciato qui (prima i turni vecchi, poi il centro del messaggio di sistema),
# così il server risponde sempre invece di andare in errore e passare la parola ai cloud.
MAX_PROMPT_TOKENS = 6000
MAX_NEW_TOKENS = 1000


class LocalModelUnavailable(RuntimeError):
    """Nessun modello vero caricato (modalità mock): il Worker deve usare i cloud."""


def _text_of(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(str(p.get("text") or "") for p in content if isinstance(p, dict) and p.get("type") == "text")
    return str(content or "")


def _image_urls(content: Any) -> List[str]:
    if not isinstance(content, list):
        return []
    out: List[str] = []
    for p in content:
        if isinstance(p, dict) and p.get("type") == "image_url":
            url = p.get("image_url")
            url = url.get("url") if isinstance(url, dict) else url
            if url:
                out.append(str(url))
    return out


def normalize_messages(messages: Sequence[Dict[str, Any]]) -> Tuple[List[Dict[str, str]], List[str]]:
    """Messaggi OpenAI → (messaggi solo testo con ruoli validi, immagini data-URL/base64 in ordine).

    I messaggi di sistema multipli vengono uniti in testa (i template Qwen ne accettano uno solo);
    due turni consecutivi dello stesso ruolo vengono uniti.
    """
    system: List[str] = []
    turns: List[Dict[str, str]] = []
    images: List[str] = []
    for m in messages or []:
        if not isinstance(m, dict):
            continue
        role = str(m.get("role") or "user")
        content = m.get("content")
        if role == "system":
            txt = _text_of(content).strip()
            if txt:
                system.append(txt)
            continue
        if role not in ("user", "assistant"):
            role = "user"
        images.extend(_image_urls(content))
        txt = _text_of(content)
        if turns and turns[-1]["role"] == role:
            turns[-1]["content"] += "\n\n" + txt
        else:
            turns.append({"role": role, "content": txt})
    if not turns or turns[-1]["role"] != "user":
        turns.append({"role": "user", "content": "Continua."})
    out = ([{"role": "system", "content": "\n\n".join(system)}] if system else []) + turns
    return out, images


def fit_messages(msgs: List[Dict[str, str]], count: Callable[[str], int], limit: int = MAX_PROMPT_TOKENS) -> List[Dict[str, str]]:
    """Accorcia i messaggi (già normalizzati) finché il totale stimato sta sotto `limit` token.

    Ordine: via i turni più vecchi (l'ultimo messaggio del Capo resta sempre), poi il centro del sistema
    (in testa ci sono identità e formato JSON, in fondo le regole del momento: si tengono entrambi).
    """
    out = [dict(m) for m in msgs]
    total = lambda: sum(count(m["content"]) + 8 for m in out)
    first = 1 if out and out[0]["role"] == "system" else 0
    while total() > limit and len(out) - first > 1:
        out.pop(first)
    while out and out[first:] and out[first]["role"] != "user" and len(out) - first > 1:
        out.pop(first)
    if first and total() > limit:
        sys_txt = out[0]["content"]
        over = total() - limit
        n = count(sys_txt)
        keep_chars = max(400, int(len(sys_txt) * max(0.0, (n - over - 20)) / max(1, n)))
        head = int(keep_chars * 0.6)
        tail = keep_chars - head
        out[0]["content"] = sys_txt[:head] + "\n[…contesto accorciato per la memoria della scheda video…]\n" + (sys_txt[-tail:] if tail > 0 else "")
    return out


def _free_cuda() -> None:
    try:
        import torch

        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass


def decode_image(url: str) -> Any:
    from PIL import Image  # import pigro: serve solo con le foto

    raw = base64.b64decode(str(url).split(",", 1)[-1])
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    img.thumbnail((1024, 1024))
    return img


def completion_payload(text: str, model: str, prompt_tokens: int = 0, completion_tokens: int = 0) -> Dict[str, Any]:
    return {
        "id": f"kestra-{int(time.time() * 1000)}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
        "usage": {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": prompt_tokens + completion_tokens,
        },
    }


def generate_with_backend(
    backend: Any,
    messages: Sequence[Dict[str, Any]],
    max_tokens: int = 1200,
    temperature: float = 0.4,
    stop_check: Optional[Callable[[], bool]] = None,
    assistant_prefix: str = "",
) -> Tuple[str, int, int]:
    """Genera con il modello già caricato da `LocalSteeredLLM` / `LocalVisionSteeredLLM`.

    Ritorna (testo, token_prompt, token_risposta). Va chiamata con il lock della GPU preso.
    """
    model = getattr(backend, "_model", None)
    if model is None:
        raise LocalModelUnavailable("nessun modello locale caricato (modalità mock)")

    import torch

    steering = getattr(backend, "steering", None)
    if steering is not None:
        try:
            steering.refresh_weights_from_neurochemistry()
        except Exception:
            pass

    msgs, image_urls = normalize_messages(messages)
    max_new = max(16, min(int(max_tokens or 1200), MAX_NEW_TOKENS))
    temp = max(0.05, float(temperature if temperature is not None else 0.4))
    processor = getattr(backend, "_processor", None)
    tok = getattr(processor, "tokenizer", None) if processor is not None else getattr(backend, "_tokenizer", None)
    if tok is not None:
        msgs = fit_messages(msgs, lambda t: len(tok(t, add_special_tokens=False)["input_ids"]))

    if processor is not None:
        images = [decode_image(u) for u in image_urls[-2:]]
        vl_msgs: List[Dict[str, Any]] = []
        for i, m in enumerate(msgs):
            parts: List[Dict[str, Any]] = []
            if images and i == len(msgs) - 1:
                parts.extend({"type": "image", "image": img} for img in images)
            parts.append({"type": "text", "text": m["content"]})
            vl_msgs.append({"role": m["role"], "content": parts})
        prompt = processor.apply_chat_template(vl_msgs, tokenize=False, add_generation_prompt=True) + assistant_prefix
        kwargs: Dict[str, Any] = {"text": [prompt], "padding": True, "return_tensors": "pt"}
        if images:
            kwargs["images"] = images
        inputs = processor(**kwargs).to(model.device)
        decoder = processor
    else:
        if image_urls:
            raise LocalModelUnavailable("il modello locale caricato non legge le immagini (avvia --mode vision)")
        tokenizer = backend._tokenizer
        prompt = tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True) + assistant_prefix
        inputs = tokenizer(prompt, return_tensors="pt").to(model.device)
        decoder = tokenizer

    extra: Dict[str, Any] = {}
    if stop_check is not None:
        # Interrompe a metà (es. il ragionamento interno quando arriva una chat del Capo).
        from transformers import StoppingCriteria, StoppingCriteriaList

        class _Stop(StoppingCriteria):
            def __call__(self, *_a: Any, **_k: Any) -> bool:
                try:
                    return bool(stop_check())
                except Exception:
                    return False

        extra["stopping_criteria"] = StoppingCriteriaList([_Stop()])

    try:
        with torch.no_grad():
            out_ids = model.generate(
                **inputs,
                max_new_tokens=max_new,
                do_sample=temp > 0.06,
                temperature=temp,
                top_p=0.9,
                repetition_penalty=1.08,
                **extra,
            )
    except torch.cuda.OutOfMemoryError:
        _free_cuda()  # la cache di PyTorch resterebbe piena e farebbe fallire anche la chat successiva
        raise
    _free_cuda()
    n_in = int(inputs["input_ids"].shape[1])
    gen_ids = out_ids[0][n_in:]
    text = str(decoder.decode(gen_ids, skip_special_tokens=True)).strip()
    return text, n_in, int(gen_ids.shape[0])


def proxy_openai(base_url: str, body: Dict[str, Any], token: str = "", timeout_s: float = 240.0) -> Tuple[int, Dict[str, Any]]:
    """Inoltra a un server OpenAI-compatibile sul PC (Ollama, LM Studio...). Ritorna (status, json)."""
    url = base_url.rstrip("/") + "/chat/completions"
    data = dict(body)
    data["stream"] = False
    req = urllib.request.Request(url, data=json.dumps(data).encode("utf-8"), method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("User-Agent", "KestraCore/1.0")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        try:
            payload = json.loads(exc.read().decode("utf-8") or "{}")
        except Exception:
            payload = {"error": {"message": str(exc)}}
        return exc.code, payload
    except Exception as exc:  # server spento, timeout...
        return 503, {"error": {"message": f"backend locale non raggiungibile: {exc}"}}


def list_backend_models(base_url: str, token: str = "", timeout_s: float = 3.0) -> Optional[List[str]]:
    req = urllib.request.Request(base_url.rstrip("/") + "/models", headers={"User-Agent": "KestraCore/1.0"})
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8") or "{}")
        return [str(m.get("id")) for m in data.get("data", []) if isinstance(m, dict) and m.get("id")]
    except Exception:
        return None
