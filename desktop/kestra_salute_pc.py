#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Salute del PC per Kestra (28/11/2026). Alessio: "se ci sono situazioni impreviste accendersi da sola e dirmi:
il computer ha smesso di funzionare per motivo X".

Ogni pochi minuti il battito del PC porta al server:
- spazio libero su C: (su Ghideon C: è quasi pieno: sotto i 5 GB Windows e i programmi iniziano a bloccarsi);
- temperatura della scheda video (nvidia-smi, se c'è);
- una sola volta dopo l'avvio, PERCHÉ il PC si era spento l'ultima volta, letto dal Registro eventi di Windows:
  41 Kernel-Power = spento di colpo (corrente, blocco, tasto tenuto premuto), 6008 = arresto imprevisto,
  1001 BugCheck = schermata blu, 1074 = spegnimento normale chiesto da qualcuno (nessun avviso).
Il server decide se avvisare (server/src/pc_salute.js). Solo librerie standard, niente diritti di amministratore.
"""

import os
import re
import shutil
import subprocess
import time

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_cache = {"at": 0.0, "data": {}}
_boot_report = {"sent": False}


def _run(args, timeout=8) -> str:
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout, creationflags=NO_WINDOW,
                           encoding="utf-8", errors="replace")
        return r.stdout or ""
    except Exception:
        return ""


def disk_free_gb(path: str = "C:\\") -> float:
    try:
        return round(shutil.disk_usage(path).free / 1024 ** 3, 1)
    except Exception:
        return -1.0


def parse_gpu_temp(text: str):
    m = re.search(r"(\d{2,3})", text or "")
    return int(m.group(1)) if m else None


def gpu_temp():
    if os.name != "nt" or not shutil.which("nvidia-smi"):
        return None
    return parse_gpu_temp(_run(["nvidia-smi", "--query-gpu=temperature.gpu", "--format=csv,noheader,nounits"]))


REASONS = {
    "41": "spento di colpo senza chiudere Windows (corrente saltata, blocco totale o tasto di accensione tenuto premuto)",
    "6008": "arresto imprevisto di Windows",
    "1001": "schermata blu (errore grave di Windows o di un driver)",
}


def parse_last_events(xml_text: str) -> list:
    """Dal testo di wevtutil (formato testo) → [{id, at}] dal più recente."""
    out = []
    for block in re.split(r"\n(?=Event\[\d+\])", xml_text or ""):
        eid = re.search(r"(?:Event ID|ID evento):\s*(\d+)", block)
        when = re.search(r"(?:Date|Data):\s*(\S+)", block)
        if eid:
            out.append({"id": eid.group(1), "at": when.group(1) if when else ""})
    return out


def last_crash():
    """Perché il PC si era spento l'ultima volta prima di questo avvio (solo se è stato un imprevisto)."""
    if os.name != "nt":
        return None
    q = "*[System[(EventID=41 or EventID=6008 or EventID=1001 or EventID=1074)]]"
    events = parse_last_events(_run(["wevtutil", "qe", "System", "/q:" + q, "/c:3", "/rd:true", "/f:text"], timeout=12))
    if not events:
        return None
    first = events[0]
    if first["id"] == "1074":
        return None  # l'ultimo spegnimento era normale
    return {"kind": first["id"], "at": first["at"], "why": REASONS.get(first["id"], "spegnimento imprevisto")}


def health(every_s: float = 300.0) -> dict:
    """Valori da aggiungere al battito: ricalcolati al massimo ogni 5 minuti (nvidia-smi e wevtutil costano)."""
    now = time.time()
    if now - _cache["at"] >= every_s:
        data = {"diskFreeGb": disk_free_gb()}
        t = gpu_temp()
        if t is not None:
            data["gpuTemp"] = t
        _cache.update(at=now, data=data)
    out = dict(_cache["data"])
    if not _boot_report["sent"]:
        _boot_report["sent"] = True
        crash = last_crash()
        if crash:
            out["crash"] = crash
    return out
