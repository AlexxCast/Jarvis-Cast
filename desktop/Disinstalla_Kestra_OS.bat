@echo off
title Kestra OS - Torna al desktop di Windows
cd /d "%~dp0"
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "KestraOS" /f >nul 2>&1
taskkill /FI "WINDOWTITLE eq Kestra OS" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Kestra Barra Start" /F >nul 2>&1

set "PY="
if exist "%LOCALAPPDATA%\Python\bin\python.exe" set "PY=%LOCALAPPDATA%\Python\bin\python.exe"
if not defined PY (
    for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do (
        if exist "%%D\python.exe" set "PY=%%D\python.exe"
    )
)
if not defined PY set "PY=py"
"%PY%" "%~dp0kestra_os.py" --ripristina

echo [OK] Kestra OS tolto: icone del desktop e barra delle applicazioni sono tornate come prima.
echo Il tuo volto registrato resta in kestra_os_volto.json: cancellalo se non ti serve piu.
timeout /t 6 >nul
