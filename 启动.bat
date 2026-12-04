@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "JIYI_CORPUS_DIR=%~dp0corpus"
if not defined PORT set "PORT=8760"

set "PY="
where py >nul 2>nul
if %ERRORLEVEL%==0 set "PY=py -3"
if not defined PY (
  where python >nul 2>nul
  if %ERRORLEVEL%==0 set "PY=python"
)
if not defined PY if exist "%LocalAppData%\Programs\Python\Python313\python.exe" set "PY=%LocalAppData%\Programs\Python\Python313\python.exe"
if not defined PY (
  echo Python 3 was not found.
  echo Install it from https://www.python.org/downloads/
  echo During setup, check "Add python.exe to PATH".
  pause
  exit /b 1
)

if not exist "app\requirements.txt" (
  echo The app folder was not found. Keep this file inside the Jiyi folder.
  pause
  exit /b 1
)

if not exist "app\.venv\Scripts\python.exe" (
  echo Creating virtual environment...
  %PY% -m venv "app\.venv"
  if errorlevel 1 (
    echo Failed to create the virtual environment.
    pause
    exit /b 1
  )
)

set "VENV_PY=%~dp0app\.venv\Scripts\python.exe"
if not exist "%VENV_PY%" (
  echo Virtual environment python was not found.
  pause
  exit /b 1
)

"%VENV_PY%" -m pip install -q -r "app\requirements.txt"
if errorlevel 1 (
  echo Failed to install dependencies.
  pause
  exit /b 1
)

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 http://127.0.0.1:%PORT%/api/health; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %ERRORLEVEL%==0 (
  start "" "http://127.0.0.1:%PORT%"
  exit /b 0
)

start "" /min powershell -NoProfile -Command "for ($i=0; $i -lt 45; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 http://127.0.0.1:%PORT%/api/health; if ($r.StatusCode -eq 200) { Start-Process 'http://127.0.0.1:%PORT%'; break } } catch {} Start-Sleep -Seconds 1 }"

cd /d "%~dp0app"
set "PYTHONPATH=%CD%"
echo Starting Jiyi. The page will open in your browser when ready.
echo Keep this window open while using it. Close the window to stop.
"%VENV_PY%" -m uvicorn jiyi.main:app --host 127.0.0.1 --port %PORT%
if errorlevel 1 pause
