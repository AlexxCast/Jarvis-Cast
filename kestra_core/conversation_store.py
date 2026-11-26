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

from dataclasses import asdict, dataclass, is_dataclass
import json
from pathlib import Path
import sqlite3
import threading
import time
from types import SimpleNamespace
from typing import Any, Dict, List, Optional, Union


@dataclass(frozen=True)
class StoredExchange:
    exchange_id: int
    at: float
    source: str
    device_id: str
    user_text: str
    assistant_text: str


@dataclass(frozen=True)
class StoredProposal:
    proposal_id: int
    at: float
    kind: str  # "domanda" | "proposta" | "problema"
    text: str
    done: bool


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
        self._conn.execute(
            """CREATE TABLE IF NOT EXISTS monologue (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at REAL NOT NULL,
                salienza REAL NOT NULL DEFAULT 0,
                data_json TEXT NOT NULL
            )"""
        )
        self._conn.execute(
            """CREATE TABLE IF NOT EXISTS proposals (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                at REAL NOT NULL,
                kind TEXT NOT NULL,
                text TEXT NOT NULL,
                done INTEGER NOT NULL DEFAULT 0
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

    # ---- domande e proposte nate dai pensieri (o problemi del watchdog) ----
    def add_proposal(self, text: str, kind: str = "proposta", at: Optional[float] = None) -> Optional[int]:
        t = " ".join(str(text or "").split())[:600]
        if not t:
            return None
        with self._lock:
            dup = self._conn.execute(
                "SELECT id FROM proposals WHERE done = 0 AND lower(text) = lower(?)", (t,)
            ).fetchone()
            if dup:
                return int(dup[0])  # la stessa cosa non si ripete mentre è ancora aperta
            cur = self._conn.execute(
                "INSERT INTO proposals (at, kind, text) VALUES (?, ?, ?)",
                (float(at if at is not None else time.time()), str(kind)[:20], t),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def open_proposals(self, limit: int = 5) -> List[StoredProposal]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id, at, kind, text, done FROM proposals WHERE done = 0 ORDER BY id DESC LIMIT ?",
                (max(0, int(limit)),),
            ).fetchall()
        return [StoredProposal(r[0], r[1], r[2], r[3], bool(r[4])) for r in rows]

    def mark_proposal_done(self, proposal_id: int) -> None:
        """Segna come fatta (non cancella: resta nello storico)."""
        with self._lock:
            self._conn.execute("UPDATE proposals SET done = 1 WHERE id = ?", (int(proposal_id),))
            self._conn.commit()

    # ---- ragionamento interno continuo (inner_monologue.py) ----
    def add_monologue(self, record: Any) -> int:
        data = asdict(record) if is_dataclass(record) else dict(record)
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO monologue (at, salienza, data_json) VALUES (?, ?, ?)",
                (float(data.get("at") or time.time()), float(data.get("salienza") or 0.0), json.dumps(data, ensure_ascii=False)),
            )
            self._conn.commit()
            return int(cur.lastrowid)

    def _monologue_rows(self, sql: str, args: tuple) -> List[SimpleNamespace]:
        with self._lock:
            rows = self._conn.execute(sql, args).fetchall()
        out = []
        for rid, raw in rows:
            try:
                d = json.loads(raw)
            except Exception:
                continue
            d["id"] = rid
            out.append(SimpleNamespace(**d))
        return out

    def recent_monologue(self, limit: int = 20) -> List[SimpleNamespace]:
        rows = self._monologue_rows("SELECT id, data_json FROM monologue ORDER BY id DESC LIMIT ?", (max(0, int(limit)),))
        return list(reversed(rows))

    def salient_monologue(self, min_alpha: float = 0.5, since: float = 0.0, limit: int = 60) -> List[SimpleNamespace]:
        """I momenti più importanti (α alta), per l'addestramento LoRA."""
        return self._monologue_rows(
            "SELECT id, data_json FROM monologue WHERE salienza >= ? AND at >= ? ORDER BY salienza DESC LIMIT ?",
            (float(min_alpha), float(since), max(0, int(limit))),
        )

    def monologue_stats(self, since: float = 0.0) -> Dict[str, Any]:
        """Numeri per l'analisi: quanti giri, errore medio di previsione, salienza, durata."""
        rows = self._monologue_rows("SELECT id, data_json FROM monologue WHERE at >= ? ORDER BY id", (float(since),))
        if not rows:
            return {"giri": 0}
        deltas = [r.delta for r in rows if getattr(r, "delta", None) is not None]
        half = len(deltas) // 2
        return {
            "giri": len(rows),
            "errore_previsione_medio": round(sum(deltas) / len(deltas), 3) if deltas else None,
            # se Kestra impara a prevedere il Capo, la seconda metà ha un errore più basso della prima
            "errore_prima_meta": round(sum(deltas[:half]) / half, 3) if half else None,
            "errore_seconda_meta": round(sum(deltas[half:]) / (len(deltas) - half), 3) if half else None,
            "salienza_media": round(sum(r.salienza for r in rows) / len(rows), 3),
            "durata_media_ms": int(sum(r.durata_ms for r in rows) / len(rows)),
            "con_vista": sum(1 for r in rows if getattr(r, "vista", "")),
            "domande": sum(1 for r in rows if getattr(r, "domanda", "")),
            "aiutati_dal_supporto": sum(1 for r in rows if getattr(r, "supporto_pensiero", "")),
        }
