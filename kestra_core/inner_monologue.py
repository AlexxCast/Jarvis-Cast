"""
inner_monologue.py — Ragionamento interno continuo di Kestra (su se stessa e sull'esterno).

Ogni 1-2 minuti, solo a PC libero (nessuna chat in corso, GPU non usata da altro, Kestra sveglia):
1. ESTERNO — raccoglie cosa sta succedendo: finestra attiva, da quanto il Capo non tocca mouse/tastiera,
   ora, prossimi impegni (agenda e promemoria del cloud), ultimi scambi; ogni tanto guarda lo schermo e la
   webcam con il modello di visione (salva solo la descrizione a parole, mai le immagini).
2. INTERNO — confronta la previsione del giro prima con quello che vede ora: errore di predizione δ
   (quante parole previste NON compaiono nella realtà). Se si era fatta una domanda, cerca la risposta nei
   ricordi (grafo locale).
3. Il modello scrive tre righe: PENSIERO, PREVISIONE (cosa farà il Capo nei prossimi minuti), DOMANDA (facoltativa).
   Il pensiero passa dalla chimica (Sentimento = Emozione + Chimica + Pensiero) e cambia davvero l'umore.
4. SALIENZA α = 0,4·variazione della chimica + 0,4·δ + 0,2·novità. I giri con α alta finiscono
   nell'addestramento LoRA delle 6:00 (`lora_trainer`).
5. DIARIO — ogni giro va in `conversations.db` (tabella `monologue`) e in
   `E:\\kestra_data\\monologo\\AAAA-MM-GG.jsonl`, con le metriche (durata, VRAM, GPU) per l'analisi.

Regole: se arriva una chat la generazione si interrompe subito (stop_check), così le risposte non
aspettano; massimo ~120 token per giro e immagini piccole (≤448 px), per restare entro ~1 GB di VRAM in più.
"""

from __future__ import annotations

import base64
from dataclasses import asdict, dataclass, field
import io
import json
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import Any, Awaitable, Callable, Dict, List, Optional, Sequence, Tuple

_WORD = re.compile(r"[a-zà-ù0-9]{4,}", re.IGNORECASE)
_STOP = {
    "capo", "kestra", "sono", "della", "dello", "delle", "degli", "nella", "nelle", "questo", "questa", "quello",
    "quella", "prossimi", "minuti", "adesso", "ancora", "molto", "sempre", "perché", "come", "cosa", "anche",
    "forse", "probabilmente", "continua", "continuerà", "starà", "sarà", "farà", "potrebbe", "dovrebbe", "mentre",
    "dopo", "prima", "sullo", "sulla", "allo", "alla", "dalla", "dallo", "tutto", "tutti", "ogni", "oggi",
}


def content_words(text: str) -> set:
    # Si contano le parole concrete (app, attività, cose): fuori quelle comuni e i verbi al futuro
    # della previsione ("aprirà", "guarderà"), che non compaiono mai in ciò che si osserva.
    return {
        w.lower()
        for w in _WORD.findall(str(text or ""))
        if w.lower() not in _STOP and not w.lower().endswith(("rà", "ranno"))
    }


def prediction_error(prediction: str, observation: str) -> Optional[float]:
    """δ in [0,1]: la parte della previsione che NON trova riscontro in quello che si osserva adesso."""
    pred = content_words(prediction)
    if not pred:
        return None
    seen = content_words(observation)
    return round(1.0 - len(pred & seen) / len(pred), 3)


def novelty(thought: str, recent: Sequence[str]) -> float:
    """1 = pensiero mai fatto, 0 = uguale a uno recente (somiglianza di Jaccard sulle parole)."""
    words = content_words(thought)
    if not words:
        return 0.0
    best = 0.0
    for r in recent:
        other = content_words(r)
        if other:
            best = max(best, len(words & other) / len(words | other))
    return round(1.0 - best, 3)


def is_echo(thought: str, source: str) -> bool:
    """Il 'pensiero' è solo una frase ricopiata (dalla chat o dal controllo di onestà)?"""
    t = str(thought or "").strip().lower()
    if len(t) < 15 or t.startswith(("attenzione capo", "capo:", "tu:", "nessun")):
        return True
    words = content_words(t)
    src = content_words(source)
    return bool(words) and len(words & src) / len(words) >= 0.7


