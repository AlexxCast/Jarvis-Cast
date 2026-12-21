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


HAND_RETRY_S = 10.0   # se MediaPipe non parte si riprova ogni 10 s (prima: mani spente per sempre, in silenzio)


def hands_size(calibrating: bool, misses: int) -> tuple:
    """Grandezza del fotogramma per MediaPipe. 320x180 basta quando la mano è vicina e già agganciata, ma una mano
    lontana o in controluce diventa una macchia di 30 pixel e il modello dei punti non la conferma (debug del
    portatile 26/11: "non mi vede"). In calibrazione, o dopo un secondo senza mani, si usa il fotogramma intero."""
    if calibrating or misses >= 20:
        return (640, 360)
    return (480, 270) if misses >= 7 else (320, 180)


# Mani solo se il Capo guarda lo schermo (debug PC 26/11 sera: "se non sto guardando in camera o allo schermo, e guardo
# da un'altra parte, non deve prendere il movimento della mano"). YuNet dà occhi, naso e bocca: il naso lontano dal
# centro degli occhi = testa girata; il naso troppo vicino agli occhi o alla bocca = testa alzata o abbassata.
LOOK_EVERY_S = 0.25   # controllo dello sguardo mentre ci sono mani (YuNet su 640x360: pochi millisecondi)
# Debug PC 27/11: 19 "Mani in pausa" in 7 minuti, ma rianalizzando la webcam il Capo guardava lo schermo in 417 foto
# su 422. Il controllo partiva solo DOPO il primo fotogramma con la mano (che quindi trovava lo sguardo vecchio e
# fermava i gesti) e un'occhiata o la mano davanti al viso bastavano a interrompere: ora si controlla sempre e si
# tollera di più.
LOOK_GRACE_S = 1.5    # guardando via per meno di così le mani continuano (un'occhiata non interrompe una presa)
LOOK_NO_FACE_S = 60.0 # se la webcam non trova MAI un volto da un minuto (luce, angolo) il controllo si sospende
YAW_MAX, PITCH_MIN, PITCH_MAX = 0.38, 0.18, 0.88


def facing(face) -> bool:
    """Una riga di YuNet [x, y, w, h, occhio dx (x, y), occhio sx (x, y), naso (x, y), bocca dx, bocca sx, punteggio]:
    True se la faccia guarda verso la webcam/lo schermo."""
    try:
        rex, rey, lex, ley, nx, ny, rmx, rmy, lmx, lmy = (float(v) for v in list(face)[4:14])
    except Exception:
        return False
    ex, ey = (rex + lex) / 2, (rey + ley) / 2
    eye = max(1.0, abs(lex - rex))
    yaw = (nx - ex) / eye
    mouth_y = (rmy + lmy) / 2
    span = mouth_y - ey
    if span <= 1:
        return False
    pitch = (ny - ey) / span
    return abs(yaw) <= YAW_MAX and PITCH_MIN <= pitch <= PITCH_MAX


def gaze_point(faces, width: int, height: int):
    """Dove sei nel fotogramma (già a specchio): centro del volto più grande, 0..1. None se non c'è nessuno.
    Serve agli occhi del busto di Kestra nell'app, che così guardano verso di te."""
    faces = [] if faces is None else list(faces)
    if not faces or width <= 0 or height <= 0:
        return None
    big = max(faces, key=lambda f: float(f[2]) * float(f[3]))
    x, y, w, h = (float(v) for v in list(big)[:4])
    return {"x": round(min(1.0, max(0.0, (x + w / 2) / width)), 3), "y": round(min(1.0, max(0.0, (y + h * 0.4) / height)), 3)}


def attention_allows(now: float, checked: float, looked: float, face_seen: float) -> bool:
    """Le mani comandano? checked = ultimo controllo, looked = ultima volta che guardava, face_seen = ultimo volto visto."""
    if not checked:
        return True                          # controllo mai fatto (niente modello del volto): come prima
    if now - face_seen > LOOK_NO_FACE_S:
        return True                          # qui la webcam non vede volti: non si blocca tutto per questo
    return now - looked <= LOOK_GRACE_S


