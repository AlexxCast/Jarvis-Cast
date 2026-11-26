#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Controlli di sistema di Kestra OS (26/11/2026, "Viola Lab").

Alessio: "la gestione di sistema nella barra start, non deve prendere così tanto spazio": volume con mixer per app,
Wi-Fi con le reti da toccare, Bluetooth e le impostazioni rapide a portata di mano. Le usa la Barra Start
(kestra_barra.py) dalle sue finestrelle sopra le icone.

Tutto quello che si può fare senza diritti di amministratore:
- audio: volume generale, muto, volume e muto di ogni app (pycaw), uscita predefinita (IPolicyConfig);
- Wi-Fi: reti visibili, collegati / scollega con netsh (anche reti nuove con password: profilo temporaneo);
- Bluetooth e Wi-Fi accesi/spenti, modalità aereo: radio di Windows (WinRT da PowerShell);
- Bluetooth: dispositivi associati e collegati (PnP); per collegarne uno Windows non ha un comando pubblico, quindi
  si apre la pagina Bluetooth delle Impostazioni;
- luminosità (solo schermi che la espongono, cioè i portatili), risparmio energia (schema di alimentazione),
  tasti multimediali, pagine delle Impostazioni di Windows.

Le funzioni di lettura del testo di netsh sono pure e provate in test_sistema.py (Windows in italiano e in inglese).
"""

import json
import os
import re
import subprocess
import sys
import threading
from xml.sax.saxutils import escape

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
IS_WIN = os.name == "nt"


def _run(args, timeout=12) -> str:
    """Comando di Windows senza finestra; ritorna l'uscita (vuota se fallisce)."""
    if not IS_WIN:
        return ""
    try:
        r = subprocess.run(args, capture_output=True, timeout=timeout, creationflags=NO_WINDOW)
        raw = r.stdout or b""
        for enc in ("utf-8", "cp850", "cp1252"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        return raw.decode("utf-8", "replace")
    except Exception:
        return ""


def _ps(script: str, timeout=15) -> str:
    return _run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
                 "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + script], timeout)


# ───────────────────────── Wi-Fi (netsh) ─────────────────────────

def _kv(line: str):
    if ":" not in line:
        return None, None
    k, v = line.split(":", 1)
    return k.strip(), v.strip()


def _pct(v: str):
    m = re.search(r"(\d{1,3})\s*%", v or "")
    return int(m.group(1)) if m else None


CONNECTED = {"connected", "connesso", "connessa", "verbunden", "connecté"}


def parse_interfaces(text: str) -> dict:
    """`netsh wlan show interfaces` → {"ssid", "signal", "connected", "name"} (qualsiasi lingua di Windows)."""
    out = {"ssid": "", "signal": None, "connected": False, "name": ""}
    for line in (text or "").splitlines():
        k, v = _kv(line)
        if k is None:
            continue
        kl = k.lower()
        if not out["name"] and kl in ("name", "nome"):
            out["name"] = v
        elif kl == "ssid":
            out["ssid"] = v
        elif v.lower() in CONNECTED:
            out["connected"] = True
        elif out["signal"] is None and re.fullmatch(r"\d{1,3}\s*%", v):
            out["signal"] = _pct(v)
    if not out["ssid"]:
        out["connected"] = False
    return out


def parse_networks(text: str) -> list:
    """`netsh wlan show networks mode=bssid` → [{"ssid", "signal", "secure"}], la più forte per nome, in ordine."""
    nets, cur = {}, None
    for line in (text or "").splitlines():
        m = re.match(r"^\s*SSID\s+\d+\s*:\s*(.*)$", line)
        if m:
            name = m.group(1).strip()
            cur = nets.setdefault(name, {"ssid": name, "signal": 0, "secure": True}) if name else None
            continue
        if cur is None:
            continue
        k, v = _kv(line)
        if k is None:
            continue
        if re.fullmatch(r"\d{1,3}\s*%", v):  # "Segnale : 90%" (non "Utilizzo canale : 22 (8 %)")
            cur["signal"] = max(cur["signal"], _pct(v))
        vl = v.lower()
        kl = k.lower()
        if kl.startswith(("authentication", "autenticazione")):
            cur["secure"] = not (vl in ("open", "aperta", "aperto", "offen", "ouvrir"))
    return sorted(nets.values(), key=lambda n: -n["signal"])


def parse_profiles(text: str) -> set:
    """`netsh wlan show profiles` → nomi delle reti già salvate (righe "Tutti i profili utente : nome")."""
    out = set()
    for line in (text or "").splitlines():
        k, v = _kv(line)
        if k and v and "profil" in k.lower():
            out.add(v)
    return out


def wifi_profile_xml(ssid: str, password: str = "") -> str:
    """Profilo WLAN di Windows per una rete nuova (WPA2-Personal, o aperta se non c'è password)."""
    name = escape(ssid)
    hexname = ssid.encode("utf-8").hex().upper()
    if password:
        sec = ("<security><authEncryption><authentication>WPA2PSK</authentication><encryption>AES</encryption>"
               "<useOneX>false</useOneX></authEncryption><sharedKey><keyType>passPhrase</keyType><protected>false</protected>"
               f"<keyMaterial>{escape(password)}</keyMaterial></sharedKey></security>")
    else:
        sec = "<security><authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption></security>"
    return ('<?xml version="1.0"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">'
            f"<name>{name}</name><SSIDConfig><SSID><hex>{hexname}</hex><name>{name}</name></SSID></SSIDConfig>"
            "<connectionType>ESS</connectionType><connectionMode>auto</connectionMode>"
            f"<MSM>{sec}</MSM></WLANProfile>")


def wifi_state() -> dict:
    cur = parse_interfaces(_run(["netsh", "wlan", "show", "interfaces"]))
    nets = parse_networks(_run(["netsh", "wlan", "show", "networks", "mode=bssid"]))
    known = parse_profiles(_run(["netsh", "wlan", "show", "profiles"]))
    for n in nets:
        n["known"] = n["ssid"] in known
        n["connected"] = cur["connected"] and n["ssid"] == cur["ssid"]
    return {"current": cur, "networks": nets[:12], "radio": radio_state().get("WiFi")}


def wifi_connect(ssid: str, password: str = "") -> dict:
    """Si collega a una rete. Se Windows non la conosce, prima salva il profilo (con la password data)."""
    ssid = str(ssid or "").strip()
    if not ssid:
        return {"ok": False, "msg": "Rete senza nome"}
    known = parse_profiles(_run(["netsh", "wlan", "show", "profiles"]))
    if ssid not in known:
        import tempfile
        path = os.path.join(tempfile.gettempdir(), "kestra_wifi.xml")
        try:
            with open(path, "w", encoding="utf-8") as f:
                f.write(wifi_profile_xml(ssid, password))
            _run(["netsh", "wlan", "add", "profile", f"filename={path}", "user=current"])
        finally:
            try:
                os.remove(path)  # la password non resta in un file
            except OSError:
                pass
    out = _run(["netsh", "wlan", "connect", f"name={ssid}", f"ssid={ssid}"])
    ok = bool(out) and not re.search(r"(error|errore|non .*riuscit|failed|impossibile)", out, re.I)
    return {"ok": ok, "msg": out.strip()[:200]}


def wifi_disconnect() -> dict:
    return {"ok": bool(_run(["netsh", "wlan", "disconnect"]))}


# ───────────────────────── radio: Wi-Fi, Bluetooth, aereo (WinRT) ─────────────────────────

_RADIO_PS = r"""
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$g=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
function Aw($t,$r){$x=$g.MakeGenericMethod($r).Invoke($null,@($t));$x.Wait(-1)|Out-Null;$x.Result}
[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime]|Out-Null
[Windows.Devices.Radios.RadioAccessStatus,Windows.System.Devices,ContentType=WindowsRuntime]|Out-Null
[Windows.Devices.Radios.RadioState,Windows.System.Devices,ContentType=WindowsRuntime]|Out-Null
Aw ([Windows.Devices.Radios.Radio]::RequestAccessAsync()) ([Windows.Devices.Radios.RadioAccessStatus])|Out-Null
$rs=Aw ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
"""


def radio_state() -> dict:
    """{"WiFi": True/False, "Bluetooth": True/False} (manca la chiave se il PC non ha quella radio)."""
    out = _ps(_RADIO_PS + "$rs|%{ $_.Kind.ToString()+'='+$_.State.ToString() }")
    st = {}
    for line in out.splitlines():
        if "=" in line:
            k, v = line.strip().split("=", 1)
            st[k] = v.strip().lower() == "on"
    return st


def set_radio(kind: str, on: bool) -> dict:
    """kind: "WiFi", "Bluetooth" o "all" (modalità aereo = tutte spente)."""
    want = "On" if on else "Off"
    flt = "" if kind == "all" else f"|?{{$_.Kind -eq '{'WiFi' if kind.lower() in ('wifi', 'wi-fi') else 'Bluetooth'}'}}"
    _ps(_RADIO_PS + f"$rs{flt}|%{{ Aw ($_.SetStateAsync('{want}')) ([Windows.Devices.Radios.RadioAccessStatus])|Out-Null }}")
    return {"ok": True, "radio": radio_state()}


# ───────────────────────── Bluetooth: dispositivi ─────────────────────────

def bt_devices() -> list:
    """Dispositivi Bluetooth associati: [{"name", "connected"}]. Lettura sola (Windows non dà un comando per collegarli)."""
    script = (
        "$k='{83DA6326-97A6-4088-9453-A1923F573B29} 15';"
        "Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | ?{ $_.InstanceId -like 'BTHENUM\\{0000*' -or $_.InstanceId -like 'BTHLE\\DEV_*' -or $_.InstanceId -like 'BTHENUM\\DEV_*' } |"
        " %{ $c=(Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName $k -ErrorAction SilentlyContinue).Data;"
        " [pscustomobject]@{name=$_.FriendlyName; connected=[bool]$c} } | ConvertTo-Json -Compress")
    out = _ps(script, timeout=20).strip()
    return parse_bt_json(out)


def parse_bt_json(out: str) -> list:
    """Uscita di ConvertTo-Json (un oggetto o una lista) → elenco senza doppioni, collegati per primi."""
    try:
        data = json.loads(out) if out else []
    except ValueError:
        return []
    if isinstance(data, dict):
        data = [data]
    seen, res = {}, []
    for d in data or []:
        name = str((d or {}).get("name") or "").strip()
        if not name or re.search(r"(enumerator|protocol|service|servizio|avrcp|transport|gatt)", name, re.I):
            continue
        if name in seen:
            seen[name]["connected"] = seen[name]["connected"] or bool(d.get("connected"))
            continue
        seen[name] = {"name": name, "connected": bool(d.get("connected"))}
        res.append(seen[name])
    return sorted(res, key=lambda x: (not x["connected"], x["name"].lower()))


# ───────────────────────── audio (pycaw) ─────────────────────────

_PIP_TRIED = set()


_TLS = threading.local()


def _pycaw():
    """pycaw se c'è; se manca lo installa una volta in sottofondo (come certifi in jarvis_desktop.py)."""
    try:
        from pycaw import pycaw as pc  # noqa: F401
        if not getattr(_TLS, "com", False):  # ogni thread che parla con l'audio di Windows deve avviare COM
            import comtypes
            comtypes.CoInitialize()
            _TLS.com = True
        return pc
    except Exception:
        if "pycaw" not in _PIP_TRIED and IS_WIN:
            _PIP_TRIED.add("pycaw")
            threading.Thread(target=lambda: _run([sys.executable, "-m", "pip", "install", "--user", "-q", "pycaw", "comtypes"], 300),
                             daemon=True).start()
        return None


def _endpoint(pc):
    from ctypes import POINTER, cast
    from comtypes import CLSCTX_ALL
    dev = pc.AudioUtilities.GetSpeakers()
    ep = getattr(dev, "EndpointVolume", None)  # pycaw recenti
    if ep is not None:
        return ep
    return cast(dev.Activate(pc.IAudioEndpointVolume._iid_, CLSCTX_ALL, None), POINTER(pc.IAudioEndpointVolume))


# nomi leggibili per i processi più comuni nel mixer
APP_NAMES = {"pythonw.exe": "Kestra", "python.exe": "Kestra", "chrome.exe": "Chrome", "msedge.exe": "Edge", "firefox.exe": "Firefox",
             "spotify.exe": "Spotify", "discord.exe": "Discord", "steam.exe": "Steam", "vlc.exe": "VLC", "teams.exe": "Teams",
             "ms-teams.exe": "Teams", "zoom.exe": "Zoom", "obs64.exe": "OBS", "whatsapp.exe": "WhatsApp", "telegram.exe": "Telegram",
             "msedgewebview2.exe": "Kestra OS"}


def app_label(proc: str) -> str:
    p = str(proc or "").lower()
    if p in APP_NAMES:
        return APP_NAMES[p]
    return re.sub(r"\.exe$", "", str(proc or "Sistema"), flags=re.I)[:24] or "Sistema"


def audio_master() -> dict:
    """Solo volume generale e muto (veloce: per l'icona della barra ogni pochi secondi)."""
    pc = _pycaw()
    if pc is None:
        return {"ok": False}
    try:
        ep = _endpoint(pc)
        return {"ok": True, "master": round(ep.GetMasterVolumeLevelScalar() * 100), "muted": bool(ep.GetMute())}
    except Exception:
        return {"ok": False}


def audio_state() -> dict:
    pc = _pycaw()
    if pc is None:
        return {"ok": False, "msg": "Sto installando il controllo audio (pycaw): riprova tra un minuto."}
    try:
        ep = _endpoint(pc)
        out = {"ok": True, "master": round(ep.GetMasterVolumeLevelScalar() * 100), "muted": bool(ep.GetMute()), "apps": [], "outputs": []}
        groups = {}
        for s in pc.AudioUtilities.GetAllSessions():
            name = s.Process.name() if s.Process else "Sistema"
            label = app_label(name) if s.Process else "Suoni di sistema"
            v = s.SimpleAudioVolume
            g = groups.setdefault(label, {"name": label, "key": label, "vol": round(v.GetMasterVolume() * 100), "muted": bool(v.GetMute())})
            g["vol"] = max(g["vol"], round(v.GetMasterVolume() * 100))
        out["apps"] = sorted(groups.values(), key=lambda a: (a["name"] != "Kestra", a["name"] == "Suoni di sistema", a["name"].lower()))[:8]
        out["outputs"] = audio_outputs(pc)
        return out
    except Exception as e:
        return {"ok": False, "msg": f"Audio non leggibile: {e}"}


def audio_outputs(pc=None) -> list:
    pc = pc or _pycaw()
    if pc is None:
        return []
    try:
        en = pc.AudioUtilities.GetDeviceEnumerator()
        default = en.GetDefaultAudioEndpoint(0, 1).GetId()  # eRender, eMultimedia
        col = en.EnumAudioEndpoints(0, 1)                   # eRender, DEVICE_STATE_ACTIVE
        res = []
        for i in range(col.GetCount()):
            d = col.Item(i)
            dev = pc.AudioUtilities.CreateDevice(d)
            res.append({"id": dev.id, "name": dev.FriendlyName, "default": dev.id == default})
        return res
    except Exception:
        return []


def set_master(vol=None, muted=None) -> dict:
    pc = _pycaw()
    if pc is None:
        return {"ok": False}
    ep = _endpoint(pc)
    if vol is not None:
        ep.SetMasterVolumeLevelScalar(max(0.0, min(1.0, float(vol) / 100)), None)
    if muted is not None:
        ep.SetMute(1 if muted else 0, None)
    return {"ok": True}


def set_app(key: str, vol=None, muted=None) -> dict:
    """Volume/muto di tutte le sessioni audio di un'app (key = nome mostrato nel mixer)."""
    pc = _pycaw()
    if pc is None:
        return {"ok": False}
    n = 0
    for s in pc.AudioUtilities.GetAllSessions():
        label = app_label(s.Process.name()) if s.Process else "Suoni di sistema"
        if label != key:
            continue
        v = s.SimpleAudioVolume
        if vol is not None:
            v.SetMasterVolume(max(0.0, min(1.0, float(vol) / 100)), None)
        if muted is not None:
            v.SetMute(1 if muted else 0, None)
        n += 1
    return {"ok": n > 0}


def set_output(dev_id: str) -> dict:
    """Uscita audio predefinita (altoparlanti, cuffie, HDMI) con l'interfaccia IPolicyConfig che usa Windows stesso."""
    try:
        import comtypes
        from comtypes import COMMETHOD, GUID, HRESULT
        from ctypes import c_void_p, c_wchar_p, c_int

        class IPolicyConfig(comtypes.IUnknown):
            _iid_ = GUID("{f8679f50-850a-41cf-9c72-430f290290c8}")
            _methods_ = [COMMETHOD([], HRESULT, n, (["in"], c_void_p, "a"), (["in"], c_void_p, "b")) for n in (
                "GetMixFormat", "GetDeviceFormat", "ResetDeviceFormat", "SetDeviceFormat", "GetProcessingPeriod",
                "SetProcessingPeriod", "GetShareMode", "SetShareMode", "GetPropertyValue", "SetPropertyValue")] + [
                COMMETHOD([], HRESULT, "SetDefaultEndpoint", (["in"], c_wchar_p, "id"), (["in"], c_int, "role")),
            ]
        comtypes.CoInitialize()
        pol = comtypes.CoCreateInstance(GUID("{870af99c-171d-4f9e-af0d-e63df40c2bc9}"), IPolicyConfig, comtypes.CLSCTX_ALL)
        for role in (0, 1, 2):  # console, multimedia, comunicazioni
            pol.SetDefaultEndpoint(dev_id, role)
        return {"ok": True}
    except Exception as e:
        open_settings("sound")
        return {"ok": False, "msg": f"Apro le impostazioni audio ({e})"}


# ───────────────────────── luminosità, energia, media, impostazioni ─────────────────────────

def brightness():
    out = _ps("(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue).CurrentBrightness", 8)
    m = re.search(r"\d+", out or "")
    return int(m.group(0)) if m else None  # None = schermo esterno senza controllo da Windows


def set_brightness(v: int) -> dict:
    v = max(0, min(100, int(v)))
    _ps(f"(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods).WmiSetBrightness(1,{v})|Out-Null", 8)
    return {"ok": True}


POWER_SAVER = "a1841308-3541-4fab-bc81-f71556f20b4a"
BALANCED = "381b4222-f694-41f0-9685-ff5bb260df2e"


def power_saver_on() -> bool:
    return POWER_SAVER in _run(["powercfg", "/getactivescheme"]).lower()


def set_power_saver(on: bool) -> dict:
    _run(["powercfg", "/setactive", POWER_SAVER if on else BALANCED])
    return {"ok": True, "on": power_saver_on()}


VK = {"play": 0xB3, "next": 0xB0, "prev": 0xB1, "stop": 0xB2}


def media(cmd: str) -> dict:
    """Tasti multimediali di Windows: vale per qualsiasi lettore (Joytify, Spotify, YouTube nel browser…)."""
    if not IS_WIN or cmd not in VK:
        return {"ok": False}
    import ctypes
    u = ctypes.windll.user32
    u.keybd_event(VK[cmd], 0, 0, 0)
    u.keybd_event(VK[cmd], 0, 2, 0)
    return {"ok": True}


SETTINGS = {"sound": "ms-settings:sound", "wifi": "ms-settings:network-wifi", "bluetooth": "ms-settings:bluetooth",
            "display": "ms-settings:display", "nightlight": "ms-settings:nightlight", "focus": "ms-settings:quiethours",
            "power": "ms-settings:powersleep", "notifications": "ms-settings:notifications", "all": "ms-settings:",
            "network": "ms-settings:network-status"}


def open_settings(page: str) -> dict:
    uri = SETTINGS.get(page, "ms-settings:")
    if IS_WIN:
        try:
            os.startfile(uri)  # noqa: S606 (pagina delle Impostazioni di Windows)
        except Exception:
            return {"ok": False}
    return {"ok": True}


def quick_state() -> dict:
    """Stato degli interruttori rapidi in una volta (per la finestrella ⚙)."""
    r = radio_state()
    return {"wifi": r.get("WiFi"), "bluetooth": r.get("Bluetooth"), "airplane": bool(r) and not any(r.values()),
            "saver": power_saver_on(), "brightness": brightness()}
