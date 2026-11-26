@echo off
title Kestra OS - Installazione
cd /d "%~dp0"
echo Kestra OS: Kestra diventa il desktop di Windows (cartelle di app, sfera, mani e volto dalla webcam).
echo Windows resta sotto: programmi, file e barra delle applicazioni restano tutti dove sono.
echo.

set "PY="
if exist "%LOCALAPPDATA%\Python\bin\python.exe" set "PY=%LOCALAPPDATA%\Python\bin\python.exe"
if not defined PY (
    for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do (
        if exist "%%D\python.exe" set "PY=%%D\python.exe"
    )
)
if not defined PY set "PY=py"
set "PYW=%PY:python.exe=pythonw.exe%"
if "%PY%"=="py" set "PYW=pyw"

echo Installo i componenti (una volta sola, qualche minuto)...
"%PY%" -m pip install --upgrade pywebview psutil pillow keyboard certifi pycaw comtypes numpy opencv-python mediapipe faster-whisper sounddevice edge-tts
if %errorlevel% neq 0 (
    echo.
    echo Installazione non riuscita. Controlla la connessione e riprova.
    pause
    exit /b 1
)

reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "KestraOS" /t REG_SZ /d "\"%PYW%\" \"%~dp0kestra_os.py\"" /f >nul
start "" "%PYW%" "%~dp0kestra_os.py"

echo.
echo [OK] Kestra OS acceso e impostato all'avvio di Windows.
echo  - Le app sono nelle cartelle a sinistra; scrivi ovunque per cercarle o chiedere a Kestra.
echo  - Impostazioni (ingranaggio in alto a destra): registra il tuo volto, gesti, modalita totale.
echo  - Uscita di sicurezza: Ctrl+Alt+Fine. Per toglierlo del tutto: Disinstalla_Kestra_OS.bat
timeout /t 8 >nul
