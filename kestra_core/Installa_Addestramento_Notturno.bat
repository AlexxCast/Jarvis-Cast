@echo off
chcp 65001 >nul
echo === Kestra: addestramento automatico ogni notte alle 3:30 ===
schtasks /Create /TN "Kestra\AddestramentoNotturno" /TR "\"E:\Jarvis-Cast\kestra_core\Addestramento_Notturno.bat\"" /SC DAILY /ST 03:30 /F
if errorlevel 1 (
    echo [ERRORE] Attivita non creata.
) else (
    echo [OK] Ogni notte alle 3:30, se il PC e acceso e ci sono cose nuove, Kestra si riaddestra da sola.
    echo      Per toglierlo: schtasks /Delete /TN "Kestra\AddestramentoNotturno" /F
)
pause
