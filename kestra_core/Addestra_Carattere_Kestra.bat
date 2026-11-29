@echo off
chcp 65001 >nul
setlocal

echo === Addestramento del carattere di Kestra (LoRA sulla RTX 5070) ===
set "REPO_DIR=E:\Jarvis-Cast"
set "PY=E:\kestra_venv\Scripts\python.exe"

if not exist "%PY%" (
    echo [ERRORE] Non trovato %PY%. Verifica che E:\kestra_venv sia installato.
    pause
    exit /b 1
)

echo.
echo Kestra sul PC si spegne per circa 30-60 minuti: la scheda video serve tutta all'addestramento.
echo Telefono e web continuano a rispondere con i modelli cloud. Alla fine si riaccende da sola.
echo I ricordi e gli adattatori vecchi non vengono cancellati. Non cliccare dentro questa finestra: Windows la mette in pausa.
echo.
pause

echo [1/3] Spengo il Cervello Unico...
rem Lucchetto: finche c'e, il supervisore non riaccende il cervello sulla GPU occupata (diagnosi 28/11).
echo addestramento> "E:\kestra_data\addestramento.lock"
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name like 'python%%'\" | Where-Object { $_.CommandLine -like '*kestra_core.brain_server*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
timeout /t 5 /nobreak >nul

echo [2/3] Addestro il carattere sui ricordi...
cd /d "%REPO_DIR%"
"%PY%" -m kestra_core.lora_trainer %*
set "ESITO=%ERRORLEVEL%"

echo [3/3] Riaccendo il Cervello Unico...
rem Solo il Cervello: il tunnel resta quello gia acceso (il .vbs ne avvierebbe un secondo).
cd /d "%REPO_DIR%"
del "E:\kestra_data\addestramento.lock" >nul 2>&1
rem Se il supervisore e acceso riaccende lui il cervello: un secondo avvio litigherebbe per la stessa porta.
powershell -NoProfile -Command "if (Get-CimInstance Win32_Process -Filter \"Name like 'python%%'\" | Where-Object { $_.CommandLine -like '*supervisore_cervello*' }) { exit 1 } else { exit 0 }"
if not errorlevel 1 start "" "E:\kestra_venv\Scripts\pythonw.exe" -m kestra_core.brain_server --mode vision

if "%ESITO%"=="0" (
    echo [OK] Fatto. Al riavvio Kestra usa il nuovo carattere. Per tornare al modello base: KESTRA_NO_LORA=1.
) else (
    echo [ERRORE] Addestramento non riuscito ^(codice %ESITO%^): Kestra riparte col carattere di prima.
)
pause
