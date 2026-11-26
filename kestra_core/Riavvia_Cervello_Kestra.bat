@echo off
chcp 65001 >nul
setlocal

echo === Riavvio del Cervello Unico di Kestra (RTX 5070) ===
set "REPO_DIR=E:\Jarvis-Cast"
set "PY=E:\kestra_venv\Scripts\python.exe"

echo [1/2] Spengo il Cervello Unico (i ricordi restano su disco)...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name like 'python%%'\" | Where-Object { $_.CommandLine -like '*kestra_core.brain_server*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
timeout /t 5 /nobreak >nul

echo [2/2] Lo riaccendo con il codice aggiornato...
rem Solo il Cervello: il tunnel resta quello gia acceso (il .vbs ne avvierebbe un secondo).
cd /d "%REPO_DIR%"
start "" "E:\kestra_venv\Scripts\pythonw.exe" -m kestra_core.brain_server --mode vision
echo [OK] Fatto. Il modello si carica in circa un minuto, poi Kestra risponde su http://127.0.0.1:47850
timeout /t 8 >nul
