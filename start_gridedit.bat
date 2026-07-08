@echo off
setlocal
rem ============================================================
rem  gridedit Starter: Backend (FastAPI, :8010) + UI (Vite, :5180)
rem  Doppelklick genuegt. Bereits laufende Server werden erkannt
rem  und nicht doppelt gestartet.
rem ============================================================
cd /d "%~dp0"

echo === gridedit Starter ===

rem ---------- Backend (Port 8010) ----------
powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 8010 -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }" >nul 2>&1
if not errorlevel 1 (
    echo Backend laeuft bereits auf Port 8010 - wird nicht neu gestartet.
    goto ui
)
if not exist ".venv\Scripts\gridedit.exe" (
    echo.
    echo FEHLER: Die virtuelle Umgebung .venv fehlt oder gridedit ist nicht installiert:
    echo    python -m venv .venv
    echo    .venv\Scripts\pip install -e . -e ..\gridgen
    echo.
    pause
    exit /b 1
)
echo Starte Backend auf http://127.0.0.1:8010 ...
start "gridedit Backend" cmd /k ".venv\Scripts\gridedit.exe"

:ui
rem ---------- UI (Port 5180) ----------
powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 5180 -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }" >nul 2>&1
if not errorlevel 1 (
    echo UI laeuft bereits auf Port 5180 - wird nicht neu gestartet.
    goto browser
)
if not exist "ui\node_modules" (
    echo Hinweis: ui\node_modules fehlt - installiere einmalig die Abhaengigkeiten...
    pushd ui
    call npm install
    popd
)
echo Starte UI auf http://localhost:5180 ...
start "gridedit UI" cmd /k "cd /d ui && npm run dev"

:browser
rem ---------- warten, bis das Backend den Port oeffnet (max. ~60 s) ----------
echo Warte auf das Backend ...
for /l %%i in (1,1,60) do (
    powershell -NoProfile -Command "if (Get-NetTCPConnection -LocalPort 8010 -State Listen -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }" >nul 2>&1
    if not errorlevel 1 goto up
    ping -n 2 127.0.0.1 >nul
)
echo WARNUNG: Backend antwortet noch nicht - Fenster "gridedit Backend" pruefen.
:up
start "" http://localhost:5180/
echo.
echo Fertig: UI unter http://localhost:5180 (Backend: http://127.0.0.1:8010)
echo Zum Beenden einfach die beiden Serverfenster schliessen.
ping -n 6 127.0.0.1 >nul
endlocal
