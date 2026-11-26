@echo off
chcp 65001 >nul
echo === Avvio Cloudflare Tunnel verso Kestra Cervello Unico (127.0.0.1:47850) ===

where cloudflared >nul 2>&1
if errorlevel 1 (
    echo [INFO] cloudflared non trovato: provo a installarlo con winget...
    winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
    echo [INFO] Se appena installato, chiudi e riapri questo script per aggiornare il PATH.
    pause
    exit /b 0
)

echo.
echo Avvio tunnel HTTPS gratuito verso http://127.0.0.1:47850 ...
echo Copia l'indirizzo https://....trycloudflare.com che appare qui sotto
echo e incollalo nei Secrets del Worker Cloudflare come: LOCAL_BRAIN_URL
echo.
cloudflared tunnel --url http://127.0.0.1:47850
pause
