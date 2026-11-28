"""
cloud_memory_sync.py — Porta TUTTI i ricordi veri del Capo dal server Cloudflare al cervello locale.

Usa `GET /api/export` (lo stesso backup completo che fa la web app) e:
- salva una copia in `E:\\kestra_data\\cloud_export.json` (resta solo sul PC: serve a `lora_trainer.py`
  per imparare da tutta la cronologia delle chat, non solo dalle ultime 80);
- importa nel grafo locale (`knowledge_graph.db`) ricordi a moduli, argomenti della mappa,
  riassunti delle conversazioni e profilo del Capo.

Regole: nessuna cancellazione; un nodo modificato in locale e non ancora sincronizzato (`dirty`)
non viene sovrascritto dal cloud.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
import time
from typing import Any, Dict, Mapping, Optional
import urllib.request

USER_AGENT = "KestraCore/1.0"  # senza, Cloudflare risponde 403 a Python-urllib
EXPORT_FILENAME = "cloud_export.json"


def fetch_export(base_url: str, token: str, timeout_s: float = 60.0) -> Optional[Dict[str, Any]]:
    if not base_url or not token:
        return None
    req = urllib.request.Request(
        base_url.rstrip("/") + "/api/export",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json", "User-Agent": USER_AGENT},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def save_export(export: Mapping[str, Any], data_dir: Path) -> Path:
    data_dir.mkdir(parents=True, exist_ok=True)
    out = data_dir / EXPORT_FILENAME
    tmp = data_dir / (EXPORT_FILENAME + ".tmp")
    tmp.write_text(json.dumps(export, ensure_ascii=False), encoding="utf-8")
    tmp.replace(out)  # mai un file a metà
    return out


def load_saved_export(data_dir: Path) -> Optional[Dict[str, Any]]:
    path = data_dir / EXPORT_FILENAME
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _short_id(text: str) -> str:
    return hashlib.sha1(text.strip().lower().encode("utf-8")).hexdigest()[:12]


def _upsert_if_clean(graph: Any, node_id: str, **kwargs: Any) -> bool:
    existing = graph.get_node(node_id, include_deleted=True)
    # Il profilo segnaposto creato al primo avvio ("Proprietario di Jarvis-Cast...") non è una modifica del Capo.
    placeholder = existing is not None and existing.content.startswith("Proprietario di Jarvis-Cast")
    if existing is not None and getattr(existing, "dirty", False) and not placeholder:
        return False  # modifica locale non ancora sincronizzata: vince il locale
    if existing is not None and not existing.deleted:
        same = (
            existing.area == str(kwargs.get("area", "")).strip().lower()
            and existing.label == str(kwargs.get("label", "")).strip()
            and existing.content == str(kwargs.get("content", "")).strip()
            and (existing.parent_id or None) == (kwargs.get("parent_id") or None)
        )
        if same:
            return False  # niente di nuovo: nessuna scrittura e nessuna riga in più nello storico
    graph.upsert_node(node_id=node_id, reason="cloud_export_import", mark_dirty=False, **kwargs)
    return True


def _profile_text(profile: Mapping[str, Any]) -> str:
    keys = (
        ("name", "nome"),
        ("birthDate", "nato il"),
        ("heightCm", "altezza cm"),
        ("weightKg", "peso kg"),
        ("targetWeightKg", "peso obiettivo kg"),
        ("goal", "obiettivo"),
        ("activityLevel", "attività"),
        ("foodLikes", "gli piace"),
        ("foodDislikes", "non gli piace"),
    )
    parts = [f"{label}: {profile[k]}" for k, label in keys if profile.get(k) not in (None, "")]
    return "; ".join(parts)


def import_export_into_graph(graph: Any, export: Mapping[str, Any]) -> Dict[str, int]:
    """Importa l'export del cloud nel grafo locale. Ritorna quanti nodi per tipo."""
    counts = {"ricordi": 0, "argomenti": 0, "riassunti": 0, "profilo": 0}

    profile = ((export.get("diary") or {}).get("profile") or {}) if isinstance(export.get("diary"), Mapping) else {}
    if isinstance(profile, Mapping) and profile:
        text = _profile_text(profile)
        if text:
            name = str(profile.get("name") or "Capo")
            # Nodo a parte: "capo:profilo" può avere modifiche locali che non vanno toccate.
            if _upsert_if_clean(graph, "capo:profilo_cloud", area="identita", label=f"{name} (Capo), dati del profilo", content=text, weight=5.0):
                counts["profilo"] += 1

    for m in export.get("memories") or []:
        if not isinstance(m, Mapping):
            continue
        text = " ".join(str(m.get("text") or "").split())
        module = str(m.get("module") or "generale").strip() or "generale"
        if not text or module.startswith("p:"):
            continue
        nid = f"mem:{module}:{_short_id(text)}"
        if _upsert_if_clean(
            graph, nid, area=module, label=text[:80], content=text, weight=2.0,
            metadata={"fonte": "cloud_memory", "creato": m.get("created")},
        ):
            counts["ricordi"] += 1

    for t in export.get("topics") or []:
        if not isinstance(t, Mapping):
            continue
        module = str(t.get("module") or "generale").strip() or "generale"
        name = str(t.get("name") or "").strip()
        label = str(t.get("label") or name).strip()
        if not name or not label:
            continue
        parent = str(t.get("parent") or "").strip()
        if _upsert_if_clean(
            graph, f"topic:{module}/{name}", area=module, label=label,
            parent_id=f"topic:{module}/{parent}" if parent else None,
            weight=min(5.0, 1.0 + float(t.get("uses") or 0) * 0.2),
            metadata={"fonte": "cloud_topic", "ultimo_uso": t.get("last_used")},
        ):
            counts["argomenti"] += 1

    for s in export.get("sessions") or []:
        if not isinstance(s, Mapping):
            continue
        summary = str(s.get("summary") or "").strip()
        sid = str(s.get("id") or "").strip()
        if not summary or not sid:
            continue
        if _upsert_if_clean(
            graph, f"riassunto:{sid}", area="identita" if sid == "main" else "progetti",
            label="Riassunto della conversazione principale" if sid == "main" else f"Riassunto chat {sid}",
            content=summary[:4000], weight=4.0 if sid == "main" else 1.5,
        ):
            counts["riassunti"] += 1
    return counts


def sync_all(graph: Any, base_url: str, token: str, data_dir: Path) -> Optional[Dict[str, int]]:
    """Scarica l'export, lo salva e lo importa. None se il cloud non risponde (resta l'ultima copia)."""
    export = fetch_export(base_url, token)
    if export is None:
        return None
    save_export(export, data_dir)
    counts = import_export_into_graph(graph, export)
    counts["chat_salvate"] = len(export.get("messages") or [])
    counts["at"] = int(time.time())
    return counts