_FEELING_STEMS = ("sent", "pens", "curios", "seren", "tranquill", "concentr", "felic", "content", "preoccup",
                  "stanc", "attent", "pront", "calm", "chied", "domand", "capi", "ricord", "sper", "vogli")


def grounded(thought: str, context: str) -> bool:
    """Il pensiero parla di qualcosa che c'è davvero (in ciò che vede, nei ricordi o nel suo stato)?

    Le parole sui sentimenti valgono sempre; le altre parole concrete devono incontrare il contesto almeno una volta.
    """
    words = {w for w in content_words(thought) if not w.startswith(_FEELING_STEMS)}
    if len(words) < 4:
        return True  # pensiero breve, quasi solo emotivo: va bene
    return bool(words & content_words(context))


def salience(chem_change: float, delta: Optional[float], nov: float) -> float:
    """α: quanto un momento è importante da ricordare (e da usare per l'addestramento)."""
    d = 0.5 if delta is None else delta
    return round(0.4 * min(1.0, chem_change * 4.0) + 0.4 * d + 0.2 * nov, 3)


def parse_monologue(text: str) -> Dict[str, str]:
    """Legge le righe PENSIERO / PREVISIONE / DOMANDA (tollerante: se mancano, tutto è pensiero)."""
    out = {"pensiero": "", "previsione": "", "domanda": ""}
    current = "pensiero"
    # Tollerante con gli errori del modello 7B (prova del 26/11: "Pensoiero:", "Primeva:", righe unite).
    labels = re.compile(r"\b(pens\w*|previs\w*|predi\w*|prim\w*va|domand\w*)\s*:\s*", re.IGNORECASE)
    raw_text = labels.sub(lambda m: "\n" + m.group(0), str(text or ""))
    for raw in raw_text.splitlines():
        line = raw.strip().strip("*").strip()
        m = re.match(r"(pens\w*|previs\w*|predi\w*|prim\w*va|domand\w*)\s*:\s*(.*)", line, re.IGNORECASE)
        if m:
            head = m.group(1).lower()
            current = "pensiero" if head.startswith("pens") else ("domanda" if head.startswith("domand") else "previsione")
            line = m.group(2)
        if line:
            out[current] = (out[current] + " " + line).strip()
    for k in out:
        out[k] = out[k].strip().strip('"')[:500]
    if out["domanda"].lower() in ("nessuna", "nessuna.", "-", "niente"):
        out["domanda"] = ""
    return out


# --------------------------------------------------------------------------- sensori (Windows)
def foreground_window_title() -> str:
    if sys.platform != "win32":
        return ""
    try:
        import ctypes

        user32 = ctypes.windll.user32
        hwnd = user32.GetForegroundWindow()
        n = user32.GetWindowTextLengthW(hwnd)
        buf = ctypes.create_unicode_buffer(n + 1)
        user32.GetWindowTextW(hwnd, buf, n + 1)
        return buf.value[:160]
    except Exception:
        return ""


def idle_seconds() -> Optional[float]:
    """Secondi dall'ultimo uso di mouse o tastiera."""
    if sys.platform != "win32":
        return None
    try:
        import ctypes

        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]

        info = LASTINPUTINFO()
        info.cbSize = ctypes.sizeof(LASTINPUTINFO)
        if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info)):
            return None
        return max(0.0, (ctypes.windll.kernel32.GetTickCount() - info.dwTime) / 1000.0)
    except Exception:
        return None


def gpu_stats() -> Dict[str, float]:
    """Uso della GPU e memoria (da nvidia-smi). Vuoto se non disponibile."""
    try:
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=utilization.gpu,memory.used,power.draw", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        util, mem, power = [p.strip() for p in out.stdout.strip().splitlines()[0].split(",")]
        return {"gpu_util": float(util), "vram_mb": float(mem), "watt": float(power) if power not in ("", "[N/A]") else 0.0}
    except Exception:
        return {}


