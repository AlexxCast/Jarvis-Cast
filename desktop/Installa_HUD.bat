@echo off
title Kestra Desktop - Installa HUD
cd /d "%~dp0"
echo Installo i componenti per avere Kestra sempre sopra lo schermo (HUD) (una volta sola)...
echo.

set "PY="
if exist "%LOCALAPPDATA%\Python\bin\python.exe" set "PY=%LOCALAPPDATA%\Python\bin\python.exe"
if not defined PY (
    for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do (
        if exist "%%D\python.exe" set "PY=%%D\python.exe"
    )
)
if not defined PY set "PY=py"

"%PY%" -m pip install --upgrade pywebview keyboard certifi edge-tts
if %errorlevel% neq 0 (
    echo.
    echo Installazione non riuscita. Controlla la connessione e riprova.
    pause
    exit /b 1
)
echo.
echo Fatto. Riavvia Kestra Desktop: il logo di Kestra compare in alto a destra, sopra tutte le finestre.
pause
