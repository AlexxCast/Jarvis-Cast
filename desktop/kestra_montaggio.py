"""Kestra monta i video: un tavolo di montaggio con più agenti che lavorano insieme (28/11/2026).

Richiesta del Capo: "il montaggio video, tipo vedo che tu oppure Gemini utilizza un qualsiasi editor e ci sono molti
agenti che lavorano in contemporanea sull'editing, con visione dello schermo". Poi il video va pubblicato col flusso
social che c'è già, sempre dopo il suo sì.

Come funziona (tutto sul PC, file, cache e render SOLO su E: o D:, mai su C:):

  Fase 1, in parallelo     ASCOLTO (una per sorgente): audio → parole con i tempi (Whisper sul server, o locale)
                           + pause (silencedetect)
                           VISTA (una per sorgente): cambi di scena, tratti neri, durata, formato
                           MUSICA: guarda i brani in E:\\kestra_data\\musica
                           B-ROLL: indicizza le clip di copertura in E:\\kestra_data\\broll
  Fase 2                   REGISTA: un modello forte sceglie i tagli, il gancio iniziale, la musica, il b-roll e la
                           descrizione del post (piano in JSON). Senza server: piano automatico (via le pause).
  Fase 3, in parallelo     SOTTOTITOLI (parola per parola, quella detta si accende di verde), GRAFICA (gancio),
                           MUSICA (taglio, volume, abbassamento automatico sotto la voce)
  Fase 4                   MONTATORE: ffmpeg rende il piano (verticale 9:16 con sfondo sfocato, tagli, b-roll,
                           sottotitoli, musica, loudness da social). Usa la GPU NVIDIA se c'è.
  Fase 5, in parallelo     REVISORE TECNICO (durata, tratti neri, silenzi lunghi, volume) e REVISORE VISIVO (un
                           modello con la vista guarda i fotogrammi del video finito come farebbe un montatore).
                           Le correzioni tornano al piano e il montatore rifà il render (al massimo 2 giri).
  Fase 6                   CONSEGNA: finale.mp4, copertina, piano e rapporto nella cartella del lavoro; il server
                           chiede al Capo se pubblicarlo. Senza il suo sì non esce niente.

Perché ffmpeg e non un editor comandato a clic: il piano è una timeline vera (come quella di un editor), ma resa da
codice è veloce, ripetibile e non si rompe quando un programma cambia schermata. La "vista" serve dove conta: il
revisore guarda il risultato. Da riga di comando:

    python kestra_montaggio.py --brief "tiktok 30 secondi, tono energico" video1.mp4 video2.mp4
"""

from __future__ import annotations

import base64
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

VIDEO_EXT = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
AUDIO_EXT = {".mp3", ".wav", ".m4a", ".ogg", ".flac", ".aac"}
BASI = (r"E:\kestra_data", r"D:\kestra_data")  # mai C: (il disco C: del PC del Capo è quasi pieno)
FFMPEG_ZIP = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip"
VERDE = "&H0088FF39&"   # #39FF88 in ASS (BBGGRR)
VIOLA = "&H00F755A8&"   # #A855F7
BIANCO = "&H00FFFFFF&"
FPS = 30
FORMATI = {"9:16": (1080, 1920), "16:9": (1920, 1080), "1:1": (1080, 1080), "4:5": (1080, 1350)}
MAX_GIRI_REVISIONE = 2


# ----------------------------------------------------------------------------------------------------------------
# Cartelle: tutto su E: o D:
# ----------------------------------------------------------------------------------------------------------------

def su_disco_c(p) -> bool:
    s = str(p).replace("/", "\\").lower()
    return s.startswith("c:") or s.startswith("\\\\?\\c:")


def cartella_dati(cfg: dict) -> Path:
    """La radice dei dati di montaggio. Su Windows: cfg['kestra_data'] o E:\\kestra_data o D:\\kestra_data, mai C:."""
    scelta = (cfg or {}).get("kestra_data") or ""
    if os.name == "nt":
        candidati = [scelta] if scelta else []
        candidati += [b for b in BASI if os.path.exists(b[:3])]
        for c in candidati:
            if c and not su_disco_c(c):
                p = Path(c)
                p.mkdir(parents=True, exist_ok=True)
                return p
        raise RuntimeError("Non trovo i dischi E: o D: e su C: non scrivo (è quasi pieno). Imposta 'kestra_data' in config.local.json.")
    p = Path(scelta or os.path.expanduser("~/kestra_data"))
    p.mkdir(parents=True, exist_ok=True)
    return p


def env_senza_c(base: Path) -> dict:
    """Variabili d'ambiente per i programmi lanciati: file temporanei e cache sul disco dei dati, non su C:."""
    env = dict(os.environ)
    tmp = base / "tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    for k in ("TMP", "TEMP", "TMPDIR"):
        env[k] = str(tmp)
    env["HF_HOME"] = str(base / "cache" / "huggingface")
    env["XDG_CACHE_HOME"] = str(base / "cache")
    env["FONTCONFIG_PATH"] = env.get("FONTCONFIG_PATH", "")
    if not env["FONTCONFIG_PATH"]:
        env.pop("FONTCONFIG_PATH")
    return env


# ----------------------------------------------------------------------------------------------------------------
# ffmpeg
# ----------------------------------------------------------------------------------------------------------------

def trova_ffmpeg(base: Path, log=print) -> tuple:
    """(ffmpeg, ffprobe). Se mancano su Windows li scarica una volta in <dati>\\strumenti\\ffmpeg (mai su C:)."""
    ff, fp = shutil.which("ffmpeg"), shutil.which("ffprobe")
    if ff and fp:
        return ff, fp
    cartella = base / "strumenti" / "ffmpeg"
    for exe in cartella.rglob("ffmpeg.exe") if cartella.exists() else []:
        probe = exe.with_name("ffprobe.exe")
        if probe.exists():
            return str(exe), str(probe)
    if os.name != "nt":
        raise RuntimeError("ffmpeg non installato")
    log("Scarico ffmpeg (una volta sola, circa 150 MB) in " + str(cartella))
    cartella.mkdir(parents=True, exist_ok=True)
    zpath = cartella / "ffmpeg.zip"
    urllib.request.urlretrieve(FFMPEG_ZIP, zpath)
    with zipfile.ZipFile(zpath) as z:
        z.extractall(cartella)
    zpath.unlink(missing_ok=True)
    for exe in cartella.rglob("ffmpeg.exe"):
        return str(exe), str(exe.with_name("ffprobe.exe"))
    raise RuntimeError("ffmpeg scaricato ma non trovato nello zip")


def esegui(cmd: list, cwd=None, env=None, timeout=1800) -> subprocess.CompletedProcess:
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return subprocess.run(cmd, cwd=cwd, env=env, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=timeout, creationflags=flags)


def sonda(ffprobe: str, path, env=None) -> dict:
    r = esegui([ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)], env=env, timeout=60)
    try:
        d = json.loads(r.stdout or "{}")
    except ValueError:
        d = {}
    v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video" and s.get("disposition", {}).get("attached_pic") != 1), None)
    a = next((s for s in d.get("streams", []) if s.get("codec_type") == "audio"), None)
    durata = float(d.get("format", {}).get("duration") or (v or {}).get("duration") or (a or {}).get("duration") or 0)
    w, h = int((v or {}).get("width") or 0), int((v or {}).get("height") or 0)
    rot = 0
    for sd in (v or {}).get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = abs(int(float(sd["rotation"]))) % 180
    if rot == 90:
        w, h = h, w
    return {"durata": round(durata, 3), "w": w, "h": h, "video": bool(v), "audio": bool(a)}


def ha_nvenc(ffmpeg: str) -> bool:
    try:
        r = esegui([ffmpeg, "-hide_banner", "-encoders"], timeout=20)
        return "h264_nvenc" in (r.stdout or "")
    except Exception:
        return False


# ----------------------------------------------------------------------------------------------------------------
# Lettura della richiesta
# ----------------------------------------------------------------------------------------------------------------

def formato_da_brief(brief: str) -> str:
    b = (brief or "").lower()
    if re.search(r"\b(youtube(?!\s+shorts?)|orizzontal\w*|16\s*[:/x]\s*9|panoramic\w*)\b", b):
        return "16:9"
    if re.search(r"\b(quadrat\w*|1\s*[:/x]\s*1)\b", b):
        return "1:1"
    if re.search(r"\b4\s*[:/x]\s*5\b", b):
        return "4:5"
    return "9:16"  # TikTok, Reel, Shorts: il caso normale per i post del Capo


def durata_da_brief(brief: str, formato: str) -> float:
    b = (brief or "").lower()
    m = re.search(r"(\d{1,3})\s*(?:secondi|sec|s)\b", b)
    if m:
        return float(max(5, min(600, int(m.group(1)))))
    m = re.search(r"(\d{1,2})\s*minut[oi]", b)
    if m:
        return float(max(1, min(10, int(m.group(1)))) * 60)
    if re.search(r"\bun\s+minuto\b", b):
        return 60.0
    return 60.0 if formato in ("9:16", "4:5", "1:1") else 180.0