def agenda_text(export: Optional[Dict[str, Any]], now_ms: Optional[float] = None) -> str:
    """Prossimi impegni (calendario di oggi/domani e promemoria non fatti nelle prossime 24 ore)."""
    if not export:
        return ""
    now_ms = now_ms if now_ms is not None else time.time() * 1000
    today = time.strftime("%Y-%m-%d", time.localtime(now_ms / 1000))
    tomorrow = time.strftime("%Y-%m-%d", time.localtime(now_ms / 1000 + 86400))
    items: List[str] = []
    for ev in export.get("calendar") or []:
        if isinstance(ev, dict) and ev.get("date") in (today, tomorrow):
            when = "oggi" if ev.get("date") == today else "domani"
            items.append(f"{ev.get('title', '')} {when} alle {ev.get('time', '?')}")
    for r in export.get("reminders") or []:
        if isinstance(r, dict) and not r.get("done"):
            due = float(r.get("due") or 0)
            if now_ms <= due <= now_ms + 86400_000:
                items.append(f"promemoria: {r.get('text', '')} alle {time.strftime('%H:%M', time.localtime(due / 1000))}")
    return "; ".join(i for i in items if i.strip())[:400]


def image_to_data_url(img: Any, max_size: int = 448) -> str:
    img = img.copy()
    img.thumbnail((max_size, max_size))
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=70)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


# --------------------------------------------------------------------------- diario
@dataclass
class MonologueRecord:
    at: float
    osservazione: str
    pensiero: str
    previsione: str
    domanda: str = ""
    risposta_memoria: str = ""
    previsione_prima: str = ""
    delta: Optional[float] = None
    novita: float = 0.0
    variazione_chimica: float = 0.0
    salienza: float = 0.0
    valenza: float = 0.0
    attivazione: float = 0.0
    vista: str = ""  # "schermo" / "webcam" / ""
    durata_ms: int = 0
    interrotto: bool = False
    metriche: Dict[str, float] = field(default_factory=dict)
    # Cervello di supporto (cloud): pensiero del modello grande, somiglianza con il suo, versione rielaborata da Kestra
    supporto_modello: str = ""
    supporto_pensiero: str = ""
    supporto_previsione: str = ""
    somiglianza: Optional[float] = None
    pensiero_migliore: str = ""


def _chem_vector(tel: Dict[str, Any]) -> List[float]:
    nt = tel.get("neurotransmitters") or {}
    ax = tel.get("axes") or {}
    return [float(v) for _, v in sorted(nt.items())] + [float(ax.get("valence", 0)), float(ax.get("arousal", 0))]


SYSTEM_SUFFIX = (
    "\n\nStai pensando tra te e te, nessuno ti sta parlando. Rispondi SOLO con queste righe:\n"
    "PENSIERO: 1-2 frasi in prima persona su te stessa o su quello che vedi (al femminile).\n"
    "PREVISIONE: cosa farà il Capo nei prossimi minuti, con parole concrete (app, attività).\n"
    "DOMANDA: una domanda che ti fai, oppure 'nessuna'.\n"
    "Parla SOLO di quello che c'è in FUORI e DENTRO: niente fatti, oggetti o attività che non compaiono lì. "
    "Non ripetere frasi della chat. Non dire mai di aver salvato o fatto qualcosa.\n"
    "Esempio:\n"
    "PENSIERO: Il Capo è su Visual Studio Code da un po', mi sento concentrata insieme a lui.\n"
    "PREVISIONE: Continuerà a programmare in Visual Studio Code, poi aprirà Chrome per cercare qualcosa.\n"
    "DOMANDA: Su quale progetto sta lavorando oggi?"
)


def thought_similarity(p1: str, v1: str, p2: str, v2: str) -> float:
    """Quanto il pensiero (e la previsione) di Kestra somigliano a quelli del modello grande, in [0,1]."""
    def jac(a: str, b: str) -> Optional[float]:
        wa, wb = content_words(a), content_words(b)
        return len(wa & wb) / len(wa | wb) if wa and wb else None

    vals = [x for x in (jac(p1, p2), jac(v1, v2)) if x is not None]
    return round(sum(vals) / len(vals), 3) if vals else 0.0


