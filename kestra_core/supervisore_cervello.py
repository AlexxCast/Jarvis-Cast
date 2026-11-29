"""
supervisore_cervello.py — Tiene acceso il Cervello Unico (brain_server) e ne scrive il log su E:.

Perché (diagnosi 27/11/2026): il brain_server girava con pythonw senza log; alle 16:49 si è spento in silenzio
e niente l'ha riacceso fino alle 19:55. In quelle tre ore Kestra rispondeva solo con i modelli cloud.

Cosa fa:
- avvia `python -m kestra_core.brain_server <argomenti>` come processo figlio;
- scrive tutto quello che stampa (anche gli errori e i crash) in E:\\kestra_data\\logs\\cervello.log
  (mai su C:, il disco è quasi pieno), ruotando il file sopra i 5 MB;
- se il cervello si spegne lo riavvia: subito la prima volta, poi aspettando 10 s, 20 s, 40 s… fino a 5 minuti,
  e torna ad aspettare poco quando è rimasto acceso più di 10 minuti.

Uso (lo fa da solo avvia_cervello_silenzioso.vbs):
    pythonw -m kestra_core.supervisore_cervello --mode vision
"""

from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys
import time
from typing import Callable, List, Optional

LOG_DIR = Path(os.environ.get("KESTRA_LOG_DIR", r"E:\kestra_data\logs"))
MAX_LOG_BYTES = 5 * 1024 * 1024
STABLE_S = 600.0
MAX_WAIT_S = 300.0
# Durante l'addestramento LoRA la scheda video serve tutta a lui. Diagnosi 28/11: il .bat spegneva il cervello,
# il supervisore lo riaccendeva subito, il modello si caricava sulla GPU insieme all'addestramento e si spegneva
# dopo ~5 minuti (codice -1), in giro. Finché c'è il lucchetto il supervisore aspetta invece di riaccenderlo.
TRAIN_LOCK = Path(os.environ.get("KESTRA_TRAIN_LOCK", r"E:\kestra_data\addestramento.lock"))
TRAIN_LOCK_MAX_AGE_S = 3 * 3600.0
TRAIN_POLL_S = 30.0


def training_running(lock: Path = TRAIN_LOCK, now: Optional[float] = None) -> bool:
    """True se c'è un addestramento in corso (lucchetto recente: uno vecchio di ore è rimasto da un crash)."""
    try:
        age = (time.time() if now is None else now) - lock.stat().st_mtime
    except OSError:
        return False
    return age < TRAIN_LOCK_MAX_AGE_S


def next_wait(prev_wait: float, ran_for_s: float) -> float:
    """Attesa prima del prossimo riavvio: corta se era rimasto acceso a lungo, altrimenti raddoppia."""
    if ran_for_s >= STABLE_S:
        return 0.0
    return min(MAX_WAIT_S, max(10.0, prev_wait * 2))


def rotate(log_path: Path) -> None:
    try:
        if log_path.exists() and log_path.stat().st_size > MAX_LOG_BYTES:
            old = log_path.with_suffix(".1.log")
            if old.exists():
                old.unlink()
            log_path.rename(old)
    except OSError:
        pass


def brain_command(args: List[str]) -> List[str]:
    exe = sys.executable
    # pythonw non ha console: per il figlio va bene lo stesso, l'output finisce nel file di log.
    return [exe, "-u", "-m", "kestra_core.brain_server", *args]


def run_forever(
    args: List[str],
    log_dir: Path = LOG_DIR,
    spawn: Callable[..., "subprocess.Popen"] = subprocess.Popen,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.time,
    max_runs: Optional[int] = None,
    is_training: Callable[[], bool] = training_running,
) -> int:
    log_dir.mkdir(parents=True, exist_ok=True)
    log_path = log_dir / "cervello.log"
    repo = Path(__file__).resolve().parent.parent
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    wait = 0.0
    runs = 0
    while max_runs is None or runs < max_runs:
        rotate(log_path)
        if is_training():
            with open(log_path, "a", encoding="utf-8", errors="replace") as log:
                log.write(f"=== {time.strftime('%Y-%m-%d %H:%M:%S')} addestramento in corso: il cervello aspetta ===\n")
            while is_training():
                sleep(TRAIN_POLL_S)
            wait = 0.0
        started = clock()
        with open(log_path, "a", encoding="utf-8", errors="replace") as log:
            log.write(f"\n=== {time.strftime('%Y-%m-%d %H:%M:%S')} avvio cervello: {' '.join(args)} ===\n")
            log.flush()
            env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUNBUFFERED="1")
            proc = spawn(brain_command(args), cwd=str(repo), stdout=log, stderr=subprocess.STDOUT, env=env, creationflags=flags)
            code = proc.wait()
            ran = clock() - started
            log.write(f"=== {time.strftime('%Y-%m-%d %H:%M:%S')} cervello spento (codice {code}) dopo {int(ran)} s ===\n")
        runs += 1
        wait = next_wait(wait, ran)
        if wait:
            sleep(wait)
    return 0


def main() -> int:
    return run_forever(sys.argv[1:] or ["--mode", "vision"])


if __name__ == "__main__":
    raise SystemExit(main())
