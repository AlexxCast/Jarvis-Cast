"""
system_tools.py — Sub-Agenti Operativi Deterministici (Windows, Web, Processi, Grafo).

Tutti i tool implementano il protocollo `OperationalTool`:
- esecuzione deterministica e sempre silenziosa (`silent=True`);
- esito verificabile (`executed=True/False`) per il controllo di onestà;
- nessuna credenziale hardcoded: eventuale sync cloud legge solo da
  `desktop/config.local.json` (ignorato da git) o variabili d'ambiente.
"""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import subprocess
from typing import Any, Dict, Mapping, Optional, Tuple
import urllib.parse
import webbrowser

from .knowledge_graph import KnowledgeGraphStore
from .orchestrator import ToolExecutionResult


def load_cloud_sync_credentials(repo_root: Optional[Path] = None) -> Tuple[str, str]:
    """
    Legge URL e token del server Jarvis-Cast da env oppure da `desktop/config.local.json`
    (senza mai esporre o loggare il token).
    """
    url = os.environ.get("JARVIS_SERVER_URL", "").strip().rstrip("/")
    token = os.environ.get("JARVIS_TOKEN", "").strip()
    if url and token:
        return url, token

    root = repo_root or Path(__file__).resolve().parent.parent
    cfg_path = root / "desktop" / "config.local.json"
    if cfg_path.exists():
        try:
            data = json.loads(cfg_path.read_text(encoding="utf-8"))
            url = url or str(data.get("server") or data.get("server_url") or data.get("url") or "").strip().rstrip("/")
            token = token or str(data.get("server_token") or data.get("token") or "").strip()
        except Exception:
            pass
    return url, token


class OpenWindowsAppTool:
    """Apre in modo deterministico e sicuro un'applicazione su Windows."""

    KNOWN_APPS: Dict[str, str] = {
        "chrome": "chrome",
        "google chrome": "chrome",
        "edge": "msedge",
        "blocco note": "notepad.exe",
        "notepad": "notepad.exe",
        "calcolatrice": "calc.exe",
        "calc": "calc.exe",
        "esplora file": "explorer.exe",
        "explorer": "explorer.exe",
        "terminale": "wt.exe",
        "powershell": "powershell.exe",
        "cmd": "cmd.exe",
        "vscode": "code",
        "vs code": "code",
        "visual studio code": "code",
        "steam": "steam://open/main",
        "spotify": "spotify:",
        "impostazioni": "ms-settings:",
    }

    def __init__(self, dry_run: bool = False) -> None:
        self.name = "open_app"
        self.description = "Apre un'applicazione Windows (es. chrome, blocco note, calcolatrice, esplora file, vscode, steam)."
        self.irreversible = False
        self.dry_run = dry_run

    def schema(self) -> Dict[str, Any]:
        return {
            "type": "object",
            "properties": {
                "app_name": {
                    "type": "string",
                    "description": "Nome dell'app da aprire (es. chrome, notepad, calcolatrice, steam).",
                }
            },
            "required": ["app_name"],
        }

    async def execute(self, arguments: Mapping[str, Any], call_id: str) -> ToolExecutionResult:
        raw_name = str(arguments.get("app_name", "")).strip()
        if not raw_name:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=False,
                silent=True,
                exit_code=2,
                error="Parametro 'app_name' mancante.",
            )

        target = self.KNOWN_APPS.get(raw_name.lower(), raw_name)
        if self.dry_run:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=True,
                silent=True,
                output_summary=f"[DRY-RUN] Apertura app '{target}'",
            )

        def _launch() -> None:
            if hasattr(os, "startfile"):
                os.startfile(target)  # type: ignore[attr-defined]
            else:
                subprocess.Popen([target])

        try:
            await asyncio.to_thread(_launch)
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=True,
                silent=True,
                output_summary=f"Applicazione '{raw_name}' avviata ({target}).",
            )
        except Exception as exc:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=False,
                silent=True,
                exit_code=1,
                error=f"Impossibile aprire '{raw_name}': {exc}",
            )


class OpenWebOrSearchTool:
    """Apre una ricerca web/YouTube o un URL HTTPS verificato nel browser."""

    def __init__(self, dry_run: bool = False) -> None:
        self.name = "web_search_or_open"
        self.description = (
            "Cerca su internet o su YouTube oppure apre un indirizzo https:// nel browser. "
            "Usa site='youtube' per cercare/aprire YouTube, oppure site='google' per ricerche web."
        )
        self.irreversible = False
        self.dry_run = dry_run

    def schema(self) -> Dict[str, Any]:
        return {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Testo da cercare (opzionale se si apre solo la home o un URL)."},
                "site": {"type": "string", "enum": ["google", "youtube", "url"], "description": "Destinazione."},
                "url": {"type": "string", "description": "URL completo https:// se site='url'."},
            },
            "required": ["site"],
        }

    async def execute(self, arguments: Mapping[str, Any], call_id: str) -> ToolExecutionResult:
        site = str(arguments.get("site", "google")).strip().lower()
        query = str(arguments.get("query", "")).strip()
        raw_url = str(arguments.get("url", "")).strip()

        if site == "youtube":
            target_url = (
                f"https://www.youtube.com/results?search_query={urllib.parse.quote_plus(query)}"
                if query
                else "https://www.youtube.com"
            )
        elif site == "url":
            if not raw_url.startswith("https://"):
                return ToolExecutionResult(
                    call_id=call_id,
                    tool_name=self.name,
                    executed=False,
                    silent=True,
                    exit_code=2,
                    error="Solo URL sicuri https:// sono consentiti.",
                )
            target_url = raw_url
        else:
            if not query:
                target_url = "https://www.google.com"
            else:
                target_url = f"https://www.google.com/search?q={urllib.parse.quote_plus(query)}"

        if self.dry_run:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=True,
                silent=True,
                output_summary=f"[DRY-RUN] Apertura URL {target_url}",
            )

        try:
            opened = await asyncio.to_thread(webbrowser.open, target_url)
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=bool(opened),
                silent=True,
                output_summary=f"Aperto nel browser: {target_url}",
                error=None if opened else "Il browser non ha confermato l'apertura.",
            )
        except Exception as exc:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=False,
                silent=True,
                exit_code=1,
                error=f"Errore apertura browser: {exc}",
            )


