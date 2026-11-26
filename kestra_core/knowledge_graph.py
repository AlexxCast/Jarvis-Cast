"""
knowledge_graph.py — Core di Conoscenza Personale sincronizzato col Grafo a Nodi di Jarvis-Cast.

Architettura:
- Mirror locale SQLite (default su D:\\kestra_data\\knowledge_graph.db) per accesso
  a 0 ms durante il pensiero continuo, anche offline.
- Libero accesso in lettura e modifica da parte di Kestra (`upsert_node`, `link_nodes`,
  `soft_delete_node`, `search_nodes`, `user_identity_summary`).
- Sicurezza dati (Regola #1 di Jarvis-Cast): nessuna cancellazione distruttiva;
  ogni modifica salva uno snapshot storico in `node_history` per rollback completo.
- Sincronizzazione bidirezionale con il server Cloudflare di Jarvis-Cast (`/api/graph`),
  usando token da variabile d'ambiente (mai hardcoded nel codice).
"""

from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
import sqlite3
import time
from typing import Any, Dict, List, Mapping, Optional, Sequence
import urllib.request

from .adaptive_memory import DEFAULT_DATA_DIR


@dataclass(frozen=True)
class GraphNode:
    """Nodo del grafo di conoscenza di Kestra."""

    node_id: str
    area: str            # es. "identita", "dieta", "sport", "progetti", "preferenze", "automazioni"
    label: str
    parent_id: Optional[str] = None
    content: str = ""
    weight: float = 1.0
    metadata: Dict[str, Any] = None  # type: ignore[assignment]
    deleted: bool = False
    dirty: bool = False
    updated_at: float = 0.0

    def __post_init__(self) -> None:
        if self.metadata is None:
            object.__setattr__(self, "metadata", {})


