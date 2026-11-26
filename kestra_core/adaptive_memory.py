"""
adaptive_memory.py — Memoria Procedurale Adattiva e Apprendimento Permanente.

Permette a Kestra di:
1. Riconoscere quando un metodo/tool sta fallendo e cambiare strategia da sola.
2. Chiedere aiuto al Capo solo quando tutte le alternative note falliscono.
3. Salvare per sempre la spiegazione del Capo in SQLite (default su D:\\kestra_data\\)
   così dalla volta successiva esegue il metodo corretto senza chiedere più.
4. Accodare le lezioni apprese per il consolidamento nei pesi LoRA durante DEEP_SLEEP.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
import sqlite3
import time
from typing import Any, Dict, List, Mapping, Optional, Sequence


DEFAULT_DATA_DIR = Path(os.environ.get("KESTRA_DATA_DIR", r"E:\kestra_data"))


@dataclass(frozen=True)
class StrategyChoice:
    """Strategia scelta dalla memoria procedurale per una data situazione."""

    situation_key: str
    method_name: Optional[str]
    parameters: Dict[str, Any]
    source: str  # "user_taught" | "learned_playbook" | "fallback_exploration" | "ask_user"
    needs_user_help: bool
    reason: str


@dataclass(frozen=True)
class PendingLoRALesson:
    """Lezione appresa dal Capo pronta per essere consolidata nei pesi LoRA in DEEP_SLEEP."""

    lesson_id: int
    situation_key: str
    wrong_method: str
    user_explanation: str
    correct_method: str
    correct_parameters: Dict[str, Any]


class AdaptiveMemory:
    """Motore persistente di adattamento, cambio strategia e apprendimento continuo."""

    def __init__(self, db_path: Optional[Path | str] = None) -> None:
        if db_path is None:
            DEFAULT_DATA_DIR.mkdir(parents=True, exist_ok=True)
            self.db_path = DEFAULT_DATA_DIR / "adaptive_memory.db"
        else:
            self.db_path = Path(db_path)
            if str(self.db_path) != ":memory:":
                self.db_path.parent.mkdir(parents=True, exist_ok=True)

        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        cur = self._conn.cursor()
        cur.executescript(
            """
            CREATE TABLE IF NOT EXISTS playbooks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                situation_key TEXT NOT NULL,
                method_name TEXT NOT NULL,
                parameters_json TEXT NOT NULL DEFAULT '{}',
                taught_by_user INTEGER NOT NULL DEFAULT 0,
                success_count INTEGER NOT NULL DEFAULT 0,
                fail_count INTEGER NOT NULL DEFAULT 0,
                last_error TEXT DEFAULT '',
                updated_at REAL NOT NULL,
                UNIQUE(situation_key, method_name)
            );

            CREATE TABLE IF NOT EXISTS user_lessons (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                situation_key TEXT NOT NULL,
                wrong_method TEXT NOT NULL DEFAULT '',
                user_explanation TEXT NOT NULL,
                correct_method TEXT NOT NULL,
                correct_parameters_json TEXT NOT NULL DEFAULT '{}',
                consolidated_to_lora INTEGER NOT NULL DEFAULT 0,
                created_at REAL NOT NULL
            );
            """
        )
        self._conn.commit()

    def close(self) -> None:
        self._conn.close()

    def select_strategy(
        self,
        situation_key: str,
        available_methods: Sequence[str],
        max_consecutive_failures: int = 2,
    ) -> StrategyChoice:
        """
        Sceglie il metodo migliore per `situation_key`:
        1. Se il Capo ha insegnato esplicitamente un metodo (e non è appena fallito),
           lo usa SUBITO senza chiedere nulla.
        2. Altrimenti sceglie il metodo con miglior storico di successi.
        3. Se il metodo precedente ha fallito, cambia automaticamente a un'alternativa
           non ancora fallita in `available_methods`.
        4. Solo se tutte le alternative sono fallite, restituisce `needs_user_help=True`.
        """
        key = situation_key.strip().lower()
        rows = self._conn.execute(
            "SELECT * FROM playbooks WHERE situation_key = ? ORDER BY taught_by_user DESC, success_count DESC",
            (key,),
        ).fetchall()

        known_by_name = {r["method_name"]: r for r in rows}

        # 1. Priorità assoluta: metodo insegnato dal Capo che funziona
        for r in rows:
            if r["taught_by_user"] == 1 and r["method_name"] in available_methods:
                if r["fail_count"] < max_consecutive_failures or r["success_count"] >= r["fail_count"]:
                    return StrategyChoice(
                        situation_key=key,
                        method_name=r["method_name"],
                        parameters=json.loads(r["parameters_json"] or "{}"),
                        source="user_taught",
                        needs_user_help=False,
                        reason="Applico direttamente il metodo insegnato dal Capo.",
                    )

        # 2. Metodo appreso autonomamente con storico positivo
        for r in rows:
            if r["method_name"] in available_methods and r["success_count"] > r["fail_count"]:
                return StrategyChoice(
                    situation_key=key,
                    method_name=r["method_name"],
                    parameters=json.loads(r["parameters_json"] or "{}"),
                    source="learned_playbook",
                    needs_user_help=False,
                    reason="Metodo verificato con storico positivo.",
                )

        # 3. Cambio metodo automatico: prova un metodo disponibile non ancora bocciato
        for method in available_methods:
            rec = known_by_name.get(method)
            if rec is None or rec["fail_count"] < max_consecutive_failures:
                return StrategyChoice(
                    situation_key=key,
                    method_name=method,
                    parameters={},
                    source="fallback_exploration",
                    needs_user_help=False,
                    reason=f"Cambio metodo automatico su '{method}'.",
                )

        # 4. Tutte le strade note sono fallite -> chiedi al Capo
        return StrategyChoice(
            situation_key=key,
            method_name=None,
            parameters={},
            source="ask_user",
            needs_user_help=True,
            reason="Tutti i metodi noti hanno fallito: chiedo indicazioni al Capo per imparare.",
        )

    def record_success(
        self,
        situation_key: str,
        method_name: str,
        parameters: Optional[Mapping[str, Any]] = None,
    ) -> None:
        key = situation_key.strip().lower()
        now = time.time()
        params_json = json.dumps(dict(parameters or {}), ensure_ascii=False)
        self._conn.execute(
            """
            INSERT INTO playbooks (situation_key, method_name, parameters_json, taught_by_user, success_count, fail_count, updated_at)
            VALUES (?, ?, ?, 0, 1, 0, ?)
            ON CONFLICT(situation_key, method_name) DO UPDATE SET
                success_count = success_count + 1,
                fail_count = 0,
                last_error = '',
                parameters_json = CASE WHEN excluded.parameters_json != '{}' THEN excluded.parameters_json ELSE playbooks.parameters_json END,
                updated_at = excluded.updated_at
            """,
            (key, method_name, params_json, now),
        )
        self._conn.commit()

    def record_failure(self, situation_key: str, method_name: str, error: str) -> None:
        key = situation_key.strip().lower()
        now = time.time()
        self._conn.execute(
            """
            INSERT INTO playbooks (situation_key, method_name, parameters_json, taught_by_user, success_count, fail_count, last_error, updated_at)
            VALUES (?, ?, '{}', 0, 0, 1, ?, ?)
            ON CONFLICT(situation_key, method_name) DO UPDATE SET
                fail_count = fail_count + 1,
                last_error = excluded.last_error,
                updated_at = excluded.updated_at
            """,
            (key, method_name, error[:400], now),
        )
        self._conn.commit()

    def learn_from_user_explanation(
        self,
        situation_key: str,
        correct_method: str,
        user_explanation: str,
        wrong_method: str = "",
        correct_parameters: Optional[Mapping[str, Any]] = None,
    ) -> int:
        """
        Registra in modo permanente la spiegazione del Capo:
        - Aggiorna subito il playbook con `taught_by_user=1` e `fail_count=0`.
        - Salva la lezione in `user_lessons` per il futuro consolidamento LoRA in DEEP_SLEEP.
        """
        key = situation_key.strip().lower()
        now = time.time()
        params_json = json.dumps(dict(correct_parameters or {}), ensure_ascii=False)

        self._conn.execute(
            """
            INSERT INTO playbooks (situation_key, method_name, parameters_json, taught_by_user, success_count, fail_count, last_error, updated_at)
            VALUES (?, ?, ?, 1, 1, 0, '', ?)
            ON CONFLICT(situation_key, method_name) DO UPDATE SET
                taught_by_user = 1,
                parameters_json = excluded.parameters_json,
                success_count = success_count + 1,
                fail_count = 0,
                last_error = '',
                updated_at = excluded.updated_at
            """,
            (key, correct_method, params_json, now),
        )
        cur = self._conn.execute(
            """
            INSERT INTO user_lessons (situation_key, wrong_method, user_explanation, correct_method, correct_parameters_json, consolidated_to_lora, created_at)
            VALUES (?, ?, ?, ?, ?, 0, ?)
            """,
            (key, wrong_method, user_explanation.strip(), correct_method, params_json, now),
        )
        self._conn.commit()
        return int(cur.lastrowid or 0)

    def get_unconsolidated_lessons(self, limit: int = 50) -> List[PendingLoRALesson]:
        """Restituisce le lezioni non ancora consolidate nei pesi LoRA."""
        rows = self._conn.execute(
            "SELECT * FROM user_lessons WHERE consolidated_to_lora = 0 ORDER BY id ASC LIMIT ?",
            (limit,),
        ).fetchall()
        return [
            PendingLoRALesson(
                lesson_id=int(r["id"]),
                situation_key=str(r["situation_key"]),
                wrong_method=str(r["wrong_method"]),
                user_explanation=str(r["user_explanation"]),
                correct_method=str(r["correct_method"]),
                correct_parameters=json.loads(r["correct_parameters_json"] or "{}"),
            )
            for r in rows
        ]

    def mark_lessons_consolidated(self, lesson_ids: Sequence[int]) -> None:
        if not lesson_ids:
            return
        placeholders = ",".join("?" for _ in lesson_ids)
        self._conn.execute(
            f"UPDATE user_lessons SET consolidated_to_lora = 1 WHERE id IN ({placeholders})",
            tuple(lesson_ids),
        )
        self._conn.commit()
