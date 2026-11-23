@echo off
title Kestra Desktop - Avvio
cd /d "%~dp0"

where git >nul 2>&1 && git pull --ff-only >nul 2>&1

set "PY="
set "PYW="

if exist "%LOCALAPPDATA%\Python\bin\python.exe" (
    set "PY=%LOCALAPPDATA%\Python\bin\python.exe"
    if exist "%LOCALAPPDATA%\Python\bin\pythonw.exe" set "PYW=%LOCALAPPDATA%\Python\bin\pythonw.exe"
)

if not defined PY (
    for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do (
        if exist "%%D\python.exe" (
            set "PY=%%D\python.exe"
            if exist "%%D\pythonw.exe" set "PYW=%%D\pythonw.exe"
        )
    )
)

if not defined PY (
    where python >nul 2>&1 && set "PY=python"
)

if not defined PY (
    py "%~dp0jarvis_desktop.py"
    if %errorlevel% neq 0 (
        echo Non trovo Python. Installa Python 3 e riprova.
        pause >nul
    )
    exit /b 0
)

if defined PYW (
    start "" "%PYW%" "%~dp0jarvis_desktop.py"
    exit /b 0
)

start "" "%PY%" "%~dp0jarvis_desktop.py"
exit /b 0
