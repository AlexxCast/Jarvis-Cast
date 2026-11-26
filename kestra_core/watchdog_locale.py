"""
watchdog_locale.py — Controlli veri per il ciclo di coscienza (prima il controllo diceva sempre "tutto ok").

Controlla, a ogni battito:
- `modello_locale`: il modello è davvero caricato sulla scheda video (solo in modalità gpu/vision);
- `ponte_cloud`: il Worker Cloudflare vede il Cervello acceso tramite il tunnel (`GET /api/local-brain`).
  Se il Worker non ha ancora quella rotta (PR non pubblicata) il controllo viene saltato, non segnato come guasto.

Riparazioni che `AdaptiveMemory` può scegliere da sola:
- `riavvia_tunnel`: se il programma del tunnel non gira lo avvia; se gira ma il Worker non raggiunge il PC
  (indirizzo trycloudflare morto, succede: il 26/11 il primo indirizzo non esisteva) lo spegne insieme a
  cloudflared e lo riavvia, così prende un indirizzo nuovo e lo comunica da solo al Worker.
  Al massimo un riavvio ogni 10 minuti;
- `aspetta_rete`: non fa niente e riprova al prossimo battito (internet giù, Worker lento).
Il modello locale spento non si ripara da solo (ricaricarlo occupa la GPU per minuti): Kestra lo segnala al Capo.
"""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import time
from typing import Callable, List, Optional
import urllib.error
import urllib.request

from .consciousness_loop import ProcessHealthStatus

USER_AGENT = "KestraCore/1.0"
REPO_DIR = Path(__file__).resolve().parent.parent


def cloud_bridge_status(base_url: str, token: str, timeout_s: float = 8.0) -> Optional[bool]:
    """True/False se il Worker vede il Cervello acceso; None se non si può sapere (rotta assente, rete giù)."""
    if not base_url or not token:
        return None
    req = urllib.request.Request(
        base_url.rstrip("/") + "/api/local-brain",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json", "User-Agent": USER_AGENT},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError:
        return None  # 404 = Worker senza la rotta del tunnel: niente da controllare
    except Exception:
        return False  # rete giù o Worker irraggiungibile
    status = data.get("status") if isinstance(data, dict) else None
    if not isinstance(status, dict) or not status.get("configured"):
        return False
    return bool(status.get("up"))


def tunnel_process_running() -> bool:
    """C'è un `kestra_core.tunnel_kestra` acceso su questo PC?"""
    if sys.platform != "win32":
        return False
    try:
        out = subprocess.run(
            [
                "powershell", "-NoProfile", "-Command",
                "(Get-CimInstance Win32_Process -Filter \"Name like 'python%'\" | "
                "Where-Object { $_.CommandLine -like '*kestra_core.tunnel_kestra*' } | Measure-Object).Count",
            ],
            capture_output=True, text=True, timeout=20,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return int((out.stdout or "0").strip() or "0") > 0
    except Exception:
        return True  # nel dubbio non avviarne un secondo


def stop_tunnel_processes() -> bool:
    """Spegne `tunnel_kestra` e il suo cloudflared (solo quelli verso il Cervello, porta 47850)."""
    if sys.platform != "win32":
        return False
    try:
        subprocess.run(
            [
                "powershell", "-NoProfile", "-Command",
                "Get-CimInstance Win32_Process | Where-Object { "
                "$_.CommandLine -like '*kestra_core.tunnel_kestra*' -or "
                "($_.Name -like 'cloudflared*' -and $_.CommandLine -like '*127.0.0.1:47850*') } | "
                "ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
            ],
            capture_output=True, text=True, timeout=30,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return True
    except Exception:
        return False


def start_tunnel_process(python_exe: str = "") -> bool:
    exe = python_exe or sys.executable
    # pythonw al posto di python: nessuna finestra nera.
    if exe.lower().endswith("python.exe"):
        candidate = exe[: -len("python.exe")] + "pythonw.exe"
        if Path(candidate).exists():
            exe = candidate
    try:
        subprocess.Popen(
            [exe, "-m", "kestra_core.tunnel_kestra", "--port", "47850"],
            cwd=str(REPO_DIR),
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return True
    except Exception:
        return False


class LocalWatchdog:
    def __init__(
        self,
        model_ready: Callable[[], bool],
        needs_model: bool,
        cloud_url: str = "",
        cloud_token: str = "",
        bridge_check: Callable[[str, str], Optional[bool]] = cloud_bridge_status,
        tunnel_running: Callable[[], bool] = tunnel_process_running,
        tunnel_start: Callable[[], bool] = start_tunnel_process,
        tunnel_stop: Callable[[], bool] = stop_tunnel_processes,
        clock: Callable[[], float] = time.monotonic,
        restart_gap_s: float = 600.0,
    ) -> None:
        self.model_ready = model_ready
        self.needs_model = needs_model
        self.cloud_url = cloud_url
        self.cloud_token = cloud_token
        self._bridge_check = bridge_check
        self._tunnel_running = tunnel_running
        self._tunnel_start = tunnel_start
        self._tunnel_stop = tunnel_stop
        self._clock = clock
        self.restart_gap_s = restart_gap_s
        self._last_restart: Optional[float] = None
        self.tunnel_restarts = 0
        self.last_report: List[ProcessHealthStatus] = []

    def probe(self) -> List[ProcessHealthStatus]:
        out: List[ProcessHealthStatus] = []
        if self.needs_model:
            ok = bool(self.model_ready())
            out.append(
                ProcessHealthStatus(
                    name="modello_locale",
                    healthy=ok,
                    error="" if ok else "modello non caricato sulla scheda video",
                    available_recovery_methods=(),  # ricaricarlo da sola bloccherebbe la GPU: chiede al Capo
                )
            )
        bridge = self._bridge_check(self.cloud_url, self.cloud_token)
        if bridge is not None:
            out.append(
                ProcessHealthStatus(
                    name="ponte_cloud",
                    healthy=bridge,
                    error="" if bridge else "il Worker non raggiunge il Cervello (tunnel spento o indirizzo vecchio)",
                    available_recovery_methods=("riavvia_tunnel", "aspetta_rete"),
                )
            )
        self.last_report = out
        return out

    def recover(self, name: str, method: str) -> bool:
        if name == "ponte_cloud" and method == "riavvia_tunnel":
            now = self._clock()
            if self._last_restart is not None and now - self._last_restart < self.restart_gap_s:
                # Appena riavviato: il nuovo indirizzo ha bisogno di qualche minuto. Non è un fallimento,
                # così AdaptiveMemory non smette mai di usare questo metodo.
                return True
            if self._tunnel_running():
                self._tunnel_stop()  # gira ma il suo indirizzo è morto: si ricomincia da capo
                time.sleep(2)
            self._last_restart = now
            ok = self._tunnel_start()
            if ok:
                self.tunnel_restarts += 1
            return ok
        if method == "aspetta_rete":
            return bool(self._bridge_check(self.cloud_url, self.cloud_token))
        return False

    def as_dict(self) -> List[dict]:
        return [{"nome": s.name, "ok": s.healthy, "errore": s.error} for s in self.last_report]