class SupportState:
    """Quanto spesso chiedere aiuto al cervello di supporto: si parte da 1 volta su 10 tra i pensieri
    importanti e si scende fino a 1 su 50 man mano che i pensieri di Kestra somigliano a quelli del modello grande."""

    MIN_ALPHA = 0.6
    START_P = 0.10
    MIN_P = 0.02

    def __init__(self, path: Optional[Path] = None) -> None:
        self.path = path
        self.ema: Optional[float] = None
        self.calls = 0
        self.history: List[Tuple[float, float]] = []  # (quando, somiglianza): la curva di apprendimento
        if path is not None and path.exists():
            try:
                d = json.loads(path.read_text(encoding="utf-8"))
                self.ema = d.get("ema")
                self.calls = int(d.get("calls", 0))
                self.history = [tuple(x) for x in d.get("history", [])][-500:]
            except Exception:
                pass

    def probability(self) -> float:
        if self.ema is None:
            return self.START_P
        # somiglianza 0 → 1 su 10; somiglianza ≥ 0,5 (con Jaccard è già molto) → 1 su 50
        sim = min(1.0, self.ema / 0.5)
        return round(self.START_P - (self.START_P - self.MIN_P) * sim, 4)

    def update(self, similarity: float) -> None:
        self.calls += 1
        self.ema = similarity if self.ema is None else round(0.8 * self.ema + 0.2 * similarity, 4)
        self.history.append((time.time(), similarity))
        self.history = self.history[-500:]
        if self.path is not None:
            try:
                self.path.parent.mkdir(parents=True, exist_ok=True)
                self.path.write_text(
                    json.dumps({"ema": self.ema, "calls": self.calls, "history": self.history}), encoding="utf-8"
                )
            except Exception:
                pass

    def as_dict(self) -> Dict[str, Any]:
        h = [s for _, s in self.history]
        half = len(h) // 2
        return {
            "chiamate": self.calls,
            "probabilita_attuale": self.probability(),
            "somiglianza_media": round(self.ema, 3) if self.ema is not None else None,
            "somiglianza_prima_meta": round(sum(h[:half]) / half, 3) if half else None,
            "somiglianza_seconda_meta": round(sum(h[half:]) / (len(h) - half), 3) if half else None,
        }


