"""
tunnel_kestra.py — Tunnel Cloudflare gratuito verso il Cervello Unico, con indirizzo comunicato da solo.

Il tunnel rapido (`cloudflared tunnel --url ...`) non chiede account né dominio, ma cambia indirizzo
(https://<parole>.trycloudflare.com) a ogni avvio. Questo script:
1. avvia cloudflared verso http://127.0.0.1:47850 (il brain_server);
2. legge l'indirizzo nuovo dall'output;
3. lo manda al Worker (POST /api/local-brain con il token di desktop/config.local.json);
4. se cloudflared si chiude, lo riavvia e ricomunica l'indirizzo; ogni 6 ore lo riconferma.

Così non serve più copiare l'URL nei Secrets di Cloudflare: dal Worker in poi risponde SOLO il modello
locale finché il PC è acceso (regola di Alessio, 26/11/2026).

Uso:  python -m kestra_core.tunnel_kestra            (porta di default 47850)
      python -m kestra_core.tunnel_kestra --port 47850 --cloudflared "C:\\Program Files\\cloudflared\\cloudflared.exe"
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
import time
from typing import Callable, Optional
import urllib.error
import urllib.request

from .system_tools import load_cloud_sync_credentials

URL_RE = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com", re.IGNORECASE)
REFRESH_S = 6 * 3600


def find_tunnel_url(line: str) -> Optional[str]:
    m = URL_RE.search(line or "")
    # "api.trycloudflare.com" compare nei messaggi di errore: non è il nostro tunnel.
    if m and not m.group(0).lower().startswith("https://api."):
        return m.group(0)
    return None


def register_url(server_url: str, token: str, tunnel_url: str, timeout_s: float = 20.0) -> dict:
    req = urllib.request.Request(
        server_url.rstrip("/") + "/api/local-brain",
        data=json.dumps({"url": tunnel_url}).encode("utf-8"),
        method="POST",
    )
    req.add_header("Content-Type", "application/json")
    # Cloudflare risponde 403 alle richieste Python-urllib senza User-Agent (verificato dal PC il 26/11).
    req.add_header("User-Agent", "KestraCore/1.0")
    req.add_header("Authorization", f"Bearer {token}")
    # Senza User-Agent Cloudflare risponde 403 a Python-urllib e l'indirizzo non arriva mai al Worker.
    req.add_header("User-Agent", "KestraCore/1.0")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            return json.loads(resp.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        return {"ok": False, "error": f"HTTP {exc.code}"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def register_with_retry(server_url: str, token: str, tunnel_url: str, log: Callable[[str], None] = print) -> bool:
    # Il tunnel appena nato impiega qualche secondo a rispondere: si riprova con attese crescenti.
    for wait in (3, 5, 10, 20, 40):
        time.sleep(wait)
        res = register_url(server_url, token, tunnel_url)
        if res.get("ok"):
            log(f"[OK] Worker aggiornato: {tunnel_url} (server locale {'ACCESO' if res.get('up') else 'non ancora pronto'})")
            return True
        log(f"[..] Worker non aggiornato ({res.get('error')}), riprovo...")
    return False


def run(port: int, cloudflared: str, log: Callable[[str], None] = print) -> None:
    server_url, token = load_cloud_sync_credentials()
    if not server_url or not token:
        log("[ERRORE] Manca server/token in desktop/config.local.json (o JARVIS_SERVER_URL/JARVIS_TOKEN).")
        sys.exit(1)
    while True:
        log(f"Avvio tunnel verso http://127.0.0.1:{port} ...")
        proc = subprocess.Popen(
            [cloudflared, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{port}"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            # Avviato da pythonw all'accensione: nessuna finestra nera di cloudflared.
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        current: Optional[str] = None
        assert proc.stdout is not None
        for line in proc.stdout:
            url = find_tunnel_url(line)
            if url and url != current:
                current = url
                log(f"Tunnel pronto: {url}")
                threading.Thread(target=register_with_retry, args=(server_url, token, url, log), daemon=True).start()

                def _refresh(u: str = url) -> None:
                    while proc.poll() is None and current == u:
                        time.sleep(REFRESH_S)
                        if proc.poll() is None:
                            register_url(server_url, token, u)

                threading.Thread(target=_refresh, daemon=True).start()
        proc.wait()
        log("[!] cloudflared si è chiuso: lo riavvio tra 10 secondi.")
        time.sleep(10)


def main() -> None:
    parser = argparse.ArgumentParser(description="Tunnel Cloudflare verso il Cervello Unico con indirizzo automatico")
    parser.add_argument("--port", type=int, default=47850)
    parser.add_argument("--cloudflared", default="", help="Percorso di cloudflared.exe (default: dal PATH)")
    args = parser.parse_args()
    exe = args.cloudflared or shutil.which("cloudflared") or next(
        (p for p in (
            r"C:\Program Files (x86)\cloudflared\cloudflared.exe",
            r"C:\Program Files\cloudflared\cloudflared.exe",
        ) if Path(p).exists()),
        "",
    )
    if not exe:
        print("[ERRORE] cloudflared non trovato. Installa con: winget install --id Cloudflare.cloudflared -e")
        sys.exit(1)
    try:
        run(args.port, exe)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