class _Hands:
    """MediaPipe: prima l'API classica (mp.solutions, nessun download), se manca l'API Tasks col modello."""

    def __init__(self, log):
        import mediapipe as mp
        self.mp = mp
        self.kind = None
        try:
            # 0,5 (era 0,6): debug del portatile 26/11, mano in controluce davanti a un muro chiaro mai vista
            self.h = mp.solutions.hands.Hands(max_num_hands=2, model_complexity=0,
                                              min_detection_confidence=0.5, min_tracking_confidence=0.5)
            self.kind = "solutions"
        except Exception:
            from mediapipe.tasks.python import vision
            from mediapipe.tasks.python.core.base_options import BaseOptions
            opts = vision.HandLandmarkerOptions(base_options=BaseOptions(model_asset_path=model("hand", log)),
                                                running_mode=vision.RunningMode.VIDEO, num_hands=2,
                                                min_hand_detection_confidence=0.5, min_hand_presence_confidence=0.5,
                                                min_tracking_confidence=0.5)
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


def idle_frame_interval(active: bool, misses: int) -> float:
    """Intervallo tra fotogrammi della webcam (s): 20 fps con mani, ~7 fps appena sparite, ~4 fps a riposo profondo."""
    if active:
        return 0.05
    return 0.25 if int(misses or 0) >= 40 else 0.14


