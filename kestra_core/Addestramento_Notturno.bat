@echo off
chcp 65001 >nul
setlocal
rem Addestramento notturno del carattere di Kestra (lo avvia l'Utilita di pianificazione di Windows).
rem Riaddestra SOLO se ci sono almeno 20 ricordi, chat o lezioni nuove dall'ultima volta.
rem Spegne il Cervello Unico, addestra (2 passate, circa 25 minuti), lo riaccende. Tutto nel log:
rem E:\kestra_data\addestramento.log

set "REPO_DIR=E:\Jarvis-Cast"
set "PY=E:\kestra_venv\Scripts\python.exe"
cd /d "%REPO_DIR%"

"%PY%" -X utf8 -m kestra_core.lora_trainer --controlla-novita 20
if errorlevel 3 (
    echo Niente di nuovo da imparare stanotte.
    exit /b 0
)

powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name like 'python%%'\" | Where-Object { $_.CommandLine -like '*kestra_core.brain_server*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
timeout /t 5 /nobreak >nul

"%PY%" -X utf8 -m kestra_core.lora_trainer --epoche 2
set "ESITO=%ERRORLEVEL%"

rem Solo il Cervello: il tunnel resta quello gia acceso (il .vbs ne avvierebbe un secondo).
cd /d "%REPO_DIR%"
start "" "E:\kestra_venv\Scripts\pythonw.exe" -m kestra_core.brain_server --mode vision
exit /b %ESITO%
