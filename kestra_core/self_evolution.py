"""
self_evolution.py — Autoconsapevolezza Operativa, Osservatore Contesto e Auto-Evoluzione del Codice.

Funzionalità:
1. ContextWatcher: osserva segnali di contesto (es. finestra OS che non si adatta allo
   schermo, errori ripetuti nei log, azioni richieste non ancora supportate) senza che
   l'utente debba segnalarli esplicitamente.
2. Proposta proattiva (strictly text-only, TTS = MUTE): formula una diagnosi chiara
   ("Ho notato X in `desktop/kestra_finestre.py`: è questo il problema? Se confermi
   te lo sistemo subito").
3. SelfEvolutionEngine: una volta approvata dal Capo, NON modifica mai `main`.
   Lavora su un branch dedicato `kestra/autofix-<id>`, applica la patch generata da un
   coder agent (locale o cloud specialista), esegue i test automatici e fa rollback
   automatico se i test falliscono.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import subprocess
import time
from typing import Awaitable, Callable, Dict, List, Optional, Protocol, Sequence


@dataclass(frozen=True)
class ContextObservation:
    """Evento osservato nell'ambiente OS / Jarvis-Cast."""

    category: str          # es. "window_layout", "log_error", "missing_feature", "process_hang"
    summary: str
    suspected_file: str = ""
    severity: float = 0.5  # [0.0, 1.0]
    timestamp_s: float = field(default_factory=time.time)


@dataclass(frozen=True)
class FixProposal:
    """Proposta proattiva di intervento sul codice da sottoporre al Capo."""

    proposal_id: str
    problem_summary: str
    suspected_file: str
    user_prompt_text: str
    created_at_s: float = field(default_factory=time.time)


@dataclass(frozen=True)
class PatchBundle:
    """Patch proposta dal coder agent per risolvere la FixProposal."""

    target_file: str
    search_text: str
    replace_text: str
    explanation: str


@dataclass(frozen=True)
class EvolutionResult:
    """Esito verificabile e trasparente di un tentativo di auto-evoluzione."""

    proposal_id: str
    branch_name: str
    applied: bool
    tests_passed: bool
    rolled_back: bool
    summary: str


class CodeEvolutionBackend(Protocol):
    """Interfaccia verso un modello coding specialista (locale o cloud) che genera la patch."""

    async def generate_patch(self, proposal: FixProposal, file_content: str) -> Optional[PatchBundle]:
        ...


class ContextWatcher:
    """
    Osservatore leggero di anomalie di contesto.
    Quando nota ripetizioni o un'anomalia ad alta severità, genera una `FixProposal`
    proattiva da mostrare sul canale testuale (HUD).
    """

    def __init__(self, repeat_threshold: int = 2, cooldown_s: float = 180.0) -> None:
        self._repeat_threshold = max(1, repeat_threshold)
        self._cooldown_s = cooldown_s
        self._observations: Dict[str, List[ContextObservation]] = {}
        self._last_proposed_at: Dict[str, float] = {}
        self._counter = 0

    def observe(self, obs: ContextObservation) -> Optional[FixProposal]:
        """Registra un'osservazione e, se rileva un problema reale, emette una FixProposal."""
        key = f"{obs.category}:{obs.suspected_file or obs.summary[:40]}".lower()
        bucket = self._observations.setdefault(key, [])
        bucket.append(obs)

        now = obs.timestamp_s
        last_prop = self._last_proposed_at.get(key, 0.0)
        if (now - last_prop) < self._cooldown_s:
            return None

        if obs.severity >= 0.8 or len(bucket) >= self._repeat_threshold:
            self._counter += 1
            self._last_proposed_at[key] = now
            self._observations[key] = []
            pid = f"fix-{self._counter}-{int(now)}"
            file_hint = f" (probabilmente in `{obs.suspected_file}`)" if obs.suspected_file else ""
            prompt_text = (
                f"Ho notato un problema ricorrente: {obs.summary}{file_hint}. "
                "È questo che stai cercando di fare? Se confermi preparo il fix su un branch dedicato "
                "e lo verifico con i test."
            )
            return FixProposal(
                proposal_id=pid,
                problem_summary=obs.summary,
                suspected_file=obs.suspected_file,
                user_prompt_text=prompt_text,
                created_at_s=now,
            )
        return None