class Vision(threading.Thread):
    """on_hands(mani) adattivo (20 fps con mani, 7→4 fps a riposo su 320x180), on_face ogni 1-2,5 s."""

    def __init__(self, on_hands, on_face, log=print, camera=0, want_hands: bool = True, want_face: bool = True,
                 occhio: str = ""):
        super().__init__(daemon=True, name="kestra-visione")
        # camera: numero = webcam del PC; indirizzo http = occhio XIAO in rete (kestra_occhio)
        self.on_hands, self.on_face, self.log, self.camera = on_hands, on_face, log, camera
        self.occhio = occhio      # occhio XIAO da provare se il PC non ha webcam ("" = non provare)
        self.source = "spenta"    # "webcam" | "occhio": da dove arrivano le immagini adesso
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
        self._misses = 0          # fotogrammi di fila senza mani (decide la grandezza per MediaPipe)
        self.hands_status = "spente" if not self.want_hands else "in avvio"
        self.light = None         # luminosità media del fotogramma 0-255 (calibrazione: "poca luce")
        self.look_checked = 0.0   # sguardo: ultimo controllo, ultima volta che guardava lo schermo, ultimo volto visto
        self.look_ok = 0.0
        self.face_seen = 0.0
        self.on_gaze = None       # on_gaze({x, y} | None): dove sei, ~4 volte al secondo (occhi del busto di Kestra)
        self.desktop_visible = True

    def set_desktop_visible(self, visible: bool) -> None:
        """Quando una finestra massimizzata copre il desktop, salta il calcolo dello sguardo per gli occhi del busto."""
        self.desktop_visible = bool(visible)

    def looking(self, now: float = None) -> bool:
        return attention_allows(time.time() if now is None else now, self.look_checked, self.look_ok, self.face_seen)

    def _look_and_gaze(self, frame, det, now: float) -> None:
        """Una sola inferenza YuNet a 320x180 aggiorna sia l'attenzione per le mani sia lo sguardo del busto (~70% CPU in meno)."""
        import cv2
        h, w = frame.shape[:2]
        if w > 320:
            sw, sh = 320, max(1, int(h * 320 / w))
            small = cv2.resize(frame, (sw, sh), interpolation=cv2.INTER_AREA)
        else:
            small, sw, sh = frame, w, h
        det.setInputSize((sw, sh))
        _, faces = det.detect(small)
        faces = [] if faces is None else list(faces)
        self.look_checked = now
        if faces:
            self.face_seen = now
            big = max(faces, key=lambda f: f[2] * f[3])
            if facing(big):
                self.look_ok = now
        if self.on_gaze and self.desktop_visible:
            self.on_gaze(gaze_point(faces, sw, sh))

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
        cap = self._open_camera()
        if cap is None:
            self.status = "nessuna webcam"
            self.log("Kestra OS: nessuna webcam né occhio XIAO, niente gesti né volto.")
            return
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 360)
        try:
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)  # niente coda di fotogrammi vecchi: meno ritardo
        except Exception:
            pass
        hands = det = rec = None
        hands_try = 0.0
        if self.want_hands:
            hands_try = time.time()
            try:
                hands = _Hands(self.log)
                self.hands_status = "ok"
            except Exception as e:
                self.hands_status = f"MediaPipe non parte: {e}"
                self.log(f"Kestra OS: mani non disponibili ({e}).")
        if self.want_face:
            try:
                det = cv2.FaceDetectorYN.create(model("yunet", self.log), "", (640, 360), 0.8, 0.3, 5)
                rec = cv2.FaceRecognizerSF.create(model("sface", self.log), "")
            except Exception as e:
                self.log(f"Kestra OS: volto non disponibile ({e}).")
        self.status = "accesa"
        t0, last_face, last_hand_seen, last_gaze = time.time(), 0.0, 0.0, 0.0
        while not self.stop_evt.is_set():
            t_loop = time.time()
            ok, frame = cap.read()
            if self.source == "occhio":
                self.status = cap.status  # "accesa" o "occhio non raggiungibile" (si ricollega da solo)
            if not ok:
                self.stop_evt.wait(0.03 if self.source == "occhio" else 0.08)
                continue
            frame = cv2.flip(frame, 1)  # a specchio: la mano destra va a destra sullo schermo
            self.last_frame = frame
            now = time.time()
            found = []
            if self.want_hands and hands is None and now - hands_try > HAND_RETRY_S:
                hands_try = now
                try:
                    hands = _Hands(self.log)
                    self.hands_status = "ok"
                except Exception as e:
                    if self.hands_status == "ok" or not self.hands_status.startswith("MediaPipe"):
                        self.log(f"Kestra OS: mani non disponibili ({e}), riprovo fra {HAND_RETRY_S:.0f} s.")
                    self.hands_status = f"MediaPipe non parte: {e}"
            if not self.want_hands:
                self.hands_status = "spente nelle impostazioni"
            if self.want_face and det and (self.want_hands or (self.on_gaze and self.desktop_visible)) and now - self.look_checked >= LOOK_EVERY_S:
                try:
                    self._look_and_gaze(frame, det, now)  # una sola inferenza YuNet 320x180 per sguardo + occhi del busto
                except Exception as e:
                    self.log(f"Kestra OS: errore sguardo {e}")
            if self.want_hands and hands:
                try:
                    size = hands_size(bool(self.preview), self._misses)
                    small = frame if size == frame.shape[1::-1] else cv2.resize(frame, size, interpolation=cv2.INTER_AREA)
                    rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
                    found = hands(rgb, int((now - t0) * 1000))
                    self._misses = 0 if found else min(self._misses + 1, 1000)
                    if found:
                        last_hand_seen = now
                    self.on_hands(found)
                except Exception as e:
                    self.hands_status = f"errore: {e}"
                    self.log(f"Kestra OS: errore mani {e}")
                    hands = None
                    hands_try = now
            if self.preview and now - self._last_preview > 0.12:
                self._last_preview = now
                try:
                    self.light = round(float(frame.mean()), 1)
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
            # Frequenza adattiva: 20 fps con mani/calibrazione, ~7 fps appena sparite, ~4 fps a riposo profondo (risparmio batteria portatile)
            active = bool(self.preview or found or (now - last_hand_seen < 1.5))
            target_dt = idle_frame_interval(active, self._misses)
            rem = target_dt - (time.time() - t_loop)
            if rem > 0.004:
                self.stop_evt.wait(rem)
        cap.release()
        self.status = "spenta"
        self.source = "spenta"

    def _open_camera(self):
        """Webcam del PC o occhio XIAO. Con un numero, se il PC non ha webcam e lo XIAO risponde, usa lo XIAO."""
        import kestra_occhio
        if kestra_occhio.is_network(self.camera):
            self.source = "occhio"
            self.log(f"Kestra OS: occhio XIAO da {self.camera}.")
            return kestra_occhio.open_camera(self.camera, log=self.log)
        cap = kestra_occhio.open_camera(int(self.camera or 0))
        if cap and cap.isOpened():
            self.source = "webcam"
            return cap
        if cap:
            cap.release()
        if self.occhio and kestra_occhio.reachable(self.occhio):
            self.source = "occhio"
            self.log("Kestra OS: niente webcam su questo PC, uso l'occhio XIAO.")
            return kestra_occhio.open_camera(self.occhio, log=self.log)
        return None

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
