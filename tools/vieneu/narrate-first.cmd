@echo off
rem Truc Ly for the first 3 chapters of the public stories people open, made on this laptop.
rem Close the windows to stop; run again to carry on where it left off.
chcp 65001 >nul
cd /d "%~dp0"
curl -s -m 5 http://127.0.0.1:5063/healthz >nul 2>&1 || start "Giong Truc Ly" /min /belownormal .venv\Scripts\python.exe sidecar.py --port 5063
:wait
curl -s -m 5 http://127.0.0.1:5063/healthz >nul 2>&1 || (ping -n 6 127.0.0.1 >nul & goto wait)
cd /d "%~dp0..\..\apps\api"
call npx tsx src/scripts/narrate-first.ts %*
pause
