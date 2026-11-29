@echo off
chcp 65001 >nul
setlocal

echo === Installazione Avvio Automatico: Kestra Cervello Unico (RTX 5070) ===
set "REPO_DIR=E:\Jarvis-Cast"
set "PYW=E:\kestra_venv\Scripts\pythonw.exe"
set "VBS=%REPO_DIR%\kestra_core\avvia_cervello_silenzioso.vbs"

if not exist "%PYW%" (
    echo [ERRORE] Non trovato %PYW%. Verifica che E:\kestra_venv sia installato.
    pause
    exit /b 1
)

> "%VBS%" (
    echo Set WshShell = CreateObject("WScript.Shell"^)
    echo WshShell.CurrentDirectory = "%REPO_DIR%"
    echo WshShell.Run """%PYW%"" -m kestra_core.supervisore_cervello --mode vision", 0, False
    echo WshShell.Run """%PYW%"" -m kestra_core.tunnel_kestra --port 47850", 0, False
)

where cloudflared >nul 2>&1
if errorlevel 1 (
    echo [INFO] cloudflared non trovato: lo installo con winget per il tunnel verso il Worker...
    winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
)

reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "KestraCervelloUnico" /t REG_SZ /d "wscript.exe \"%VBS%\"" /f >nul

echo [OK] Kestra Cervello Unico registrato all'avvio automatico di Windows!
echo      Un supervisore lo riaccende se si spegne; log in E:\kestra_data\logs\cervello.log
echo      Avvio immediato in background in corso...
wscript.exe "%VBS%"
echo [OK] Attivo in background su http://127.0.0.1:47850 (e su LAN porta 47850).
echo      Tunnel Cloudflare avviato: il Worker riceve da solo l'indirizzo e usa SOLO il modello locale.
echo      Per rimuoverlo esegui Disinstalla_Cervello_Avvio.bat.
pause