class GraphMemoryTool:
    """
    Dà a Kestra libero accesso in lettura e modifica al proprio Core di Conoscenza
    (`KnowledgeGraphStore` sincronizzato col grafo a nodi di Jarvis-Cast).
    """

    def __init__(self, graph: KnowledgeGraphStore) -> None:
        self.name = "graph_memory"
        self.description = (
            "Legge o aggiorna il grafo di conoscenza personale del Capo "
            "(action: 'search', 'upsert', 'summary')."
        )
        self.irreversible = False
        self._graph = graph

    def schema(self) -> Dict[str, Any]:
        return {
            "type": "object",
            "properties": {
                "action": {"type": "string", "enum": ["search", "upsert", "summary"]},
                "query": {"type": "string", "description": "Parola chiave per action='search'."},
                "node_id": {"type": "string", "description": "ID univoco per action='upsert'."},
                "area": {"type": "string", "description": "Area (identita, preferenze, progetti, dieta, sport...)."},
                "label": {"type": "string", "description": "Titolo breve del nodo."},
                "content": {"type": "string", "description": "Contenuto informativo del nodo."},
            },
            "required": ["action"],
        }

    async def execute(self, arguments: Mapping[str, Any], call_id: str) -> ToolExecutionResult:
        action = str(arguments.get("action", "")).strip().lower()
        if action == "summary":
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=True,
                silent=True,
                output_summary=self._graph.user_identity_summary(max_nodes=12),
            )

        if action == "search":
            query = str(arguments.get("query", "")).strip()
            nodes = self._graph.search_nodes(query, limit=8)
            if not nodes:
                return ToolExecutionResult(
                    call_id=call_id,
                    tool_name=self.name,
                    executed=True,
                    silent=True,
                    output_summary=f"Nessun nodo trovato per '{query}'.",
                )
            lines = [f"- [{n.area}] {n.label}: {n.content}" for n in nodes]
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=True,
                silent=True,
                output_summary="\n".join(lines),
            )

        if action == "upsert":
            label = str(arguments.get("label", "")).strip()
            if not label:
                return ToolExecutionResult(
                    call_id=call_id,
                    tool_name=self.name,
                    executed=False,
                    silent=True,
                    exit_code=2,
                    error="Parametro 'label' obbligatorio per aggiornare il grafo.",
                )
            area = str(arguments.get("area") or "preferenze").strip().lower()
            node_id = str(arguments.get("node_id") or f"{area}:{label.lower().replace(' ', '_')[:32]}")
            content = str(arguments.get("content", "")).strip()
            node = self._graph.upsert_node(
                node_id=node_id,
                area=area,
                label=label,
                content=content,
                reason="kestra_tool_upsert",
            )
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=True,
                silent=True,
                output_summary=f"Nodo salvato nel grafo: [{node.area}] {node.label} ({node.node_id}).",
            )

        return ToolExecutionResult(
            call_id=call_id,
            tool_name=self.name,
            executed=False,
            silent=True,
            exit_code=2,
            error=f"Azione grafo non valida: '{action}'.",
        )


class ProcessWatchdogTool:
    """Controlla se un processo di sistema Windows è attivo (via tasklist, 0 dipendenze)."""

    def __init__(self) -> None:
        self.name = "check_process"
        self.description = "Verifica se un processo Windows (es. chrome.exe, python.exe, Code.exe) è in esecuzione."
        self.irreversible = False

    def schema(self) -> Dict[str, Any]:
        return {
            "type": "object",
            "properties": {
                "process_name": {"type": "string", "description": "Nome eseguibile, es. chrome.exe"},
            },
            "required": ["process_name"],
        }

    async def execute(self, arguments: Mapping[str, Any], call_id: str) -> ToolExecutionResult:
        proc = str(arguments.get("process_name", "")).strip()
        if not proc:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=False,
                silent=True,
                exit_code=2,
                error="Parametro 'process_name' mancante.",
            )

        def _check() -> Tuple[bool, int]:
            res = subprocess.run(
                ["tasklist", "/FI", f"IMAGENAME eq {proc}", "/NH"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            lines = [ln for ln in (res.stdout or "").splitlines() if proc.lower() in ln.lower()]
            return (len(lines) > 0), len(lines)

        try:
            running, count = await asyncio.to_thread(_check)
            summary = (
                f"Il processo '{proc}' è attivo ({count} istanze)."
                if running
                else f"Il processo '{proc}' NON è in esecuzione."
            )
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=True,
                silent=True,
                output_summary=summary,
            )
        except Exception as exc:
            return ToolExecutionResult(
                call_id=call_id,
                tool_name=self.name,
                executed=False,
                silent=True,
                exit_code=1,
                error=f"Errore controllo processo: {exc}",
            )
