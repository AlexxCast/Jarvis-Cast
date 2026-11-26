@echo off
chcp 65001 >nul
echo === Kestra: addestramento automatico ogni mattina alle 6:00 ===
rem Alle 6:00; sveglia il PC se e in sospensione; se era spento parte appena lo riaccendi.
powershell -NoProfile -Command "$a = New-ScheduledTaskAction -Execute 'E:\Jarvis-Cast\kestra_core\Addestramento_Notturno.bat'; $t = New-ScheduledTaskTrigger -Daily -At 06:00; $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2); Register-ScheduledTask -TaskPath '\Kestra\' -TaskName 'AddestramentoNotturno' -Action $a -Trigger $t -Settings $s -Force | Out-Null"
if errorlevel 1 (
    echo [ERRORE] Attivita non creata.
) else (
    echo [OK] Ogni mattina alle 6:00 Kestra si riaddestra da sola se ci sono cose nuove.
    echo      Consiglio: la sera metti il PC in sospensione invece di spegnerlo.
    echo      Per toglierlo: schtasks /Delete /TN "Kestra\AddestramentoNotturno" /F
)
pause