class SelfEvolutionEngine:
    """
    Esecutore sicuro di auto-riparazione/miglioramento del codice.
    Rispetta le regole di Jarvis-Cast:
    - mai commit diretti su `main`;
    - test automatici obbligatori;
    - rollback immediato se i test falliscono.
    """

    def __init__(
        self,
        repo_root: str,
        coder_backend: CodeEvolutionBackend,
        test_command: Sequence[str] = ("python", "-m", "unittest", "discover", "-s", "kestra_core", "-p", "test_*.py"),
        dry_run: bool = False,
    ) -> None:
        self.repo_root = repo_root
        self.coder_backend = coder_backend
        self.test_command = list(test_command)
        self.dry_run = dry_run
        self._pending_proposals: Dict[str, FixProposal] = {}

    def register_proposal(self, proposal: FixProposal) -> None:
        self._pending_proposals[proposal.proposal_id] = proposal

    def get_pending_proposal(self, proposal_id: str) -> Optional[FixProposal]:
        return self._pending_proposals.get(proposal_id)

    async def execute_approved_fix(self, proposal_id: str) -> EvolutionResult:
        """Applica una proposta approvata dal Capo su un branch isolato con test obbligatori."""
        proposal = self._pending_proposals.pop(proposal_id, None)
        if proposal is None:
            return EvolutionResult(
                proposal_id=proposal_id,
                branch_name="",
                applied=False,
                tests_passed=False,
                rolled_back=False,
                summary=f"Proposta '{proposal_id}' non trovata.",
            )

        branch_name = f"kestra/autofix-{proposal.proposal_id}"
        if not proposal.suspected_file:
            return EvolutionResult(
                proposal_id=proposal.proposal_id,
                branch_name=branch_name,
                applied=False,
                tests_passed=False,
                rolled_back=False,
                summary="Nessun file target individuato per la patch automatica.",
            )

        from pathlib import Path

        target_path = Path(self.repo_root) / proposal.suspected_file
        if not target_path.exists():
            return EvolutionResult(
                proposal_id=proposal.proposal_id,
                branch_name=branch_name,
                applied=False,
                tests_passed=False,
                rolled_back=False,
                summary=f"File target non trovato: {proposal.suspected_file}",
            )

        original_content = target_path.read_text(encoding="utf-8")
        patch = await self.coder_backend.generate_patch(proposal, original_content)
        if patch is None or patch.search_text not in original_content:
            return EvolutionResult(
                proposal_id=proposal.proposal_id,
                branch_name=branch_name,
                applied=False,
                tests_passed=False,
                rolled_back=False,
                summary="Il coder agent non ha prodotto una patch applicabile in sicurezza.",
            )

        if self.dry_run:
            return EvolutionResult(
                proposal_id=proposal.proposal_id,
                branch_name=branch_name,
                applied=False,
                tests_passed=True,
                rolled_back=False,
                summary=f"[DRY-RUN] Patch pronta per {patch.target_file}: {patch.explanation}",
            )

        # Crea branch dedicato (mai su main)
        self._run_git(["checkout", "-b", branch_name])

        updated_content = original_content.replace(patch.search_text, patch.replace_text, 1)
        target_path.write_text(updated_content, encoding="utf-8")

        tests_ok = self._run_tests()
        if not tests_ok:
            # Rollback immediato del file modificato se i test falliscono
            target_path.write_text(original_content, encoding="utf-8")
            return EvolutionResult(
                proposal_id=proposal.proposal_id,
                branch_name=branch_name,
                applied=False,
                tests_passed=False,
                rolled_back=True,
                summary="Patch scartata automaticamente: i test non sono passati (rollback eseguito).",
            )

        return EvolutionResult(
            proposal_id=proposal.proposal_id,
            branch_name=branch_name,
            applied=True,
            tests_passed=True,
            rolled_back=False,
            summary=f"Fix applicato e verificato con test verdi sul branch `{branch_name}`: {patch.explanation}",
        )

    def _run_git(self, args: Sequence[str]) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["git", *args],
            cwd=self.repo_root,
            capture_output=True,
            text=True,
            check=False,
        )

    def _run_tests(self) -> bool:
        res = subprocess.run(
            self.test_command,
            cwd=self.repo_root,
            capture_output=True,
            text=True,
            check=False,
        )
        return res.returncode == 0