def percorsi_nel_brief(brief: str) -> list:
    """Cartelle o file citati nella richiesta ("monta i video in E:\\Riprese\\Gita")."""
    out = []
    for m in re.finditer(r"([A-Za-z]:\\[^\"<>|?*\n]+?)(?=$|[\"\n,;]|\s+(?:e|poi|con|per|in|su)\s)", brief or ""):
        p = m.group(1).strip().rstrip(".")
        if os.path.exists(p):
            out.append(p)
    return out


def trova_sorgenti(brief: str, base: Path, extra: list = None) -> list:
    """File da montare: quelli passati, poi i percorsi nella frase, poi <dati>\\montaggio\\da_montare, poi gli ultimi
    video della cartella Video (leggere da C: va bene, è solo scrivere che è vietato)."""
    cand = list(extra or []) + percorsi_nel_brief(brief)
    if not cand:
        cand = [str(base / "montaggio" / "da_montare")]
        (base / "montaggio" / "da_montare").mkdir(parents=True, exist_ok=True)
    files = []
    for c in cand:
        p = Path(c)
        if p.is_dir():
            files += sorted([f for f in p.iterdir() if f.suffix.lower() in VIDEO_EXT], key=lambda f: f.name.lower())
        elif p.suffix.lower() in VIDEO_EXT and p.exists():
            files.append(p)
    if not files:
        vid = Path(os.path.expanduser("~")) / "Videos"
        if vid.is_dir():
            recenti = sorted([f for f in vid.iterdir() if f.suffix.lower() in VIDEO_EXT], key=lambda f: f.stat().st_mtime, reverse=True)
            files = list(reversed(recenti[:3]))
    return [str(Path(f).resolve()) for f in files][:12]


# ----------------------------------------------------------------------------------------------------------------
# Analisi (fase 1)
# ----------------------------------------------------------------------------------------------------------------

def leggi_silenzi(stderr: str, durata: float) -> list:
    out, start = [], None
    for line in (stderr or "").splitlines():
        m = re.search(r"silence_start:\s*(-?[\d.]+)", line)
        if m:
            start = max(0.0, float(m.group(1)))
        m = re.search(r"silence_end:\s*([\d.]+)", line)
        if m and start is not None:
            out.append([round(start, 3), round(float(m.group(1)), 3)])
            start = None
    if start is not None:
        out.append([round(start, 3), round(durata, 3)])
    return out


def leggi_scene(stderr: str) -> list:
    return [round(float(m.group(1)), 3) for m in re.finditer(r"pts_time:([\d.]+)", stderr or "")]


def leggi_neri(stderr: str) -> list:
    return [[round(float(a), 3), round(float(b), 3)] for a, b in re.findall(r"black_start:([\d.]+)\s+black_end:([\d.]+)", stderr or "")]


def parole_da_frasi(frasi: list) -> list:
    """Senza tempi delle singole parole: le distribuisce nella frase in proporzione alla lunghezza."""
    out = []
    for f in frasi:
        ws = [w for w in str(f.get("t", "")).split() if w]
        if not ws:
            continue
        s, e = float(f.get("s", 0)), float(f.get("e", 0))
        tot = sum(len(w) + 1 for w in ws) or 1
        t = s
        for w in ws:
            d = (e - s) * (len(w) + 1) / tot
            out.append({"w": w, "s": round(t, 3), "e": round(t + d, 3)})
            t += d
    return out


def normalizza_trascrizione(r: dict) -> dict:
    """Dal formato del server/Whisper a {parole:[{w,s,e}], frasi:[{t,s,e}]}."""
    r = r or {}
    frasi = [{"t": str(s.get("text", s.get("t", ""))).strip(), "s": float(s.get("start", s.get("s", 0))), "e": float(s.get("end", s.get("e", 0)))}
             for s in r.get("segments", r.get("frasi", [])) or [] if str(s.get("text", s.get("t", ""))).strip()]
    parole = [{"w": str(w.get("word", w.get("w", ""))).strip(), "s": float(w.get("start", w.get("s", 0))), "e": float(w.get("end", w.get("e", 0)))}
              for w in r.get("words", r.get("parole", [])) or [] if str(w.get("word", w.get("w", ""))).strip()]
    if not parole and frasi:
        parole = parole_da_frasi(frasi)
    if not frasi and parole:
        frasi = [{"t": " ".join(w["w"] for w in parole), "s": parole[0]["s"], "e": parole[-1]["e"]}]
    return {"parole": parole, "frasi": frasi}


def e_parlato(a: dict) -> bool:
    """C'è una voce? Parole trascritte, oppure audio con pause vere (la sola musica non ha pause)."""
    if a.get("parole"):
        return True
    if not a.get("audio") or not a.get("zone"):
        return False
    quota = sum(z[1] - z[0] for z in a["zone"]) / max(a["durata"], 0.1)
    return 0.1 < quota < 0.95 and len(a["zone"]) >= 2


def allinea_copione(testo: str, zone: list) -> dict:
    """Un copione senza tempi: una frase per ogni parte parlata, in ordine; se le frasi non tornano col numero di
    parti, le parole si distribuiscono sul tempo parlato in proporzione."""
    frasi_t = [f.strip() for f in re.split(r"(?<=[.!?])\s+|\n+", testo or "") if f.strip()]
    if not frasi_t or not zone:
        return {"parole": [], "frasi": []}
    if len(frasi_t) == len(zone):
        frasi = [{"t": f, "s": z[0], "e": z[1]} for f, z in zip(frasi_t, zone)]
        return {"parole": parole_da_frasi(frasi), "frasi": frasi}
    parole = " ".join(frasi_t).split()
    tot_t = sum(z[1] - z[0] for z in zone)
    tot_c = sum(len(w) + 1 for w in parole)
    out, zi, usato = [], 0, 0.0
    for w in parole:
        d = tot_t * (len(w) + 1) / tot_c
        while zi < len(zone) and zone[zi][0] + usato + d > zone[zi][1] + 0.01:
            zi, usato = zi + 1, 0.0
        if zi >= len(zone):
            break
        s = zone[zi][0] + usato
        out.append({"w": w, "s": round(s, 3), "e": round(s + d, 3)})
        usato += d
    return {"parole": out, "frasi": [{"t": " ".join(frasi_t), "s": zone[0][0], "e": zone[-1][1]}]}


def zone_parlate(silenzi: list, durata: float, pad: float = 0.12, unisci: float = 0.3, minimo: float = 0.35) -> list:
    """Le parti con la voce = tutto meno le pause, con un margine per non mangiare le sillabe."""
    zone, t = [], 0.0
    for s, e in sorted(silenzi):
        if s > t:
            zone.append([t, s])
        t = max(t, e)
    if t < durata:
        zone.append([t, durata])
    zone = [[max(0.0, a - pad), min(durata, b + pad)] for a, b in zone]
    fuse = []
    for a, b in zone:
        if fuse and a - fuse[-1][1] < unisci:
            fuse[-1][1] = max(fuse[-1][1], b)
        else:
            fuse.append([a, b])
    return [[round(a, 3), round(b, 3)] for a, b in fuse if b - a >= minimo]


# ----------------------------------------------------------------------------------------------------------------
# Piano (fase 2): automatico, oppure dal regista e poi controllato
# ----------------------------------------------------------------------------------------------------------------

