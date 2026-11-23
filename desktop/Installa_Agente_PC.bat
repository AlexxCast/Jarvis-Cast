@echo off
title Kestra Desktop - Installa agente del PC
cd /d "%~dp0"
echo Installo i componenti per far usare il PC a Kestra passo passo (una volta sola)...
echo.

set "PY="
if exist "%LOCALAPPDATA%\Python\bin\python.exe" set "PY=%LOCALAPPDATA%\Python\bin\python.exe"
if not defined PY (
    for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do (
        if exist "%%D\python.exe" set "PY=%%D\python.exe"
    )
)
if not defined PY set "PY=py"

"%PY%" -m pip install --upgrade uiautomation psutil certifi pillow
if %errorlevel% neq 0 (
    echo.
    echo Installazione non riuscita. Controlla la connessione e riprova.
    pause
    exit /b 1
)
echo.
echo Fatto. Riavvia Kestra Desktop: ora puoi dire "Kestra, sul PC scrivi in Word..." o "Kestra, sul PC leggimi lo schermo".
pause