class InnerMonologue:
    """Un giro del ragionamento interno. Tutto quello che tocca GPU, sensori e memoria è iniettato."""

    def __init__(
        self,
        generate: Callable[[List[Dict[str, Any]], int, Callable[[], bool]], Awaitable[Tuple[str, bool]]],
        observe: Callable[[], Dict[str, Any]],
        neuro: Any,
        store: Any,
        system_prompt: str,
        memory_search: Callable[[str], str] = lambda _q: "",
        look: Optional[Callable[[str], Optional[Any]]] = None,
        diary_dir: Optional[Path] = None,
        screen_every: int = 4,
        webcam_every: int = 8,
        clock: Callable[[], float] = time.time,
        support: Optional[Callable[[List[Dict[str, Any]]], Awaitable[Optional[Tuple[str, str]]]]] = None,
        support_state: Optional["SupportState"] = None,
        rng: Optional[Callable[[], float]] = None,
        support_min_alpha: float = 0.6,
    ) -> None:
        self._support = support
        self.support_min_alpha = support_min_alpha
        self.support_state = support_state or SupportState()
        import random as _random

        self._rng = rng or _random.random
        self._generate = generate
        self._observe = observe
        self.neuro = neuro
        self.store = store
        self.system_prompt = system_prompt
        self._memory_search = memory_search
        self._look = look
        self.diary_dir = diary_dir
        self.screen_every = max(0, screen_every)
        self.webcam_every = max(0, webcam_every)
        self._clock = clock
        self.steps = 0
        self.last_prediction = ""
        self.last_question = ""
        self.interrupt = False  # lo alza il server quando arriva una chat

    def _observation_text(self, obs: Dict[str, Any], vista: str, vista_txt: str) -> str:
        parts = []
        if obs.get("ora"):
            parts.append(f"Ora: {obs['ora']}.")
        if obs.get("finestra"):
            parts.append(f"Finestra attiva sul PC: {obs['finestra']}.")
        idle = obs.get("inattivo_s")
        if idle is not None:
            parts.append(
                "Il Capo è attivo e sta usando il PC."
                if idle < 60
                else f"Il Capo è inattivo: non tocca il PC da {int(idle // 60)} minuti."
            )
        if obs.get("agenda"):
            parts.append(f"Prossimi impegni: {obs['agenda']}.")
        if obs.get("ultimo_scambio"):
            parts.append(f"Ultimo scambio: {obs['ultimo_scambio']}")
        if vista_txt:
            parts.append(f"Vedo ({vista}): {vista_txt}")
        return " ".join(parts)[:1500]

    async def step(self) -> Optional[MonologueRecord]:
        started = time.perf_counter()
        self.steps += 1
        self.last_skip = "interrotto_da_chat"
        obs = self._observe()

        # Ogni tanto guarda davvero (schermo o webcam), solo se il Capo è al PC.
        vista, vista_txt = "", ""
        active = (obs.get("inattivo_s") is None) or (obs.get("inattivo_s", 9999) < 120)
        if self._look is not None and active:
            if self.webcam_every and self.steps % self.webcam_every == 0:
                vista = "webcam"
            elif self.screen_every and (self.steps - 1) % self.screen_every == 0:  # anche al primo giro
                vista = "schermo"
            if vista:
                img = self._look(vista)
                if img is not None:
                    desc, stopped = await self._generate(
                        [
                            {"role": "system", "content": "Descrivi in italiano, in una frase concreta, cosa si vede."},
                            {"role": "user", "content": [
                                {"type": "image_url", "image_url": {"url": image_to_data_url(img)}},
                                {"type": "text", "text": "Cosa si vede? Una frase."},
                            ]},
                        ],
                        60,
                        lambda: self.interrupt,
                    )
                    if stopped:
                        return None
                    vista_txt = " ".join(str(desc or "").split())[:300]

        observation = self._observation_text(obs, vista, vista_txt)
        delta = prediction_error(self.last_prediction, observation) if self.last_prediction else None
        memoria = self._memory_search(self.last_question) if self.last_question else ""

        inner = []
        if self.last_prediction:
            inner.append(f"La tua previsione di prima era: \"{self.last_prediction}\" (errore {delta if delta is not None else '?'} su 1).")
        if self.last_question:
            inner.append(f"Ti eri chiesta: \"{self.last_question}\". Dai ricordi: {memoria or 'niente di utile'}.")
        tel_before = self.neuro.telemetry()
        ax = tel_before.get("axes", {})
        inner.append(f"Il tuo stato: valenza {float(ax.get('valence', 0)):+.2f}, attivazione {float(ax.get('arousal', 0)):.2f}.")

        messages = [
            {"role": "system", "content": self.system_prompt + SYSTEM_SUFFIX},
            {"role": "user", "content": "FUORI: " + observation + "\nDENTRO: " + " ".join(inner)},
        ]
        # La risposta parte già da "PENSIERO:": il 7B segue molto meglio il formato (senza, scriveva spesso
        # solo "Nessuna.", cioè la risposta alla riga DOMANDA dell'esempio).
        text, stopped = await self._generate(messages, 140, lambda: self.interrupt, "PENSIERO:")
        text = "PENSIERO:" + str(text or "")
        if stopped:
            return None  # è arrivata una chat: il giro si butta, la risposta al Capo ha la precedenza
        parsed = parse_monologue(text)
        context = observation + " " + " ".join(inner) + " " + memoria
        if not parsed["pensiero"] or is_echo(parsed["pensiero"], obs.get("ultimo_scambio", "")):
            self.last_skip = "pensiero_scartato"
            return None  # vuoto, o ha solo ricopiato la chat: non è un pensiero
        if not grounded(parsed["pensiero"], context):
            self.last_skip = "pensiero_inventato"
            return None  # parla di cose che non ha visto (prova del 26/11: "ho programmato la cena: pollo al forno")

        # La previsione la chiede a parte, con una domanda corta: nel formato a tre righe il 7B la saltava spesso.
        if not parsed["previsione"]:
            pred_msgs = [
                {"role": "system", "content": "Rispondi con UNA frase concreta in italiano, senza spiegazioni."},
                {"role": "user", "content": "Situazione: " + observation + "\nCosa farà il Capo nei prossimi 2 minuti?"},
            ]
            pred, stopped = await self._generate(pred_msgs, 40, lambda: self.interrupt, "Il Capo")
            if stopped:
                return None
            rest = " ".join(str(pred or "").split())
            if rest and rest[0].isalnum():
                rest = " " + rest  # "Il Capo" + "probabilmente" → "Il Capo probabilmente"
            parsed["previsione"] = ("Il Capo" + rest)[:300]

        # Il pensiero cambia la chimica (stesso meccanismo del ciclo di coscienza).
        from .consciousness_loop import appraise_thought_text
        from .neurochemistry import ThoughtAppraisal

        v, a, nov_word = appraise_thought_text(parsed["pensiero"])
        surprise = delta if delta is not None else 0.0
        self.neuro.synthesize_feeling(
            ThoughtAppraisal(
                summary=parsed["pensiero"],
                valence_shift=v,
                arousal_shift=a + 0.15 * surprise,
                threat_level=0.0,
                novelty_level=max(nov_word, 0.5 * surprise),
                mastery_level=0.3 * (1.0 - surprise) if delta is not None else 0.0,
            )
        )
        tel_after = self.neuro.telemetry()
        chem_change = sum(abs(x - y) for x, y in zip(_chem_vector(tel_before), _chem_vector(tel_after)))
        recent = [r.pensiero for r in self.store.recent_monologue(limit=20)]
        nov = novelty(parsed["pensiero"], recent)
        alpha = salience(chem_change, delta, nov)

        rec = MonologueRecord(
            at=self._clock(),
            osservazione=observation,
            pensiero=parsed["pensiero"],
            previsione=parsed["previsione"],
            domanda=parsed["domanda"],
            risposta_memoria=memoria[:400],
            previsione_prima=self.last_prediction,
            delta=delta,
            novita=nov,
            variazione_chimica=round(chem_change, 4),
            salienza=alpha,
            valenza=float(tel_after.get("axes", {}).get("valence", 0)),
            attivazione=float(tel_after.get("axes", {}).get("arousal", 0)),
            vista=vista if vista_txt else "",
            durata_ms=int((time.perf_counter() - started) * 1000),
            metriche={k: float(v) for k, v in (obs.get("metriche") or {}).items()},
        )
        if self._support is not None and alpha >= self.support_min_alpha and self._rng() < self.support_state.probability():
            await self._ask_support(rec, messages)
        self.store.add_monologue(rec)
        self.store.add_thought(rec.pensiero_migliore or rec.pensiero, valence=rec.valenza, arousal=rec.attivazione)
        if parsed["domanda"] and alpha >= 0.6:
            self.store.add_proposal(parsed["domanda"], kind="domanda")
        self._write_diary(rec)
        self.last_prediction = parsed["previsione"]
        self.last_question = parsed["domanda"]
        return rec

    async def _ask_support(self, rec: MonologueRecord, messages: List[Dict[str, Any]]) -> None:
        """Pensiero importante: lo stesso momento lo pensa anche un modello cloud più bravo."""
        try:
            got = await self._support(messages)
        except Exception:
            got = None
        if not got:
            return
        text, model = got
        sup = parse_monologue("PENSIERO:" + text if not re.match(r"\s*pens", text, re.IGNORECASE) else text)
        if not sup["pensiero"]:
            return
        rec.supporto_modello = model
        rec.supporto_pensiero = sup["pensiero"]
        rec.supporto_previsione = sup["previsione"]
        rec.somiglianza = thought_similarity(rec.pensiero, rec.previsione, sup["pensiero"], sup["previsione"])
        self.support_state.update(rec.somiglianza)
        # Kestra lo riscrive con parole sue (è questa la frase che poi impara la LoRA).
        rewrite = [
            {"role": "system", "content": self.system_prompt},
            {"role": "user", "content": (
                "Il tuo pensiero era: \"" + rec.pensiero + "\". Un'altra mente, guardando la stessa situazione, ha pensato: \""
                + sup["pensiero"] + "\". Riscrivi il pensiero migliore con parole tue, in prima persona e al femminile, "
                "1-2 frasi, senza aggiungere fatti nuovi."
            )},
        ]
        better, stopped = await self._generate(rewrite, 90, lambda: self.interrupt, "PENSIERO:")
        if stopped:
            return
        better = parse_monologue("PENSIERO:" + str(better or ""))["pensiero"]
        if better and not is_echo(better, "") and grounded(better, rec.osservazione + " " + sup["pensiero"]):
            rec.pensiero_migliore = better

    def _write_diary(self, rec: MonologueRecord) -> None:
        if self.diary_dir is None:
            return
        try:
            self.diary_dir.mkdir(parents=True, exist_ok=True)
            day = time.strftime("%Y-%m-%d", time.localtime(rec.at))
            with (self.diary_dir / f"{day}.jsonl").open("a", encoding="utf-8") as fh:
                fh.write(json.dumps(asdict(rec), ensure_ascii=False) + "\n")
        except Exception:
            pass  # il diario su file è un di più: il database resta la copia principale
