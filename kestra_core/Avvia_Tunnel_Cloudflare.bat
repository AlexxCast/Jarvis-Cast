@echo off
chcp 65001 >nul
echo === Tunnel Cloudflare verso Kestra Cervello Unico (127.0.0.1:47850) ===

where cloudflared >nul 2>&1
if errorlevel 1 (
    echo [INFO] cloudflared non trovato: provo a installarlo con winget...
    winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
    echo [INFO] Se appena installato, chiudi e riapri questo script per aggiornare il PATH.
    pause
    exit /b 0
)

echo.
echo L'indirizzo https://....trycloudflare.com cambia a ogni avvio:
echo questo script lo comunica DA SOLO al Worker (niente copia nei Secrets).
echo Finche' resta aperto, Kestra risponde SOLO con il modello locale.
echo.
set "PY=E:\kestra_venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
cd /d "%~dp0.."
"%PY%" -m kestra_core.tunnel_kestra --port 47850
pause