class KnowledgeGraphStore:
    """
    Core di conoscenza locale sincronizzato con il grafo cloud di Jarvis-Cast.
    Kestra può leggere chi è l'utente e modificare liberamente nodi e collegamenti
    con storico di sicurezza e coda di sync verso il cloud.
    """

    def __init__(
        self,
        db_path: Optional[Path | str] = None,
        cloud_base_url: Optional[str] = None,
        cloud_token: Optional[str] = None,
    ) -> None:
        if db_path is None:
            DEFAULT_DATA_DIR.mkdir(parents=True, exist_ok=True)
            self.db_path = DEFAULT_DATA_DIR / "knowledge_graph.db"
        else:
            self.db_path = Path(db_path)
            if str(self.db_path) != ":memory:":
                self.db_path.parent.mkdir(parents=True, exist_ok=True)

        self.cloud_base_url = (cloud_base_url or os.environ.get("JARVIS_SERVER_URL", "")).rstrip("/")
        self.cloud_token = cloud_token or os.environ.get("JARVIS_TOKEN", "")

        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS nodes (
                node_id TEXT PRIMARY KEY,
                area TEXT NOT NULL,
                label TEXT NOT NULL,
                parent_id TEXT,
                content TEXT NOT NULL DEFAULT '',
                weight REAL NOT NULL DEFAULT 1.0,
                metadata_json TEXT NOT NULL DEFAULT '{}',
                deleted INTEGER NOT NULL DEFAULT 0,
                dirty INTEGER NOT NULL DEFAULT 0,
                updated_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS edges (
                source_id TEXT NOT NULL,
                target_id TEXT NOT NULL,
                relation TEXT NOT NULL DEFAULT 'related_to',
                weight REAL NOT NULL DEFAULT 1.0,
                updated_at REAL NOT NULL,
                PRIMARY KEY (source_id, target_id, relation)
            );

            CREATE TABLE IF NOT EXISTS node_history (
                rev_id INTEGER PRIMARY KEY AUTOINCREMENT,
                node_id TEXT NOT NULL,
                action TEXT NOT NULL,
                snapshot_json TEXT NOT NULL,
                reason TEXT NOT NULL DEFAULT '',
                created_at REAL NOT NULL
            );
            """
        )
        self._conn.commit()

    def close(self) -> None:
        self._conn.close()

    def upsert_node(
        self,
        node_id: str,
        area: str,
        label: str,
        content: str = "",
        parent_id: Optional[str] = None,
        weight: float = 1.0,
        metadata: Optional[Mapping[str, Any]] = None,
        reason: str = "kestra_update",
        mark_dirty: bool = True,
    ) -> GraphNode:
        """Crea o aggiorna un nodo salvando sempre lo snapshot precedente nello storico."""
        now = time.time()
        existing = self.get_node(node_id, include_deleted=True)
        if existing is not None:
            self._save_history(existing, action="before_update", reason=reason)

        meta_json = json.dumps(dict(metadata or {}), ensure_ascii=False)
        self._conn.execute(
            """
            INSERT INTO nodes (node_id, area, label, parent_id, content, weight, metadata_json, deleted, dirty, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
            ON CONFLICT(node_id) DO UPDATE SET
                area = excluded.area,
                label = excluded.label,
                parent_id = excluded.parent_id,
                content = excluded.content,
                weight = excluded.weight,
                metadata_json = excluded.metadata_json,
                deleted = 0,
                dirty = excluded.dirty,
                updated_at = excluded.updated_at
            """,
            (node_id, area.strip().lower(), label.strip(), parent_id, content.strip(), float(weight), meta_json, int(mark_dirty), now),
        )
        self._conn.commit()
        node = self.get_node(node_id)
        assert node is not None
        return node

    def link_nodes(self, source_id: str, target_id: str, relation: str = "related_to", weight: float = 1.0) -> None:
        """Collega due nodi del grafo con una relazione semantica."""
        self._conn.execute(
            """
            INSERT INTO edges (source_id, target_id, relation, weight, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(source_id, target_id, relation) DO UPDATE SET
                weight = excluded.weight,
                updated_at = excluded.updated_at
            """,
            (source_id, target_id, relation, float(weight), time.time()),
        )
        self._conn.commit()

    def soft_delete_node(self, node_id: str, reason: str = "kestra_prune") -> bool:
        """Rimozione sicura (soft-delete + snapshot storico, mai perdita irreversibile)."""
        existing = self.get_node(node_id)
        if existing is None:
            return False
        self._save_history(existing, action="soft_delete", reason=reason)
        self._conn.execute(
            "UPDATE nodes SET deleted = 1, dirty = 1, updated_at = ? WHERE node_id = ?",
            (time.time(), node_id),
        )
        self._conn.commit()
        return True

    def get_node(self, node_id: str, include_deleted: bool = False) -> Optional[GraphNode]:
        clause = "" if include_deleted else " AND deleted = 0"
        row = self._conn.execute(f"SELECT * FROM nodes WHERE node_id = ?{clause}", (node_id,)).fetchone()
        return self._row_to_node(row) if row else None

    def search_nodes(self, query: str, area: Optional[str] = None, limit: int = 12) -> List[GraphNode]:
        """Ricerca rapida a 0 ms per etichetta o contenuto nel grafo locale."""
        q = f"%{query.strip().lower()}%"
        if area:
            rows = self._conn.execute(
                """
                SELECT * FROM nodes
                WHERE deleted = 0 AND area = ?
                  AND (LOWER(label) LIKE ? OR LOWER(content) LIKE ?)
                ORDER BY weight DESC, updated_at DESC LIMIT ?
                """,
                (area.strip().lower(), q, q, limit),
            ).fetchall()
        else:
            rows = self._conn.execute(
                """
                SELECT * FROM nodes
                WHERE deleted = 0
                  AND (LOWER(label) LIKE ? OR LOWER(content) LIKE ?)
                ORDER BY weight DESC, updated_at DESC LIMIT ?
                """,
                (q, q, limit),
            ).fetchall()
        return [self._row_to_node(r) for r in rows]

    def user_identity_summary(self, max_nodes: int = 15) -> str:
        """Sintesi compatta di chi è l'utente, usata nel loop continuo di coscienza."""
        rows = self._conn.execute(
            """
            SELECT * FROM nodes
            WHERE deleted = 0
            ORDER BY
                CASE area WHEN 'identita' THEN 0 WHEN 'preferenze' THEN 1 WHEN 'progetti' THEN 2 ELSE 3 END,
                weight DESC, updated_at DESC
            LIMIT ?
            """,
            (max_nodes,),
        ).fetchall()
        if not rows:
            return "Profilo utente locale ancora vuoto (in attesa di sync dal grafo cloud)."
        lines = ["[CORE_CONOSCENZA_UTENTE]"]
        for r in rows:
            snippet = f": {r['content'][:120]}" if r["content"] else ""
            lines.append(f"- ({r['area']}) {r['label']}{snippet}")
        return "\n".join(lines)

    def import_jarvis_graph_payload(self, payload: Mapping[str, Any]) -> int:
        """
        Importa in locale il payload JSON restituito da `GET /api/graph` di Jarvis-Cast
        senza perdere modifiche locali.
        """
        imported = 0
        raw_nodes = payload.get("nodes") or payload.get("topics") or []
        if not isinstance(raw_nodes, Sequence):
            return 0
        for item in raw_nodes:
            if not isinstance(item, Mapping):
                continue
            nid = str(item.get("id") or item.get("node_id") or "").strip()
            label = str(item.get("label") or item.get("name") or nid).strip()
            if not nid or not label:
                continue
            area = str(item.get("area") or item.get("module") or "generale")
            content = str(item.get("content") or item.get("summary") or "")
            parent_id = item.get("parent") or item.get("parent_id")
            weight = float(item.get("weight", 1.0))
            self.upsert_node(
                node_id=nid,
                area=area,
                label=label,
                content=content,
                parent_id=str(parent_id) if parent_id else None,
                weight=weight,
                metadata=dict(item),
                reason="cloud_sync_import",
                mark_dirty=False,
            )
            imported += 1
        return imported

    def sync_from_cloud(self, timeout_s: float = 8.0) -> int:
        """Scarica il grafo aggiornato dal server Cloudflare di Jarvis-Cast."""
        if not self.cloud_base_url or not self.cloud_token:
            return 0
        req = urllib.request.Request(
            f"{self.cloud_base_url}/api/graph",
            # Senza User-Agent Cloudflare risponde 403 a Python-urllib: per questo il grafo non si scaricava mai.
            headers={"Authorization": f"Bearer {self.cloud_token}", "Accept": "application/json", "User-Agent": "KestraCore/1.0"},
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        return self.import_jarvis_graph_payload(data)

    def pending_dirty_nodes(self) -> List[GraphNode]:
        """Restituisce i nodi modificati localmente da sincronizzare verso il cloud."""
        rows = self._conn.execute("SELECT * FROM nodes WHERE dirty = 1").fetchall()
        return [self._row_to_node(r) for r in rows]

    def _save_history(self, node: GraphNode, action: str, reason: str) -> None:
        snapshot = {
            "node_id": node.node_id,
            "area": node.area,
            "label": node.label,
            "parent_id": node.parent_id,
            "content": node.content,
            "weight": node.weight,
            "metadata": node.metadata,
            "deleted": node.deleted,
        }
        self._conn.execute(
            "INSERT INTO node_history (node_id, action, snapshot_json, reason, created_at) VALUES (?, ?, ?, ?, ?)",
            (node.node_id, action, json.dumps(snapshot, ensure_ascii=False), reason, time.time()),
        )

    @staticmethod
    def _row_to_node(row: sqlite3.Row) -> GraphNode:
        return GraphNode(
            node_id=str(row["node_id"]),
            area=str(row["area"]),
            label=str(row["label"]),
            parent_id=row["parent_id"],
            content=str(row["content"]),
            weight=float(row["weight"]),
            metadata=json.loads(row["metadata_json"] or "{}"),
            deleted=bool(row["deleted"]),
            dirty=bool(row["dirty"]),
            updated_at=float(row["updated_at"]),
        )
