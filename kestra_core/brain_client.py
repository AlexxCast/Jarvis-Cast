"""
brain_client.py — Client Unificato con Failover Automatico (RTX 5070 LAN -> Server Cloud 24/7).

Come funziona sui vari dispositivi (portatile, Kestra OS, script):
1. Prova prima il **Cervello Forte Locale** (`http://<IP_RTX_5070>:47850/api/core/chat`)
   con controllo rapido di raggiungibilità (`lan_timeout_s`).
2. Se il PC fisso è spento o sei fuori casa, fa **fallback automatico** verso il
   **Cervello di Riserva su Server** (il Cloudflare Worker di Jarvis-Cast, sempre acceso 24/7)
   senza interrompere l'esperienza.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
from typing import Any, Dict, Optional
import urllib.request

from .system_tools import load_cloud_sync_credentials


@dataclass(frozen=True)
class BrainReply:
    """Risposta unificata indipendente da quale cervello (LAN o Cloud) ha risposto."""

    reply: str
    source: str  # "local_lan_brain" | "cloud_fallback_server" | "offline"
    tts_mute: bool = True
    raw: Dict[str, Any] = None  # type: ignore[assignment]

    def __post_init__(self) -> None:
        if self.raw is None:
            object.__setattr__(self, "raw", {})


class UnifiedBrainClient:
    """Client smart per parlare con Kestra da PC, portatile o script con failover automatico."""

    def __init__(
        self,
        lan_base_url: str = "http://127.0.0.1:47850",
        cloud_base_url: Optional[str] = None,
        token: Optional[str] = None,
        device_id: str = "client_pc",
        lan_timeout_s: float = 15.0,
        cloud_timeout_s: float = 20.0,
    ) -> None:
        env_url, env_tok = load_cloud_sync_credentials()
        self.lan_base_url = lan_base_url.rstrip("/")
        self.cloud_base_url = (cloud_base_url if cloud_base_url is not None else env_url).rstrip("/")
        self.token = token if token is not None else env_tok
        self.device_id = device_id
        self.lan_timeout_s = lan_timeout_s
        self.cloud_timeout_s = cloud_timeout_s

    def is_lan_brain_online(self, timeout_s: float = 1.2) -> bool:
        """Verifica rapida (<1.2s) se il PC fisso con la RTX 5070 è acceso e raggiungibile."""
        try:
            req = urllib.request.Request(f"{self.lan_base_url}/health", headers={"User-Agent": "KestraCore/1.0"}, method="GET")
            with urllib.request.urlopen(req, timeout=timeout_s) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return bool(data.get("ok"))
        except Exception:
            return False

    def ask(self, message: str, image_b64: Optional[str] = None) -> BrainReply:
        """
        Invia il messaggio (e opzionalmente un fotogramma webcam base64) al Cervello Unico LAN.
        Se il PC fisso è spento o irraggiungibile, ripiega automaticamente sul server cloud 24/7.
        """
        # 1. Tentativo sul Cervello Forte Locale (RTX 5070 in LAN)
        if self.is_lan_brain_online():
            try:
                payload: Dict[str, Any] = {"message": message, "device_id": self.device_id}
                if image_b64:
                    payload["image_b64"] = image_b64
                data = self._post_json(f"{self.lan_base_url}/api/core/chat", payload, timeout_s=self.lan_timeout_s)
                return BrainReply(
                    reply=str(data.get("reply") or ""),
                    source="local_lan_brain",
                    tts_mute=True,
                    raw=data,
                )
            except Exception:
                pass

        # 2. Fallback automatico sul Cervello di Riserva su Server (Cloudflare Worker 24/7)
        if self.cloud_base_url:
            try:
                payload = {"message": message, "deviceId": self.device_id}
                data = self._post_json(f"{self.cloud_base_url}/api/chat", payload, timeout_s=self.cloud_timeout_s)
                return BrainReply(
                    reply=str(data.get("reply") or ""),
                    source="cloud_fallback_server",
                    tts_mute=True,
                    raw=data,
                )
            except Exception as exc:
                return BrainReply(
                    reply=f"Cervello LAN spento e server cloud non raggiungibile ({exc}).",
                    source="offline",
                    tts_mute=True,
                )

        return BrainReply(
            reply="Cervello LAN non raggiungibile e nessun server cloud configurato.",
            source="offline",
            tts_mute=True,
        )

    def _post_json(self, url: str, body: Dict[str, Any], timeout_s: float) -> Dict[str, Any]:
        headers = {"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "KestraCore/1.0"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=raw, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data if isinstance(data, dict) else {}
