#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Occhi di Kestra OS: la webcam, le mani e il volto di Alessio. Tutto in locale, gratis, niente foto in rete.

- Mani: MediaPipe Hands (Google, gratuito, gira sul processore). I 21 punti di ogni mano vanno a kestra_gesti.
- Volto: OpenCV con YuNet (trova i volti) e SFace (impronta del volto, 128 numeri). Registrazione: 5 impronte
  del Capo salvate solo su questo PC (kestra_os_volto.json). Il confronto usa la somiglianza coseno: sopra 0,40
  è lui (soglia consigliata da OpenCV per SFace 0,363, un po' più severa per sicurezza).
- I modelli si scaricano una volta in desktop/modelli_os/ (circa 40 MB).
- Senza webcam, o senza librerie, Kestra OS funziona lo stesso: solo senza mani e volto.
La webcam si legge a 640x360 e le mani ogni fotogramma (~25 al secondo); il volto una volta al secondo,
perché basta e così il processore resta libero.
"""

import json
import os
import threading
import time
import urllib.request
from pathlib import Path

DIR = Path(__file__).resolve().parent
MODELS = DIR / "modelli_os"
FACE_DB = DIR / "kestra_os_volto.json"
ZOO = "opencv/opencv_zoo/main/models/"
URLS = {  # più indirizzi: se uno non risponde si prova il successivo
    "yunet": ["https://media.githubusercontent.com/media/" + ZOO + "face_detection_yunet/face_detection_yunet_2023mar.onnx",
              "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"],
    "sface": ["https://media.githubusercontent.com/media/" + ZOO + "face_recognition_sface/face_recognition_sface_2021dec.onnx",
              "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx"],
    "hand": ["https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task"],
}
FILES = {"yunet": "face_detection_yunet_2023mar.onnx", "sface": "face_recognition_sface_2021dec.onnx", "hand": "hand_landmarker.task"}
OWNER_MIN = 0.40
# MediaPipe dice "Right"/"Left" pensando a un'immagine NON specchiata; noi specchiamo il fotogramma prima, quindi le
# etichette arrivano scambiate (Alessio, 24/11/2026: "devi invertire mano destra e mano sinistra").
SWAP = {"Left": "Right", "Right": "Left"}


def missing_dependencies() -> list:
    miss = []
    for mod, pkg in (("cv2", "opencv-python"), ("mediapipe", "mediapipe"), ("numpy", "numpy")):
        try:
            __import__(mod)
        except Exception:
            miss.append(pkg)
    return miss


def model(name: str, log=print) -> str:
    MODELS.mkdir(exist_ok=True)
    p = MODELS / FILES[name]
    if not p.exists() or p.stat().st_size < 1000:
        log(f"Scarico il modello {FILES[name]} (una volta sola)...")
        tmp = p.with_suffix(".part")
        err = None
        for url in URLS[name]:
            try:
                urllib.request.urlretrieve(url, tmp)
                if tmp.stat().st_size > 1000:
                    os.replace(tmp, p)
                    break
            except Exception as e:
                err = e
        else:
            raise RuntimeError(f"modello {FILES[name]} non scaricato: {err}")
    return str(p)


def cosine(a, b) -> float:
    import numpy as np
    a, b = np.asarray(a, dtype="float32").ravel(), np.asarray(b, dtype="float32").ravel()
    n = float(np.linalg.norm(a) * np.linalg.norm(b))
    return float(a @ b) / n if n else 0.0


def owner_score(feat, prints: list) -> float:
    """Somiglianza col Capo: la migliore fra le impronte registrate."""
    return max((cosine(feat, p) for p in prints), default=0.0)


def load_prints() -> list:
    try:
        return json.loads(FACE_DB.read_text(encoding="utf-8")).get("prints", [])
    except Exception:
        return []


class _Hands:
    """MediaPipe: prima l'API classica (mp.solutions, nessun download), se manca l'API Tasks col modello."""

    def __init__(self, log):
        import mediapipe as mp
        self.mp = mp
        self.kind = None
        try:
            self.h = mp.solutions.hands.Hands(max_num_hands=2, model_complexity=0,
                                              min_detection_confidence=0.6, min_tracking_confidence=0.5)
            self.kind = "solutions"
        except Exception:
            from mediapipe.tasks.python import vision
            from mediapipe.tasks.python.core.base_options import BaseOptions
            opts = vision.HandLandmarkerOptions(base_options=BaseOptions(model_asset_path=model("hand", log)),
                                                running_mode=vision.RunningMode.VIDEO, num_hands=2)
            self.h = vision.HandLandmarker.create_from_options(opts)
            self.kind = "tasks"

    def __call__(self, rgb, t_ms: int) -> list:
        out = []
        if self.kind == "solutions":
            r = self.h.process(rgb)
            for lm, hd in zip(r.multi_hand_landmarks or [], r.multi_handedness or []):
                out.append({"lm": [(p.x, p.y, p.z) for p in lm.landmark], "side": SWAP.get(hd.classification[0].label, hd.classification[0].label)})
        else:
            img = self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb)
            r = self.h.detect_for_video(img, t_ms)
            for lm, hd in zip(r.hand_landmarks or [], r.handedness or []):
                out.append({"lm": [(p.x, p.y, p.z) for p in lm], "side": SWAP.get(hd[0].category_name, hd[0].category_name)})
        return out


class Vision(threading.Thread):
    """on_hands(mani) adattivo (20 fps con mani, ~7 fps a riposo su 320x180), on_face ogni 1-2,5 s."""

    def __init__(self, on_hands, on_face, log=print, camera: int = 0, want_hands: bool = True, want_face: bool = True):
        super().__init__(daemon=True, name="kestra-visione")
        self.on_hands, self.on_face, self.log, self.camera = on_hands, on_face, log, camera
        self.want_hands, self.want_face = bool(want_hands), bool(want_face)
        self.stop_evt = threading.Event()
        self.enroll_left = 0
        self.enroll_prints = []
        self.status = "spenta"
        self.prints = load_prints()
        self.last_frame = None   # ultimo fotogramma (per "mi vedi?": resta sul PC finché Alessio non lo chiede)
        self.preview = None      # preview(jpeg_base64, mani) durante "calibra visione", ~8 al secondo
        self._last_preview = 0.0
        self._last_owner = False

    def enroll(self, n: int = 5) -> None:
        """Le prossime n impronte del volto più grande diventano quelle del Capo."""
        self.enroll_prints, self.enroll_left = [], n

    def stop(self) -> None:
        self.stop_evt.set()

    def run(self) -> None:
        try:
            import cv2
        except Exception:
            self.status = "manca opencv-python"
            return
        cap = cv2.VideoCapture(self.camera, cv2.CAP_DSHOW) if os.name == "nt" else cv2.VideoCapture(self.camera)
        if not cap or not cap.isOpened():
            self.status = "nessuna webcam"
            self.log("Kestra OS: nessuna webcam trovata, niente gesti né volto.")
            return
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 360)
        try:
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)  # niente coda di fotogrammi vecchi: meno ritardo
        except Exception:
            pass
        hands = det = rec = None
        if self.want_hands:
            try:
                hands = _Hands(self.log)
            except Exception as e:
                self.log(f"Kestra OS: mani non disponibili ({e}).")
        if self.want_face:
            try:
                det = cv2.FaceDetectorYN.create(model("yunet", self.log), "", (640, 360), 0.8, 0.3, 5)
                rec = cv2.FaceRecognizerSF.create(model("sface", self.log), "")
            except Exception as e:
                self.log(f"Kestra OS: volto non disponibile ({e}).")
        self.status = "accesa"
        t0, last_face, last_hand_seen = time.time(), 0.0, 0.0
        while not self.stop_evt.is_set():
            t_loop = time.time()
            ok, frame = cap.read()
            if not ok:
                time.sleep(0.08)
                continue
            frame = cv2.flip(frame, 1)  # a specchio: la mano destra va a destra sullo schermo
            self.last_frame = frame
            now = time.time()
            found = []
            if self.want_hands and hands is None:
                try:
                    hands = _Hands(self.log)
                except Exception:
                    self.want_hands = False
            if self.want_hands and hands:
                try:
                    # 320x180 = 4x meno pixel per MediaPipe Hands: stessa precisione, CPU ridotta di ~3x
                    small = cv2.resize(frame, (320, 180), interpolation=cv2.INTER_AREA)
                    rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
                    found = hands(rgb, int((now - t0) * 1000))
                    if found:
                        last_hand_seen = now
                    self.on_hands(found)
                except Exception as e:
                    self.log(f"Kestra OS: errore mani {e}")
                    hands = None
            if self.preview and now - self._last_preview > 0.12:
                self._last_preview = now
                try:
                    self.preview(self.jpeg(frame, 480, 60), found)
                except Exception as e:
                    self.log(f"Kestra OS: anteprima webcam {e}")
            if self.want_face and det is None and rec is None:
                try:
                    det = cv2.FaceDetectorYN.create(model("yunet", self.log), "", (640, 360), 0.8, 0.3, 5)
                    rec = cv2.FaceRecognizerSF.create(model("sface", self.log), "")
                except Exception:
                    self.want_face = False
            face_gap = 2.5 if (self._last_owner and not self.enroll_left) else 1.0
            if self.want_face and det and rec and (now - last_face > face_gap or self.enroll_left):
                last_face = now
                try:
                    self._face(frame, det, rec)
                except Exception as e:
                    self.log(f"Kestra OS: errore volto {e}")
            # Frequenza adattiva: 20 fps quando ci sono mani o calibrazione, ~7 fps a riposo (risparmia ~70% CPU)
            active = bool(self.preview or found or (now - last_hand_seen < 1.5))
            target_dt = 0.05 if active else 0.14
            rem = target_dt - (time.time() - t_loop)
            if rem > 0.004:
                self.stop_evt.wait(rem)
        cap.release()
        self.status = "spenta"

    @staticmethod
    def jpeg(frame, width: int = 640, quality: int = 80) -> str:
        """Fotogramma → JPEG in base64 (rimpicciolito a width)."""
        import base64
        import cv2
        h, w = frame.shape[:2]
        if w > width:
            frame = cv2.resize(frame, (width, int(h * width / w)))
        ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
        return base64.b64encode(buf.tobytes()).decode() if ok else ""

    def snapshot(self) -> str:
        """Foto di adesso (JPEG base64) o "" se la webcam non ha ancora un fotogramma."""
        f = self.last_frame
        return self.jpeg(f, 640, 80) if f is not None else ""

    def _face(self, frame, det, rec) -> None:
        h, w = frame.shape[:2]
        det.setInputSize((w, h))
        _, faces = det.detect(frame)
        faces = [] if faces is None else list(faces)
        info = {"faces": len(faces), "owner": False, "score": 0.0, "enrolled": bool(self.prints)}
        if faces:
            big = max(faces, key=lambda f: f[2] * f[3])
            feat = rec.feature(rec.alignCrop(frame, big))
            if self.enroll_left:
                self.enroll_prints.append(feat.ravel().tolist())
                self.enroll_left -= 1
                info["enrolling"] = self.enroll_left
                if not self.enroll_left:
                    self.prints = self.enroll_prints
                    FACE_DB.write_text(json.dumps({"prints": self.prints, "at": time.time()}), encoding="utf-8")
                    info["enrolled_now"] = True
                    info["enrolled"] = True
                time.sleep(0.25)  # impronte un po' diverse fra loro
            score = owner_score(feat, self.prints)
            info["score"] = round(score, 3)
            info["owner"] = bool(self.prints) and score >= OWNER_MIN
        self._last_owner = bool(info["owner"])
        self.on_face(info)
