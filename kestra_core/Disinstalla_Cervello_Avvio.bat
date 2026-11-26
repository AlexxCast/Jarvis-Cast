@echo off
chcp 65001 >nul
echo === Rimozione Avvio Automatico: Kestra Cervello Unico ===
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "KestraCervelloUnico" /f >nul 2>&1
taskkill /f /im cloudflared.exe >nul 2>&1
echo [OK] Avvio automatico di Kestra Cervello Unico rimosso.
pause
