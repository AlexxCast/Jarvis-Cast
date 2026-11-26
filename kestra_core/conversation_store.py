"""
conversation_store.py — Ricordi locali persistenti di Kestra (chat e pensieri) su SQLite.

Prima la chat del Cervello Unico viveva solo in RAM e si perdeva a ogni riavvio del PC.
Qui ogni scambio (Capo -> Kestra) e ogni pensiero generato dal modello vengono salvati in
`E:\\kestra_data\\conversations.db`, così:
- al riavvio Kestra riprende il filo degli ultimi scambi;
- lo script LoRA (`lora_trainer.py`) usa questi ricordi per addestrare il carattere nei pesi.

Solo aggiunte: nessuna riga viene mai cancellata o riscritta.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import sqlite3
import threading
import time
from typing import Dict, List, Optional, Union


@dataclass(frozen=True)
class StoredExchange:
    exchange_id: int
    at: float
    source: str
    device_id: str
    user_text: str
    assistant_text: str


@dataclass(frozen=True)
class StoredThought:
    thought_id: int
    at: float
    text: str
    valence: float
    arousal: float


class ConversationStore:
    """Archivio append-only di scambi e pensieri, thread-safe (server HTTP multi-thread)."""

    MAX_TEXT = 4000

    def __init__(self, db_path: Union[Path, str]) -> None:
        if str(db_path) != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self._conn.execute(
            """CREATE TABLE IF NOT EXISTS exchanges (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at REAL NOT NULL,
                source TEXT NOT NULL DEFAULT '',
                device_id TEXT NOT NULL DEFAULT '',
                user_text TEXT NOT NULL,
                assistant_text TEXT NOT NULL
            )"""
        )
        self._conn.execute(
            """CREATE TABLE IF NOT EXISTS thoughts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at REAL NOT NULL,
                text TEXT NOT NULL,
                valence REAL NOT NULL DEFAULT 0,
                arousal REAL NOT NULL DEFAULT 0
            )"""
        )
        self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # ---- scambi ----
    def add_exchange(
        self,
        user_text: str,
        assistant_text: str,
        source: str = "",
        device_id: str = "",
        at: Optional[float] = None,
    ) -> Optional[int]:
        u = str(user_text or "").strip()[: self.MAX_TEXT]
        a = str(assistant_text or "").strip()[: self.MAX_TEXT]
        if not u or not a:
            return None
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO exchanges (at, source, device_id, user_text, assistant_text) VALUES (?, ?, ?, ?, ?)",
                (float(at if at is not None else time.time()), str(source)[:40], str(device_id)[:80], u, a),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def recent_exchanges(self, limit: int = 20) -> List[StoredExchange]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, at, source, device_id, user_text, assistant_text FROM exchanges ORDER BY id DESC LIMIT ?",
                (max(0, int(limit)),),
            ).fetchall()
        return [StoredExchange(*r) for r in reversed(rows)]

    def all_exchanges(self) -> List[StoredExchange]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, at, source, device_id, user_text, assistant_text FROM exchanges ORDER BY id"
            ).fetchall()
        return [StoredExchange(*r) for r in rows]

    def recent_history(self, max_turns: int = 6) -> List[Dict[str, str]]:
        """Ultimi scambi nel formato chat (`role`/`content`) per riprendere il filo dopo un riavvio."""
        out: List[Dict[str, str]] = []
        for ex in self.recent_exchanges(limit=max_turns):
            out.append({"role": "user", "content": ex.user_text})
            out.append({"role": "assistant", "content": ex.assistant_text})
        return out

    def count_exchanges(self) -> int:
        with self._lock:
            return int(self._conn.execute("SELECT COUNT(*) FROM exchanges").fetchone()[0])

    # ---- pensieri ----
    def add_thought(self, text: str, valence: float = 0.0, arousal: float = 0.0, at: Optional[float] = None) -> Optional[int]:
        t = str(text or "").strip()[:1000]
        if not t:
            return None
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO thoughts (at, text, valence, arousal) VALUES (?, ?, ?, ?)",
                (float(at if at is not None else time.time()), t, float(valence), float(arousal)),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def recent_thoughts(self, limit: int = 5) -> List[StoredThought]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, at, text, valence, arousal FROM thoughts ORDER BY id DESC LIMIT ?",
                (max(0, int(limit)),),
            ).fetchall()
        return [StoredThought(*r) for r in reversed(rows)]