def piano_automatico(brief: str, analisi: list, musica: list, durata_max: float, formato: str, broll: list = None) -> dict:
    """Il piano di riserva (e la proposta che il regista riceve): via le pause, in ordine, fino alla durata chiesta."""
    clip = []
    for i, a in enumerate(analisi):
        zone = a.get("zone") or []
        if a.get("parlato") and zone:
            for z in zone:
                clip.append({"src": i, "da": z[0], "a": z[1]})
        else:  # niente voce: pezzi da ~2.5 s presi tra i cambi di scena
            tagli = [0.0] + [s for s in a.get("scene", []) if 0.5 < s < a["durata"] - 0.5] + [a["durata"]]
            for x, y in zip(tagli, tagli[1:]):
                if y - x >= 0.8:
                    m = (x + y) / 2
                    clip.append({"src": i, "da": round(max(x, m - 1.25), 3), "a": round(min(y, m + 1.25), 3)})
    tot, tenute = 0.0, []
    for c in clip:
        d = c["a"] - c["da"]
        if tot + d > durata_max:
            resto = durata_max - tot
            if resto >= 1.0:
                tenute.append({**c, "a": round(c["da"] + resto, 3)})
            break
        tenute.append(c)
        tot += d
    # Copertura: una clip di b-roll a metà del taglio più lungo (la voce continua sotto), una ogni ~15 s.
    br, off, lunghi = [], 0.0, []
    for c in tenute:
        d = c["a"] - c["da"]
        if d >= 3.0:
            lunghi.append((d, off))
        off += d
    for k, (d, o) in enumerate(sorted(lunghi, reverse=True)[: max(0, int(off // 15))]):
        b = (broll or [])[k % len(broll)] if broll else None
        if b:
            br.append({"file": b["file"], "a_secondo": round(o + d / 2 - 1.2, 3), "durata": round(min(2.4, b["durata"]), 3)})
    prima = next((f["t"] for a in analisi for f in a.get("frasi", [])), "")
    gancio = re.split(r"[,.;:!?]", prima)[0].strip() if prima else ""
    gancio = " ".join(gancio.split()[:6])
    return {
        "titolo": gancio or "Video di Kestra",
        "gancio": gancio.upper()[:34],
        "formato": formato,
        "inquadratura": "auto",
        "clip": tenute,
        "broll": br,
        "musica": {"file": musica[0]["file"] if musica else "", "volume": 0.22},
        "sottotitoli": {"stile": "parola", "posizione": "basso", "dimensione": 1.0},
        "descrizione": prima[:180],
        "autore": "automatico",
    }


def controlla_piano(p: dict, analisi: list, musica: list, broll: list, durata_max: float) -> dict:
    """Quello che arriva dal regista (un modello) può avere tempi fuori dal video o campi strani: si mette a posto."""
    p = dict(p or {})
    out_clip = []
    for c in p.get("clip") or []:
        try:
            i = int(c.get("src", 0))
            da, a = float(c.get("da", 0)), float(c.get("a", 0))
        except (TypeError, ValueError, AttributeError):
            continue
        if not (0 <= i < len(analisi)):
            continue
        dur = analisi[i]["durata"]
        da, a = max(0.0, min(da, dur)), max(0.0, min(a, dur))
        if a - da >= 0.4:
            out_clip.append({"src": i, "da": round(da, 3), "a": round(a, 3)})
    tot, tenute = 0.0, []
    for c in out_clip:
        d = c["a"] - c["da"]
        if tot + d > durata_max + 0.5:
            resto = durata_max - tot
            if resto >= 1.0:
                tenute.append({**c, "a": round(c["da"] + resto, 3)})
            break
        tenute.append(c)
        tot += d
    p["clip"] = tenute
    p["formato"] = p.get("formato") if p.get("formato") in FORMATI else "9:16"
    p["inquadratura"] = p.get("inquadratura") if p.get("inquadratura") in ("auto", "riempi", "intera") else "auto"
    nomi_broll = {Path(b["file"]).name.lower(): b for b in broll}
    totale = sum(c["a"] - c["da"] for c in tenute)
    br = []
    for b in p.get("broll") or []:
        f = nomi_broll.get(Path(str(b.get("file", ""))).name.lower())
        try:
            t, d = float(b.get("a_secondo", 0)), float(b.get("durata", 2))
        except (TypeError, ValueError):
            continue
        if f and 0 <= t < totale - 0.5:
            br.append({"file": f["file"], "a_secondo": round(t, 3), "durata": round(max(0.8, min(d, f["durata"], totale - t)), 3)})
    p["broll"] = br[:8]
    m = p.get("musica") or {}
    nomi_mus = {Path(x["file"]).name.lower(): x["file"] for x in musica}
    file_m = nomi_mus.get(Path(str(m.get("file", ""))).name.lower(), "")
    if not file_m and m.get("file") != "nessuna" and not m.get("nessuna") and musica:
        file_m = musica[0]["file"]
    try:
        vol = float(m.get("volume", 0.22))
    except (TypeError, ValueError):
        vol = 0.22
    # "nessuna" resta anche ai giri dopo (prima al secondo giro spuntava una base generata che il regista non voleva).
    nessuna = m.get("file") == "nessuna" or m.get("nessuna") is True
    p["musica"] = {"file": "" if nessuna else file_m, "volume": round(max(0.0, min(vol, 1.0)), 2), "nessuna": nessuna}
    s = p.get("sottotitoli") or {}
    try:
        dim = float(s.get("dimensione", 1.0))
    except (TypeError, ValueError):
        dim = 1.0
    p["sottotitoli"] = {"stile": s.get("stile") if s.get("stile") in ("parola", "frase", "nessuno") else "parola",
                        "posizione": s.get("posizione") if s.get("posizione") in ("alto", "centro", "basso") else "basso",
                        "dimensione": round(max(0.6, min(dim, 1.6)), 2)}
    p["gancio"] = re.sub(r"[{}\\]", "", str(p.get("gancio") or ""))[:60]
    p["gancio_pos"] = p.get("gancio_pos") if p.get("gancio_pos") in ("alto", "centro", "basso") else "alto"
    p["titolo"] = str(p.get("titolo") or p["gancio"] or "Video di Kestra")[:80]
    p["descrizione"] = str(p.get("descrizione") or "")[:600]
    return p


def durata_piano(p: dict) -> float:
    return round(sum(c["a"] - c["da"] for c in p.get("clip", [])), 3)


# ----------------------------------------------------------------------------------------------------------------
# Sottotitoli e grafica (fase 3)
# ----------------------------------------------------------------------------------------------------------------

def parole_sulla_timeline(p: dict, analisi: list) -> list:
    """Le parole dette, spostate sui tempi del video montato (dopo i tagli)."""
    out, off = [], 0.0
    for c in p.get("clip", []):
        for w in analisi[c["src"]].get("parole", []):
            if w["s"] >= c["da"] - 0.05 and w["e"] <= c["a"] + 0.08:
                s = off + max(0.0, w["s"] - c["da"])
                e = off + min(c["a"] - c["da"], w["e"] - c["da"])
                if e > s:
                    out.append({"w": w["w"], "s": round(s, 3), "e": round(e, 3)})
        off += c["a"] - c["da"]
    return out


def gruppi_di_parole(parole: list, max_parole: int = 3, max_car: int = 18) -> list:
    gruppi, cur = [], []
    for w in parole:
        if cur and (len(cur) >= max_parole or sum(len(x["w"]) + 1 for x in cur) + len(w["w"]) > max_car or w["s"] - cur[-1]["e"] > 0.6):
            gruppi.append(cur)
            cur = []
        cur.append(w)
        if re.search(r"[.!?]$", w["w"]):
            gruppi.append(cur)
            cur = []
    if cur:
        gruppi.append(cur)
    return gruppi


def ass_tempo(t: float) -> str:
    t = max(0.0, t)
    h, rem = divmod(t, 3600)
    m, s = divmod(rem, 60)
    cs = int(round((s - int(s)) * 100))
    if cs == 100:
        s, cs = s + 1, 0
    return f"{int(h)}:{int(m):02d}:{int(s):02d}.{cs:02d}"


def ass_pulito(s: str) -> str:
    return re.sub(r"[{}]", "", str(s)).replace("\\", "/").replace("\n", " ")


def eventi_sottotitoli(p: dict, parole: list, totale: float) -> list:
    stile = p["sottotitoli"]["stile"]
    if stile == "nessuno" or not parole:
        return []
    ev = []
    gruppi = gruppi_di_parole(parole, max_parole=3 if stile == "parola" else 7, max_car=18 if stile == "parola" else 38)
    for gi, g in enumerate(gruppi):
        fine_g = g[-1]["e"]
        if gi + 1 < len(gruppi) and gruppi[gi + 1][0]["s"] - fine_g < 0.35:
            fine_g = gruppi[gi + 1][0]["s"]
        fine_g = min(fine_g, totale)
        if stile == "frase":
            ev.append(("Sub", g[0]["s"], fine_g, " ".join(ass_pulito(w["w"]) for w in g)))
            continue
        for wi, w in enumerate(g):
            s = w["s"]
            e = g[wi + 1]["s"] if wi + 1 < len(g) else fine_g
            if e - s < 0.04:
                continue
            testo = " ".join(
                (f"{{\\c{VERDE}\\fscx108\\fscy108}}{ass_pulito(x['w'])}{{\\c{BIANCO}\\fscx100\\fscy100}}" if xi == wi else ass_pulito(x["w"]))
                for xi, x in enumerate(g))
            ev.append(("Sub", s, min(e, totale), testo))
    return ev


def eventi_grafica(p: dict, totale: float) -> list:
    g = p.get("gancio") or ""
    if not g:
        return []
    fine = min(2.6, max(1.2, totale - 0.2))
    return [("Gancio", 0.0, fine, "{\\fad(150,250)}" + ass_pulito(g))]


def scrivi_ass(path: Path, p: dict, eventi: list) -> None:
    w, h = FORMATI[p["formato"]]
    dim = p["sottotitoli"]["dimensione"]
    fs = int(round((h if h > w else w * 1.25) * 0.042 * dim))
    pos = p["sottotitoli"]["posizione"]
    allinea = {"basso": 2, "centro": 5, "alto": 8}[pos]
    margine = int(h * (0.22 if pos == "basso" and h > w else 0.08 if pos != "centro" else 0))
    if pos == "alto":
        margine = int(h * 0.24)  # sotto il gancio
    fg = int(round(fs * 1.15))
    righe = [
        "[Script Info]", "ScriptType: v4.00+", f"PlayResX: {w}", f"PlayResY: {h}", "WrapStyle: 0",
        "ScaledBorderAndShadow: yes", "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, "
        "Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Sub,Arial,{fs},&H00FFFFFF,&H00FFFFFF,&H00101010,&H96000000,-1,0,0,0,100,100,0,0,1,{max(3, fs // 14)},{max(1, fs // 30)},{allinea},60,60,{margine},1",
        f"Style: Gancio,Arial,{fg},&H00FFFFFF,&H00FFFFFF,&H00F755A8,&H50140820,-1,0,0,0,100,100,1,0,3,{max(10, fg // 5)},0,"
        f"{ {'alto': 8, 'centro': 5, 'basso': 2}[p.get('gancio_pos', 'alto')] },70,70,{int(h * (0.10 if p.get('gancio_pos', 'alto') == 'alto' else 0.30 if p.get('gancio_pos') == 'basso' else 0))},1",
        "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    for stile, s, e, testo in sorted(eventi, key=lambda x: x[1]):
        righe.append(f"Dialogue: {1 if stile == 'Gancio' else 0},{ass_tempo(s)},{ass_tempo(e)},{stile},,0,0,0,,{testo}")
    path.write_text("\n".join(righe) + "\n", encoding="utf-8")


def musica_generata(ffmpeg: str, path: Path, durata: float, env=None) -> str:
    """Una base morbida a 120 bpm quando nella cartella musica non c'è niente (meglio i brani del Capo)."""
    d = max(5.0, durata + 1)
    expr = ("0.07*sin(2*PI*110*t)*(0.6+0.4*sin(2*PI*0.25*t))+0.05*sin(2*PI*164.81*t)+0.05*sin(2*PI*220*t)"
            "+0.035*sin(2*PI*261.63*t)*(0.5+0.5*sin(2*PI*0.5*t))+0.28*sin(2*PI*52*t)*exp(-9*mod(t,0.5))"
            "+0.05*sin(2*PI*659.25*t)*exp(-14*mod(t+0.25,0.5))")
    r = esegui([ffmpeg, "-y", "-hide_banner", "-f", "lavfi", "-i", f"aevalsrc='{expr}|{expr}':s=48000:d={d:.2f}",
                "-af", "lowpass=f=3200,aecho=0.6:0.5:180:0.25,volume=1.4", str(path)], env=env, timeout=120)
    return str(path) if r.returncode == 0 and path.exists() else ""


# ----------------------------------------------------------------------------------------------------------------
# Montatore (fase 4)
# ----------------------------------------------------------------------------------------------------------------

def comando_render(ffmpeg: str, p: dict, analisi: list, sorgenti: list, ass_name: str, musica: str, out_name: str,
                   encoder: str = "libx264") -> list:
    """La riga di ffmpeg per il piano. Va lanciata con cwd = cartella del lavoro (il file .ass è relativo)."""
    w, h = FORMATI[p["formato"]]
    ar_out = w / h
    cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error"]
    fil = []
    n = len(p["clip"])
    for i, c in enumerate(p["clip"]):
        cmd += ["-ss", f"{c['da']:.3f}", "-t", f"{c['a'] - c['da']:.3f}", "-i", sorgenti[c["src"]]]
    for b in p.get("broll", []):
        cmd += ["-ss", "0", "-t", f"{b['durata']:.3f}", "-i", b["file"]]
    idx_mus = None
    if musica:
        idx_mus = n + len(p.get("broll", []))
        cmd += ["-stream_loop", "-1", "-i", musica]
    totale = durata_piano(p)
    for i, c in enumerate(p["clip"]):
        a = analisi[c["src"]]
        d = c["a"] - c["da"]
        ar_in = (a["w"] / a["h"]) if a["h"] else ar_out
        modo = p.get("inquadratura", "auto")
        riempi = modo == "riempi" or (modo == "auto" and abs(ar_in - ar_out) < 0.12)
        if riempi:
            fil.append(f"[{i}:v]fps={FPS},scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,format=yuv420p,trim=0:{d:.3f},setpts=PTS-STARTPTS[v{i}]")
        else:
            fil.append(f"[{i}:v]fps={FPS},split[a{i}][b{i}]")
            fil.append(f"[a{i}]scale={w // 4}:{h // 4}:force_original_aspect_ratio=increase,crop={w // 4}:{h // 4},boxblur=12:2,eq=brightness=-0.10:saturation=1.2,scale={w}:{h}[bg{i}]")
            fil.append(f"[b{i}]scale={w}:{h}:force_original_aspect_ratio=decrease[fg{i}]")
            fil.append(f"[bg{i}][fg{i}]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p,trim=0:{d:.3f},setpts=PTS-STARTPTS[v{i}]")
        fin = max(0.0, d - 0.03)
        if a.get("audio"):
            fil.append(f"[{i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:{d:.3f},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st={fin:.3f}:d=0.03[s{i}]")
        else:
            fil.append(f"anullsrc=r=48000:cl=stereo,atrim=0:{d:.3f},aformat=sample_fmts=fltp:channel_layouts=stereo[s{i}]")
    fil.append("".join(f"[v{i}][s{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=1[vc][ac]")
    vlab = "vc"
    for j, b in enumerate(p.get("broll", [])):
        k = n + j
        fil.append(f"[{k}:v]fps={FPS},scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,format=yuv420p,setpts=PTS-STARTPTS+{b['a_secondo']:.3f}/TB[br{j}]")
        fil.append(f"[{vlab}][br{j}]overlay=enable='between(t,{b['a_secondo']:.3f},{b['a_secondo'] + b['durata']:.3f})':eof_action=pass[vb{j}]")
        vlab = f"vb{j}"
    fuori = max(0.0, totale - 0.4)
    sub = f"ass={ass_name}," if ass_name else ""
    fil.append(f"[{vlab}]{sub}fade=t=in:st=0:d=0.25,fade=t=out:st={fuori:.3f}:d=0.4[vout]")
    voce = any(analisi[c["src"]].get("parlato") for c in p["clip"])
    if idx_mus is not None:
        vol = p["musica"]["volume"]
        fil.append(f"[{idx_mus}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:{totale:.3f},asetpts=PTS-STARTPTS,volume={vol:.2f}[mus]")
        if voce:
            fil.append("[ac]asplit[voc][sc]")
            fil.append("[mus][sc]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[mduck]")
            fil.append("[voc][mduck]amix=inputs=2:duration=first:normalize=0[mix]")
        else:
            fil.append("[ac][mus]amix=inputs=2:duration=first:normalize=0[mix]")
        alab = "mix"
    else:
        alab = "ac"
    fil.append(f"[{alab}]afade=t=in:d=0.2,afade=t=out:st={max(0.0, totale - 0.6):.3f}:d=0.6,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[aout]")
    cmd += ["-filter_complex", ";".join(fil), "-map", "[vout]", "-map", "[aout]", "-t", f"{totale:.3f}", "-r", str(FPS)]
    if encoder == "h264_nvenc":
        cmd += ["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "21", "-b:v", "0"]
    else:
        cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"]
    cmd += ["-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", out_name]
    return cmd


# ----------------------------------------------------------------------------------------------------------------
# Revisione (fase 5)
# ----------------------------------------------------------------------------------------------------------------

def clip_al_secondo(p: dict, t: float):
    off = 0.0
    for i, c in enumerate(p["clip"]):
        d = c["a"] - c["da"]
        if t < off + d:
            return i, c["da"] + (t - off)
        off += d
    return None, None


def correzioni_tecniche(p: dict, neri: list, silenzi: list, totale_atteso: float, totale_vero: float,
                        parole: list = None, broll: list = None) -> tuple:
    """Problemi che si misurano: tratti neri, silenzi lunghi, durata sbagliata. Restituisce (problemi, correzioni).
    Un tratto nero mentre si parla non si taglia (si perderebbe la voce): si copre con una clip di b-roll."""
    problemi, corr = [], []
    if abs(totale_vero - totale_atteso) > 0.8:
        problemi.append(f"durata {totale_vero:.1f}s invece di {totale_atteso:.1f}s")
    gia_coperto = [(b["a_secondo"], b["a_secondo"] + b["durata"]) for b in p.get("broll", [])]
    for k, (s, e) in enumerate(neri):
        if e - s < 0.5 or s < 0.3 or e > totale_atteso - 0.5:
            continue  # le dissolvenze di inizio e fine sono volute
        if any(x <= s + 0.1 and e - 0.1 <= y for x, y in gia_coperto):
            continue
        parla = any(w["s"] < e and w["e"] > s for w in parole or [])
        if parla:
            problemi.append(f"schermo nero da {s:.1f}s a {e:.1f}s mentre si parla")
            if broll:
                b = broll[k % len(broll)]
                corr.append({"tipo": "copri", "file": b["file"], "a_secondo": round(max(0.0, s - 0.15), 3), "durata": round(min(b["durata"], e - s + 0.3), 3)})
            continue
        i, src_t = clip_al_secondo(p, s)
        if i is not None:
            problemi.append(f"tratto nero da {s:.1f}s a {e:.1f}s")
            corr.append({"tipo": "taglia", "clip": i, "da_src": round(src_t, 3), "a_src": round(src_t + (e - s), 3)})
    for s, e in silenzi:
        if e - s < 1.4 or s < 0.3 or e > totale_atteso - 0.6:
            continue
        i, src_t = clip_al_secondo(p, s + 0.25)
        if i is not None:
            problemi.append(f"silenzio da {s:.1f}s a {e:.1f}s")
            corr.append({"tipo": "taglia", "clip": i, "da_src": round(src_t, 3), "a_src": round(src_t + (e - s) - 0.5, 3)})
    return problemi, corr


def applica_correzioni(p: dict, corr: list) -> tuple:
    """Le correzioni del revisore (tecnico o visivo) sul piano. Restituisce (piano nuovo, quante hanno cambiato davvero
    qualcosa): una correzione che rimette lo stesso valore non conta (prima "2 correzioni applicate" e video identico)."""
    prima = json.dumps(p, sort_keys=True)
    p = json.loads(prima)
    fatte = 0
    togli = set()

    def metti(dove, chiave, valore):
        nonlocal fatte
        if dove.get(chiave) != valore:
            dove[chiave] = valore
            fatte += 1

    for c in corr or []:
        if not isinstance(c, dict):
            continue
        t = c.get("tipo")
        try:
            if t == "gancio":
                if str(c.get("testo", "")).strip():
                    metti(p, "gancio", re.sub(r"[{}\\]", "", str(c["testo"]))[:60])
                if c.get("posizione") == "nessuno":
                    metti(p, "gancio", "")
                elif c.get("posizione") in ("alto", "centro", "basso"):
                    metti(p, "gancio_pos", c["posizione"])
            elif t == "sottotitoli":
                if c.get("posizione") in ("alto", "centro", "basso"):
                    metti(p["sottotitoli"], "posizione", c["posizione"])
                if c.get("dimensione") is not None:
                    v = c["dimensione"]
                    v = 1.2 if v in ("più grandi", "piu grandi", "grandi") else 0.85 if v in ("più piccoli", "piu piccoli", "piccoli") else float(v)
                    metti(p["sottotitoli"], "dimensione", round(max(0.6, min(1.6, p["sottotitoli"]["dimensione"] * v if v < 2 else v)), 2))
                if c.get("stile") in ("parola", "frase", "nessuno"):
                    metti(p["sottotitoli"], "stile", c["stile"])
            elif t == "musica" and c.get("volume") is not None:
                metti(p["musica"], "volume", round(max(0.0, min(1.0, float(c["volume"]))), 2))
            elif t == "inquadratura" and c.get("modo") in ("auto", "riempi", "intera"):
                metti(p, "inquadratura", c["modo"])
            elif t == "rimuovi_clip" and 0 <= int(c.get("clip", -1)) < len(p["clip"]) and len(p["clip"]) - len(togli) > 1:
                if int(c["clip"]) not in togli:
                    togli.add(int(c["clip"]))
                    fatte += 1
            elif t == "accorcia_clip" and 0 <= int(c.get("clip", -1)) < len(p["clip"]):
                k = p["clip"][int(c["clip"])]
                da, a = float(c.get("da", k["da"])), float(c.get("a", k["a"]))
                if k["da"] <= da < a <= k["a"] and a - da >= 0.4 and (da, a) != (k["da"], k["a"]):
                    k["da"], k["a"] = round(da, 3), round(a, 3)
                    fatte += 1
            elif t == "copri" and c.get("file"):
                p.setdefault("broll", []).append({"file": str(c["file"]), "a_secondo": float(c.get("a_secondo", 0)), "durata": float(c.get("durata", 1.5))})
                fatte += 1
            elif t == "taglia" and 0 <= int(c.get("clip", -1)) < len(p["clip"]):
                i = int(c["clip"])
                k = p["clip"][i]
                x, y = max(k["da"], float(c["da_src"])), min(k["a"], float(c["a_src"]))
                if y - x < 0.2:
                    continue
                pezzi = [[k["da"], x], [y, k["a"]]]
                pezzi = [q for q in pezzi if q[1] - q[0] >= 0.4]
                nuovi = [{"src": k["src"], "da": round(q[0], 3), "a": round(q[1], 3)} for q in pezzi]
                p["clip"] = p["clip"][:i] + nuovi + p["clip"][i + 1:]
                fatte += 1
        except (TypeError, ValueError, KeyError):
            continue
    if togli:
        p["clip"] = [c for i, c in enumerate(p["clip"]) if i not in togli]
    if json.dumps(p, sort_keys=True) == prima:
        fatte = 0
    return p, fatte


def nome_modello(m) -> str:
    """Il server dà il nome ("gemini:gemini-3.6-flash"); una versione vecchia dava l'oggetto intero del catalogo."""
    if isinstance(m, dict):
        return f"{m.get('provider', '')}:{m.get('model', '')}".strip(":")
    return str(m or "")[:80]


def leggi_json(testo) -> dict:
    if isinstance(testo, dict):
        return testo
    m = re.search(r"\{[\s\S]*\}", str(testo or ""))
    if not m:
        return {}
    try:
        return json.loads(m.group(0))
    except ValueError:
        return {}


# ----------------------------------------------------------------------------------------------------------------
# Il tavolo: gli agenti, lo stato condiviso e l'orchestra
# ----------------------------------------------------------------------------------------------------------------

class Tavolo:
    """Lo stato condiviso del montaggio: ogni agente scrive qui cosa fa (stato.json, leggibile dall'HUD)."""

    def __init__(self, cartella: Path, brief: str, log=print, avvisa=None):
        self.dir = cartella
        self.brief = brief
        self._log = log
        self.avvisa = avvisa or (lambda fase, nota: None)
        self.lock = threading.Lock()
        self.stato = {"brief": brief, "fase": "inizio", "agenti": {}, "inizio": time.time()}

    def log(self, msg: str) -> None:
        self._log(f"[montaggio] {msg}")
        with self.lock:
            with open(self.dir / "registro.txt", "a", encoding="utf-8") as f:
                f.write(time.strftime("%H:%M:%S ") + msg + "\n")

    def agente(self, nome: str, stato: str, nota: str = "") -> None:
        with self.lock:
            t = round(time.time() - self.stato["inizio"], 2)
            self.stato["agenti"][nome] = {"stato": stato, "nota": nota[:200], "t": t}
            # Quando ha lavorato ogni agente (per vedere chi lavora in contemporanea): [nome, inizio, fine].
            aperti = self.stato.setdefault("_aperti", {})
            if stato in ("fatto", "errore"):
                self.stato.setdefault("tempi", []).append([nome, aperti.pop(nome, t), t])
            else:
                aperti.setdefault(nome, t)
            self._salva()
        self.log(f"{nome}: {stato}{' · ' + nota if nota else ''}")

    def fase(self, nome: str, nota: str = "") -> None:
        with self.lock:
            self.stato["fase"] = nome
            self._salva()
        self.log(f"== {nome} ==")
        try:
            self.avvisa(nome, nota)
        except Exception:
            pass

    def _salva(self) -> None:
        (self.dir / "stato.json").write_text(json.dumps(self.stato, ensure_ascii=False, indent=1), encoding="utf-8")


def monta(brief: str, cfg: dict = None, sorgenti: list = None, chiedi=None, log=print, avvisa=None,
          trascrivi_locale: bool = True) -> dict:
    """Monta un video. chiedi(percorso, payload) → dict chiama il server (/montaggio/...); None = senza server.
    Restituisce {"ok", "video", "piano", "rapporto", "cartella", ...}."""
    cfg = cfg or {}
    base = cartella_dati(cfg)
    env = env_senza_c(base)
    ffmpeg, ffprobe = trova_ffmpeg(base, log)
    srcs = trova_sorgenti(brief, base, sorgenti)
    if not srcs:
        return {"ok": False, "errore": f"Non trovo video da montare. Mettili in {base / 'montaggio' / 'da_montare'} o dimmi la cartella."}
    lavoro = base / "montaggio" / "lavori" / time.strftime("%Y-%m-%d_%H-%M-%S")
    lavoro.mkdir(parents=True, exist_ok=True)
    t = Tavolo(lavoro, brief, log, avvisa)
    formato = formato_da_brief(brief)
    durata_max = durata_da_brief(brief, formato)
    t.log(f"{len(srcs)} sorgenti, formato {formato}, al massimo {durata_max:.0f}s, lavoro in {lavoro}")

    # ---------------- Fase 1: analisi, tutti insieme ----------------
    t.fase("analisi", f"{len(srcs)} video")
    analisi = [None] * len(srcs)
    musica, broll = [], []

    def ag_vista(i, info):
        nome = f"vista {i + 1}"
        t.agente(nome, "guarda")
        info = dict(info)
        r = esegui([ffmpeg, "-hide_banner", "-i", srcs[i], "-an", "-filter_complex",
                    "[0:v]scale=320:-2,split[x][y];[x]select='gt(scene,0.32)',showinfo,nullsink;[y]blackdetect=d=0.4:pix_th=0.10[z]",
                    "-map", "[z]", "-f", "null", "-"], env=env, timeout=900) if info["video"] else None
        info["scene"] = leggi_scene(r.stderr)[:200] if r else []
        info["neri"] = leggi_neri(r.stderr) if r else []
        t.agente(nome, "fatto", f"{info['durata']:.1f}s {info['w']}x{info['h']}, {len(info['scene'])} cambi di scena")
        return info

    def ag_ascolto(i, info):
        nome = f"ascolto {i + 1}"
        if not info.get("audio"):
            t.agente(nome, "fatto", "niente audio")
            return {"parole": [], "frasi": [], "silenzi": [[0, info["durata"]]]}
        t.agente(nome, "ascolta")
        audio = lavoro / f"audio_{i + 1}.mp3"
        esegui([ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", srcs[i], "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", str(audio)], env=env, timeout=600)
        r = esegui([ffmpeg, "-hide_banner", "-i", str(audio), "-af", "silencedetect=noise=-32dB:d=0.45", "-f", "null", "-"], env=env, timeout=600)
        silenzi = leggi_silenzi(r.stderr, info["durata"])
        tr = {"parole": [], "frasi": []}
        if chiedi and audio.exists():
            try:
                tr = trascrivi_a_pezzi(chiedi, ffmpeg, env, audio, info["durata"], lavoro / f"pezzi_{i + 1}")
            except Exception as e:
                t.log(f"{nome}: trascrizione dal server non riuscita ({e})")
        if not tr["parole"] and trascrivi_locale:
            tr = trascrivi_con_whisper_locale(audio, base, t.log) or tr
        copione = Path(srcs[i]).with_suffix(".txt")
        if not tr["parole"] and copione.exists():  # il testo letto (voce fuori campo): lo si allinea alle parti parlate
            tr = allinea_copione(copione.read_text(encoding="utf-8", errors="replace"), zone_parlate(silenzi, info["durata"], pad=0.0))
            t.log(f"{nome}: senza trascrizione, uso il copione {copione.name}")
        t.agente(nome, "fatto", f"{len(tr['parole'])} parole, {len(silenzi)} pause")
        return {**tr, "silenzi": silenzi}

    def ag_musica():
        t.agente("musica", "cerca brani")
        cart = base / "musica"
        cart.mkdir(parents=True, exist_ok=True)
        out = []
        for f in sorted(cart.iterdir()):
            if f.suffix.lower() in AUDIO_EXT:
                out.append({"file": str(f), "durata": sonda(ffprobe, f, env)["durata"]})
        t.agente("musica", "fatto", f"{len(out)} brani in {cart}")
        return out[:40]

    def ag_broll():
        t.agente("b-roll", "indicizza")
        cart = base / "broll"
        cart.mkdir(parents=True, exist_ok=True)
        out = [{"file": str(f), "durata": sonda(ffprobe, f, env)["durata"]} for f in sorted(cart.iterdir()) if f.suffix.lower() in VIDEO_EXT]
        t.agente("b-roll", "fatto", f"{len(out)} clip in {cart}")
        return out[:40]

    sonde = [sonda(ffprobe, f, env) for f in srcs]  # un attimo: durata, formato, audio sì/no
    with ThreadPoolExecutor(max_workers=min(8, 2 * len(srcs) + 2)) as ex:
        fut_v = [ex.submit(ag_vista, i, sonde[i]) for i in range(len(srcs))]
        fut_a = [ex.submit(ag_ascolto, i, sonde[i]) for i in range(len(srcs))]
        fut_m, fut_b = ex.submit(ag_musica), ex.submit(ag_broll)
        for i in range(len(srcs)):
            analisi[i] = {**fut_v[i].result(), **fut_a[i].result()}
        musica, broll = fut_m.result(), fut_b.result()
    for a in analisi:
        a["zone"] = zone_parlate(a["silenzi"], a["durata"]) if a.get("audio") else []
        a["parlato"] = e_parlato(a)

    # ---------------- Fase 2: il regista ----------------
    t.fase("regia")
    proposta = piano_automatico(brief, analisi, musica, durata_max, formato, broll)
    piano = proposta
    if chiedi:
        t.agente("regista", "pensa")
        try:
            res = chiedi("/montaggio/agente", {"ruolo": "regista", "brief": brief, "formato": formato, "durataMax": durata_max,
                                              "sorgenti": riassunto_per_regista(srcs, analisi), "musica": [Path(m["file"]).name for m in musica],
                                              "broll": [{"file": Path(b["file"]).name, "durata": b["durata"]} for b in broll],
                                              "proposta": {k: proposta[k] for k in ("clip", "gancio", "descrizione")}})
            dal_regista = res.get("piano") if isinstance(res, dict) else None
            if dal_regista and dal_regista.get("clip"):
                autore = nome_modello(res.get("model")) or "regista"
                piano = {**proposta, **dal_regista, "autore": autore}
                t.agente("regista", "fatto", f"piano di {autore}")
            else:
                t.agente("regista", "fatto", "nessun piano valido: uso quello automatico")
        except Exception as e:
            t.agente("regista", "fatto", f"server non raggiungibile ({str(e)[:80]}): piano automatico")
    else:
        t.agente("regista", "fatto", "senza server: piano automatico (via le pause)")
    piano = controlla_piano(piano, analisi, musica, broll, durata_max)
    if not piano["clip"]:
        return {"ok": False, "errore": "Nei video non c'è niente da montare (tutto silenzio o troppo corto).", "cartella": str(lavoro)}

    # ---------------- Fasi 3-5: preparazione, render e revisione ----------------
    encoder = "h264_nvenc" if cfg.get("montaggio_gpu", True) and ha_nvenc(ffmpeg) else "libx264"
    musica_file = ""
    storia = []
    giro = 0
    while True:
        giro += 1
        t.fase("preparazione" if giro == 1 else f"correzioni (giro {giro})")
        totale = durata_piano(piano)
        with ThreadPoolExecutor(max_workers=3) as ex:
            def ag_sub():
                t.agente("sottotitoli", "scrive")
                ev = eventi_sottotitoli(piano, parole_sulla_timeline(piano, analisi), totale)
                t.agente("sottotitoli", "fatto", f"{len(ev)} righe, stile {piano['sottotitoli']['stile']}")
                return ev

            def ag_grafica():
                t.agente("grafica", "disegna")
                ev = eventi_grafica(piano, totale)
                t.agente("grafica", "fatto", f"gancio «{piano['gancio']}»" if ev else "niente gancio")
                return ev

            def ag_mus():
                if piano["musica"].get("nessuna"):
                    t.agente("musica", "fatto", "senza musica (scelta del regista)")
                    return ""
                if piano["musica"]["file"]:
                    t.agente("musica", "fatto", f"{Path(piano['musica']['file']).name} al {int(piano['musica']['volume'] * 100)}%, si abbassa sotto la voce")
                    return piano["musica"]["file"]
                gen = lavoro / "musica_generata.wav"
                if gen.exists() and sonda(ffprobe, gen, env)["durata"] >= totale:
                    t.agente("musica", "fatto", "base generata (già pronta)")
                    return str(gen)
                t.agente("musica", "compone", "nessun brano nella cartella: base generata")
                f = musica_generata(ffmpeg, gen, totale, env)
                t.agente("musica", "fatto", "base generata" if f else "niente musica")
                return f

            fs, fg, fm = ex.submit(ag_sub), ex.submit(ag_grafica), ex.submit(ag_mus)
            eventi = fs.result() + fg.result()
            musica_file = fm.result()
        scrivi_ass(lavoro / "testi.ass", piano, eventi)
        out_name = f"montaggio_{giro}.mp4"
        t.fase("render", f"giro {giro}")
        t.agente("montatore", "rende", f"{len(piano['clip'])} tagli, {totale:.1f}s, {encoder}")
        t0 = time.time()
        r = esegui(comando_render(ffmpeg, piano, analisi, srcs, "testi.ass", musica_file, out_name, encoder), cwd=str(lavoro), env=env, timeout=3600)
        if r.returncode != 0 and encoder != "libx264":
            t.log(f"GPU non disponibile ({r.stderr.strip()[-160:]}), rifaccio con la CPU")
            encoder = "libx264"
            r = esegui(comando_render(ffmpeg, piano, analisi, srcs, "testi.ass", musica_file, out_name, encoder), cwd=str(lavoro), env=env, timeout=3600)
        if r.returncode != 0:
            t.agente("montatore", "errore", r.stderr.strip()[-300:])
            return {"ok": False, "errore": "Il render non è riuscito: " + r.stderr.strip()[-300:], "cartella": str(lavoro)}
        t.agente("montatore", "fatto", f"{out_name} in {time.time() - t0:.0f}s")
        video = lavoro / out_name

        t.fase("revisione", f"giro {giro}")
        with ThreadPoolExecutor(max_workers=2) as ex:
            ft = ex.submit(revisore_tecnico, t, ffmpeg, ffprobe, env, video, piano, any(analisi[c["src"]].get("parlato") for c in piano["clip"]),
                           parole_sulla_timeline(piano, analisi), broll)
            prima = (storia[-1]["tecnico"] + storia[-1]["visivo"]) if storia else []
            fv = ex.submit(revisore_visivo, t, ffmpeg, env, video, piano, brief, chiedi, lavoro, giro, prima)
            prob_t, corr_t, misure = ft.result()
            prob_v, corr_v, giudizio = fv.result()
        storia.append({"giro": giro, "tecnico": prob_t, "visivo": prob_v, "voto": (giudizio or {}).get("voto"),
                       "revisore": (giudizio or {}).get("modello", ""), "correzioni": corr_t + corr_v, "misure": misure})
        corr = corr_t + corr_v
        if not corr or giro > MAX_GIRI_REVISIONE:
            break
        nuovo, fatte = applica_correzioni(piano, corr)
        nuovo = controlla_piano(nuovo, analisi, musica, broll, durata_max + 1)
        if not fatte or not nuovo["clip"]:
            break
        piano = nuovo
        t.log(f"{fatte} correzioni applicate, rifaccio il render")

    # ---------------- Fase 6: consegna ----------------
    t.fase("consegna")
    finale = lavoro / "finale.mp4"
    shutil.copyfile(video, finale)
    esegui([ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-ss", "0.9", "-i", str(finale), "-frames:v", "1", "-q:v", "3", str(lavoro / "copertina.jpg")], env=env, timeout=60)
    (lavoro / "piano.json").write_text(json.dumps({"piano": piano, "sorgenti": srcs, "revisioni": storia}, ensure_ascii=False, indent=1), encoding="utf-8")
    durata_vera = sonda(ffprobe, finale, env)["durata"]
    rapporto = scrivi_rapporto(lavoro, brief, srcs, piano, storia, durata_vera, t.stato)
    t.agente("consegna", "fatto", str(finale))
    return {"ok": True, "video": str(finale), "copertina": str(lavoro / "copertina.jpg"), "cartella": str(lavoro), "piano": piano,
            "durata": durata_vera, "revisioni": storia, "rapporto": rapporto, "titolo": piano["titolo"], "descrizione": piano["descrizione"]}


def riassunto_per_regista(srcs: list, analisi: list, limite: int = 9000) -> list:
    out = []
    for i, (s, a) in enumerate(zip(srcs, analisi)):
        out.append({"src": i, "nome": Path(s).name, "durata": a["durata"], "formato": f"{a['w']}x{a['h']}", "audio": a.get("audio"),
                    "frasi": [{"t": f["t"][:160], "s": round(f["s"], 2), "e": round(f["e"], 2)} for f in a.get("frasi", [])][:120],
                    "pause": [z for z in a.get("silenzi", []) if z[1] - z[0] > 0.6][:60],
                    "scene": a.get("scene", [])[:40], "neri": a.get("neri", [])[:20]})
    while len(json.dumps(out, ensure_ascii=False)) > limite and any(len(o["frasi"]) > 10 for o in out):
        for o in out:
            o["frasi"] = o["frasi"][: max(10, int(len(o["frasi"]) * 0.7))]
    return out


def revisore_tecnico(t: Tavolo, ffmpeg, ffprobe, env, video: Path, piano: dict, voce: bool = True, parole: list = None, broll: list = None) -> tuple:
    t.agente("revisore tecnico", "misura")
    info = sonda(ffprobe, video, env)
    r = esegui([ffmpeg, "-hide_banner", "-i", str(video), "-vf", "scale=320:-2,blackdetect=d=0.4:pix_th=0.10",
                "-af", "silencedetect=noise=-40dB:d=1.2,ebur128=peak=true", "-f", "null", "-"], env=env, timeout=900)
    neri = leggi_neri(r.stderr)
    silenzi = leggi_silenzi(r.stderr, info["durata"])
    lufs = re.findall(r"I:\s*(-?[\d.]+)\s*LUFS", r.stderr or "")
    problemi, corr = correzioni_tecniche(piano, neri, silenzi if voce else [], durata_piano(piano), info["durata"], parole, broll)
    misure = {"durata": info["durata"], "lufs": float(lufs[-1]) if lufs else None, "neri": neri, "silenzi": silenzi}
    t.agente("revisore tecnico", "fatto", "; ".join(problemi) if problemi else f"tutto a posto ({misure['lufs']} LUFS)")
    return problemi, corr, misure


def foglio_provini(ffmpeg, env, video: Path, piano: dict, cartella: Path, giro: int) -> Path:
    """I fotogrammi che il revisore guarda: il gancio, poi il centro di ogni taglio (al massimo 12) in una griglia."""
    totale = durata_piano(piano)
    tempi, off = [min(0.9, totale / 2)], 0.0
    for c in piano["clip"]:
        d = c["a"] - c["da"]
        tempi.append(off + d / 2)
        off += d
    if len(tempi) > 12:
        passo = len(tempi) / 12
        tempi = [tempi[int(k * passo)] for k in range(12)]
    cart = cartella / f"provini_{giro}"
    cart.mkdir(exist_ok=True)
    for k, s in enumerate(tempi):
        esegui([ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-ss", f"{s:.2f}", "-i", str(video), "-frames:v", "1",
                "-vf", "scale=270:-2", str(cart / f"f_{k:02d}.jpg")], env=env, timeout=60)
    col = 4 if len(tempi) > 4 else len(tempi)
    righe = math.ceil(len(tempi) / col)
    foglio = cartella / f"provini_{giro}.jpg"
    esegui([ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-framerate", "1", "-i", str(cart / "f_%02d.jpg"),
            "-vf", f"tile={col}x{righe}:padding=6:color=0x101018", "-frames:v", "1", "-q:v", "4", str(foglio)], env=env, timeout=60)
    return foglio


def revisore_visivo(t: Tavolo, ffmpeg, env, video: Path, piano: dict, brief: str, chiedi, cartella: Path, giro: int, problemi_prima: list = None) -> tuple:
    t.agente("revisore visivo", "guarda")
    foglio = foglio_provini(ffmpeg, env, video, piano, cartella, giro)
    if not chiedi or not foglio.exists():
        t.agente("revisore visivo", "fatto", "senza server: provini salvati, nessun giudizio del modello")
        return [], [], None
    try:
        res = chiedi("/montaggio/agente", {"ruolo": "revisore", "brief": brief, "giro": giro, "problemiPrima": list(problemi_prima or [])[:8],
                                          "immagine": base64.b64encode(foglio.read_bytes()).decode(),
                                          "piano": {"formato": piano["formato"], "gancio": piano["gancio"], "durata": durata_piano(piano),
                                                    "clip": len(piano["clip"]), "sottotitoli": piano["sottotitoli"], "musica": piano["musica"]["volume"]}})
    except Exception as e:
        t.agente("revisore visivo", "fatto", f"server non raggiungibile ({str(e)[:80]})")
        return [], [], None
    v = res.get("verdetto") if isinstance(res, dict) else None
    v = v if isinstance(v, dict) else leggi_json(v)
    problemi = [str(x)[:160] for x in (v.get("problemi") or [])][:6]
    corr = [c for c in (v.get("correzioni") or []) if isinstance(c, dict)][:6]
    voto = v.get("voto")
    modello = nome_modello(res.get("model")) if isinstance(res, dict) else ""
    t.agente("revisore visivo", "fatto", f"voto {voto} ({modello or '?'}): " + ("; ".join(problemi) if problemi else "nessun problema"))
    return problemi, corr, {"voto": voto, "modello": modello}


def scrivi_rapporto(lavoro: Path, brief, srcs, piano, storia, durata, stato) -> str:
    righe = [f"# Montaggio di Kestra · {time.strftime('%d/%m/%Y %H:%M')}", "", f"Richiesta: {brief}", "",
             f"Video finale: finale.mp4 ({durata:.1f}s, {piano['formato']}), piano di: {piano.get('autore', '?')}", "",
             "## Tagli"]
    for i, c in enumerate(piano["clip"]):
        righe.append(f"{i + 1}. {Path(srcs[c['src']]).name}  {c['da']:.2f}s → {c['a']:.2f}s")
    righe += ["", f"Gancio: {piano['gancio'] or '(nessuno)'}", f"Musica: {Path(piano['musica']['file']).name if piano['musica']['file'] else 'base generata o nessuna'} ({int(piano['musica']['volume'] * 100)}%)",
              f"Sottotitoli: {piano['sottotitoli']['stile']}, {piano['sottotitoli']['posizione']}", "", "## Revisioni"]
    for s in storia:
        righe.append(f"Giro {s['giro']}: tecnico → {'; '.join(s['tecnico']) or 'ok'} · visivo → {'; '.join(s['visivo']) or 'ok'} (voto {s['voto']}, {s.get('revisore') or 'senza modello'})")
        if s.get("correzioni"):
            righe.append(f"  correzioni chieste: {json.dumps(s['correzioni'], ensure_ascii=False)[:400]}")
    righe += ["", "## Agenti"]
    for nome, a in stato["agenti"].items():
        righe.append(f"- {nome}: {a['stato']} a {a['t']}s · {a['nota']}")
    righe += ["", "## Descrizione proposta per il post", piano.get("descrizione") or "(nessuna)"]
    testo = "\n".join(righe) + "\n"
    (lavoro / "rapporto.md").write_text(testo, encoding="utf-8")
    return testo


PEZZO_S = 600  # 10 minuti di mp3 a 32 kbps ≈ 2.4 MB: sta sotto il limite di 6 MB delle richieste al server


def trascrivi_a_pezzi(chiedi, ffmpeg, env, audio: Path, durata: float, cartella: Path) -> dict:
    """Trascrizione dal server (Groq Whisper con le parole e i tempi), a pezzi da 10 minuti per i video lunghi."""
    parole, frasi = [], []
    pezzi = max(1, math.ceil(durata / PEZZO_S))
    for k in range(pezzi):
        f = audio
        if pezzi > 1:
            cartella.mkdir(exist_ok=True)
            f = cartella / f"p{k}.mp3"
            esegui([ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-ss", str(k * PEZZO_S), "-t", str(PEZZO_S), "-i", str(audio), "-c", "copy", str(f)], env=env, timeout=120)
        res = chiedi("/montaggio/trascrivi", {"audioBase64": base64.b64encode(f.read_bytes()).decode(), "mimeType": "audio/mpeg", "language": "it"})
        tr = normalizza_trascrizione(res)
        off = k * PEZZO_S
        parole += [{**w, "s": round(w["s"] + off, 3), "e": round(w["e"] + off, 3)} for w in tr["parole"]]
        frasi += [{**x, "s": round(x["s"] + off, 3), "e": round(x["e"] + off, 3)} for x in tr["frasi"]]
    return {"parole": parole, "frasi": frasi}


def trascrivi_con_whisper_locale(audio: Path, base: Path, log=print):
    """Riserva sul PC: faster-whisper, solo se è già installato. Il modello si scarica in <dati>\\modelli, mai su C:."""
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except Exception:
        return None
    try:
        cart = base / "modelli" / "whisper"
        cart.mkdir(parents=True, exist_ok=True)
        try:
            m = WhisperModel("large-v3", device="cuda", compute_type="float16", download_root=str(cart))
        except Exception:
            m = WhisperModel("small", device="cpu", compute_type="int8", download_root=str(cart))
        segs, _ = m.transcribe(str(audio), language="it", word_timestamps=True, vad_filter=True)
        frasi, parole = [], []
        for s in segs:
            frasi.append({"t": s.text.strip(), "s": s.start, "e": s.end})
            for w in s.words or []:
                parole.append({"w": w.word.strip(), "s": w.start, "e": w.end})
        return {"parole": parole, "frasi": frasi}
    except Exception as e:
        log(f"Whisper locale non riuscito: {e}")
        return None


# ----------------------------------------------------------------------------------------------------------------
# Collegamento con l'agente del PC (jarvis_desktop.py) e riga di comando
# ----------------------------------------------------------------------------------------------------------------

SITI_CARICAMENTO = {"tiktok": ("TikTok", "https://www.tiktok.com/tiktokstudio/upload"),
                    "instagram": ("Instagram", "https://www.instagram.com/"),
                    "youtube": ("YouTube", "https://studio.youtube.com/")}


def obiettivo_pubblicazione(piattaforma: str, video: str) -> str:
    """Il compito per l'agente del PC che carica il video dal browser. La descrizione viene dal piano accanto al video.
    La regola dell'agente vale anche qui: prima di un'azione che non si annulla (Pubblica) chiede al Capo."""
    nome, url = SITI_CARICAMENTO.get(piattaforma, SITI_CARICAMENTO["tiktok"])
    descr = ""
    try:
        d = json.loads((Path(video).parent / "piano.json").read_text(encoding="utf-8"))
        descr = (d.get("piano") or {}).get("descrizione") or (d.get("piano") or {}).get("titolo") or ""
    except Exception:
        pass
    passi = (f"Pubblica un video su {nome} dal browser. Apri {url}. Premi Carica/Crea/Seleziona video. Nella finestra di "
             f"scelta del file scrivi nel campo Nome file il percorso completo {video} e premi Invio. Aspetta il caricamento.")
    if descr:
        passi += f" Nel campo della descrizione scrivi esattamente: {descr}"
    return passi + " Prima di premere Pubblica/Condividi chiedi conferma al Capo (ask). Se serve l'accesso, fermati e chiedi."


def avvia_da_kestra(cmd: dict, cfg: dict, log, api_call, parla=None) -> dict:
    """Il comando {kind:'montaggio', target: richiesta} arrivato dal server: monta e riporta l'esito vero."""
    brief = (cmd.get("target") or "").strip()

    def chiedi(percorso, payload):
        return api_call(cfg, "POST", percorso, payload, timeout=150)

    def avvisa(fase, nota):
        try:
            api_call(cfg, "POST", "/montaggio/stato", {"fase": fase, "nota": nota, "brief": brief}, timeout=8)
        except Exception:
            pass

    try:
        res = monta(brief, cfg, chiedi=chiedi, log=log, avvisa=avvisa)
    except Exception as e:
        res = {"ok": False, "errore": str(e)[:300]}
    try:
        api_call(cfg, "POST", "/montaggio/fine", {k: res.get(k) for k in ("ok", "errore", "video", "cartella", "durata", "titolo", "descrizione", "copertina")}
                 | {"id": cmd.get("id", ""), "brief": brief, "revisioni": len(res.get("revisioni") or [])}, timeout=10)
    except Exception:
        pass
    if parla:
        parla("Il video è pronto, Capo. Te lo apro: se ti piace dimmi di pubblicarlo." if res.get("ok") else f"Il montaggio non è riuscito: {res.get('errore', '')[:140]}")
    if res.get("ok") and os.name == "nt" and cfg.get("montaggio_apri", True):
        try:
            os.startfile(res["video"])  # anteprima nel lettore del PC
        except Exception:
            pass
    return res


def main(argv=None) -> int:
    import argparse
    ap = argparse.ArgumentParser(description="Kestra: montaggio video con più agenti")
    ap.add_argument("sorgenti", nargs="*", help="video o cartelle da montare")
    ap.add_argument("--brief", default="video verticale per TikTok, 30 secondi", help="cosa vuoi (formato, durata, tono)")
    ap.add_argument("--dati", default="", help="cartella dati (predefinita E:\\kestra_data)")
    ap.add_argument("--senza-server", action="store_true", help="niente modelli: piano automatico, nessun giudizio visivo")
    a = ap.parse_args(argv)
    for flusso in (sys.stdout, sys.stderr):  # su Windows con l'uscita rediretta (cp1252) le emoji del post facevano crash
        try:
            flusso.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    cfg = {}
    cfg_path = Path(__file__).resolve().parent / "config.local.json"
    if cfg_path.exists():
        try:
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        except ValueError:
            cfg = {}
    if a.dati:
        cfg["kestra_data"] = a.dati
    chiedi = None
    if not a.senza_server and cfg.get("server_url") and cfg.get("server_token"):
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from jarvis_desktop import api_call  # noqa: E402
        chiedi = lambda percorso, payload: api_call(cfg, "POST", percorso, payload, timeout=150)  # noqa: E731
    res = monta(a.brief, cfg, sorgenti=a.sorgenti, chiedi=chiedi)
    print(json.dumps({k: v for k, v in res.items() if k not in ("piano", "rapporto")}, ensure_ascii=False, indent=1))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
