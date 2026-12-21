#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Occhio di Kestra in rete: la telecamera dello XIAO ESP32S3 Sense (firmware in hardware/kestra_occhio/).

Alessio, 21/12/2026: sul PC fisso (Ghideon, senza webcam) l'occhio di Kestra è lo XIAO: lo riconosce in volto e
registra da lì. Il portatile usa la sua webcam per le mani, il telefono serve per le foto.

- `os_camera` in config: un numero = webcam del PC (come prima); "occhio" = sempre lo XIAO.
- Con un numero, se il PC non ha nessuna webcam, Kestra prova da sola lo XIAO (se risponde): così su Ghideon
  basta accenderlo, e sul portatile non cambia niente.
- `os_occhio`: indirizzo del flusso (predefinito http://kestra-occhio.local:81/stream). Se il firmware ha una
  chiave, va nell'indirizzo: ...:81/stream?k=CHIAVE.

Microfono (stessa scheda, porta 82, PCM 16 bit 16 kHz mono come vuole kestra_ascolto):
- `listen_device` in config: "occhio" = sempre il microfono dello XIAO; vuoto = microfono del PC, e se il PC non ne ha
  nessuno Kestra prova da sola lo XIAO. L'indirizzo si ricava da `os_occhio` (stessa chiave), o `os_occhio_mic`.

Il flusso è MJPEG (una foto dopo l'altra). Un filo lo legge di continuo e tiene solo l'ultima foto: chi la chiede
prende sempre quella di adesso, mai una vecchia in coda. Se la rete cade si ricollega da solo.
Le immagini restano sul PC: arrivano dalla rete di casa e non vanno da nessun'altra parte.
"""

import socket
import threading
import time
import urllib.parse
import urllib.request

OCCHIO_URL = "http://kestra-occhio.local:81/stream"
MIC_FRAME_BYTES = 960  # 480 campioni int16 = 30 ms a 16 kHz, come kestra_ascolto.FRAME
NOMI_OCCHIO = ("occhio", "xiao", "esp", "esp32")


def source_from(cfg: dict):
    """Da config a sorgente: int (webcam del PC) oppure indirizzo http dello XIAO."""
    cam = cfg.get("os_camera", 0)
    url = str(cfg.get("os_occhio") or OCCHIO_URL).strip()
    if isinstance(cam, str):
        c = cam.strip()
        if c.lower() in NOMI_OCCHIO:
            return url
        if c.lower().startswith(("http://", "https://")):
            return c
        try:
            return int(c or 0)
        except ValueError:
            return 0
    try:
        return int(cam or 0)
    except (TypeError, ValueError):
        return 0


def is_network(src) -> bool:
    return isinstance(src, str) and src.lower().startswith(("http://", "https://"))


def reachable(url: str, timeout: float = 1.5) -> bool:
    """Lo XIAO risponde? Solo nome + porta, senza scaricare immagini (veloce, per la scelta automatica)."""
    try:
        u = urllib.parse.urlparse(url)
        port = u.port or (443 if u.scheme == "https" else 80)
        with socket.create_connection((u.hostname, port), timeout=timeout):
            return True
    except Exception:
        return False


def split_parts(buf: bytes):
    """Toglie dal buffer le foto JPEG complete del flusso multipart. → (lista di jpeg, resto del buffer).

    Usa Content-Length quando c'è; se manca, cerca l'inizio (FFD8) e la fine (FFD9) della foto."""
    out = []
    while True:
        head_end = buf.find(b"\r\n\r\n")
        soi = buf.find(b"\xff\xd8")
        if head_end != -1 and (soi == -1 or head_end < soi):
            head = buf[:head_end].decode("latin-1", "replace").lower()
            length = None
            for line in head.split("\r\n"):
                if line.startswith("content-length:"):
                    try:
                        length = int(line.split(":", 1)[1].strip())
                    except ValueError:
                        length = None
            start = head_end + 4
            if length is not None:
                if len(buf) < start + length:
                    return out, buf
                out.append(bytes(buf[start:start + length]))
                buf = buf[start + length:]
                continue
            buf = buf[start:]
            continue
        if soi == -1:
            # niente foto in vista: tengo solo la coda (potrebbe esserci metà intestazione o metà FFD8)
            return out, buf[-4096:] if len(buf) > 4096 else buf
        eoi = buf.find(b"\xff\xd9", soi + 2)
        if eoi == -1:
            return out, buf[soi:]
        out.append(bytes(buf[soi:eoi + 2]))
        buf = buf[eoi + 2:]


class NetCamera:
    """Come cv2.VideoCapture (isOpened, read, set, release), ma per il flusso MJPEG dello XIAO."""

    def __init__(self, url: str, log=print, opener=None, retry_s: float = 3.0):
        self.url = url
        self.log = log
        self.opener = opener or (lambda u: urllib.request.urlopen(u, timeout=5))
        self.retry_s = retry_s
        self.status = "occhio in collegamento"
        self.frames = 0
        self._jpeg = None
        self._jpeg_at = 0.0
        self._served = 0.0
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True, name="kestra-occhio")
        self._thread.start()

    # --- come VideoCapture ---
    def isOpened(self) -> bool:  # noqa: N802 (stesso nome di OpenCV)
        return not self._stop.is_set()

    def set(self, *_a) -> bool:
        return False

    def release(self) -> None:
        self._stop.set()

    def latest_jpeg(self, max_age: float = 3.0):
        """Ultima foto (byte JPEG) se è di adesso, se no None."""
        with self._lock:
            if self._jpeg is None or time.time() - self._jpeg_at > max_age:
                return None
            return self._jpeg

    def read(self):
        """(True, fotogramma BGR) con la foto nuova; (False, None) se non è ancora arrivata una foto nuova."""
        with self._lock:
            jpg, at = self._jpeg, self._jpeg_at
        if jpg is None or at <= self._served or time.time() - at > 3.0:
            return False, None
        self._served = at
        import cv2
        import numpy as np
        frame = cv2.imdecode(np.frombuffer(jpg, dtype=np.uint8), cv2.IMREAD_COLOR)
        return (frame is not None), frame

    # --- filo che legge ---
    def _loop(self) -> None:
        wait = self.retry_s
        said = False
        while not self._stop.is_set():
            try:
                with self.opener(self.url) as r:
                    self.status = "accesa"
                    self.log("Occhio di Kestra (XIAO) collegato.")
                    said, wait = False, self.retry_s
                    buf = b""
                    # read1: restituisce quello che è già arrivato. read(n) aspetterebbe n byte, cioè più foto di fila (ritardo)
                    read = getattr(r, "read1", None) or r.read
                    while not self._stop.is_set():
                        chunk = read(16384)
                        if not chunk:
                            break
                        buf += chunk
                        parts, buf = split_parts(buf)
                        if parts:
                            with self._lock:
                                self._jpeg, self._jpeg_at = parts[-1], time.time()
                            self.frames += len(parts)
                        if len(buf) > 2_000_000:  # flusso rovinato: riparto pulito
                            buf = b""
            except Exception as e:
                if not said:
                    self.log(f"Occhio di Kestra (XIAO) non raggiungibile a {self.url}: {e}. Riprovo da solo.")
                    said = True
            if self._stop.is_set():
                break
            self.status = "occhio non raggiungibile"
            self._stop.wait(wait)
            wait = min(wait * 2, 30.0)  # acceso più tardi o rete che va e viene: riprovo sempre più di rado


def mic_url_from(cfg: dict) -> str:
    """Indirizzo del microfono dello XIAO: os_occhio_mic, oppure lo stesso di os_occhio sulla porta 82 (chiave compresa)."""
    if cfg.get("os_occhio_mic"):
        return str(cfg["os_occhio_mic"]).strip()
    u = urllib.parse.urlparse(str(cfg.get("os_occhio") or OCCHIO_URL).strip())
    host = u.hostname or "kestra-occhio.local"
    return urllib.parse.urlunparse((u.scheme or "http", f"{host}:82", "/audio", "", u.query, ""))


def mic_source(cfg: dict, pc_has_mic=lambda: True, is_up=None):
    """Indirizzo del microfono dello XIAO da usare, o None = microfono del PC (come prima)."""
    dev = cfg.get("listen_device")
    url = mic_url_from(cfg)
    if isinstance(dev, str) and dev.strip().lower() in NOMI_OCCHIO:
        return url
    if dev not in (None, ""):
        return None  # scelto un microfono del PC
    try:
        has = pc_has_mic()
    except Exception:
        has = True
    if has:
        return None
    return url if (is_up or reachable)(url) else None


class NetMicStream:
    """Come sd.InputStream per kestra_ascolto (with ...: ), ma l'audio arriva dallo XIAO in rete.

    on_audio(frame) riceve pezzi da 480 campioni int16 (30 ms). Se la rete cade si ricollega da solo."""

    def __init__(self, url: str, on_audio, log=print, opener=None, retry_s: float = 3.0):
        self.url, self.on_audio, self.log = url, on_audio, log
        self.opener = opener or (lambda u: urllib.request.urlopen(u, timeout=5))
        self.retry_s = retry_s
        self.status = "spento"
        self._stop = threading.Event()
        self._thread = None

    def __enter__(self):
        self.start()
        return self

    def __exit__(self, *a):
        self.stop()

    def start(self) -> None:
        self._stop.clear()
        self.status = "in collegamento"
        self._thread = threading.Thread(target=self._loop, daemon=True, name="kestra-occhio-mic")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=2)

    def _loop(self) -> None:
        import numpy as np
        wait, said = self.retry_s, False
        while not self._stop.is_set():
            try:
                with self.opener(self.url) as r:
                    self.status = "acceso"
                    self.log("Microfono dell'occhio (XIAO) collegato.")
                    said, wait = False, self.retry_s
                    read = getattr(r, "read1", None) or r.read
                    buf = b""
                    while not self._stop.is_set():
                        chunk = read(4096)
                        if not chunk:
                            break
                        buf += chunk
                        n = len(buf) // MIC_FRAME_BYTES * MIC_FRAME_BYTES
                        for i in range(0, n, MIC_FRAME_BYTES):
                            self.on_audio(np.frombuffer(buf[i:i + MIC_FRAME_BYTES], dtype="<i2").copy())
                        buf = buf[n:]
            except Exception as e:
                if not said:
                    self.log(f"Microfono dell'occhio (XIAO) non raggiungibile a {self.url}: {e}. Riprovo da solo.")
                    said = True
            if self._stop.is_set():
                break
            self.status = "non raggiungibile"
            self._stop.wait(wait)
            wait = min(wait * 2, 30.0)


def open_camera(src, log=print, opener=None):
    """Apre la sorgente: webcam del PC (int) o occhio in rete (indirizzo). Restituisce un oggetto tipo VideoCapture."""
    if is_network(src):
        return NetCamera(src, log=log, opener=opener)
    import os
    import cv2
    return cv2.VideoCapture(src, cv2.CAP_DSHOW) if os.name == "nt" else cv2.VideoCapture(src)
