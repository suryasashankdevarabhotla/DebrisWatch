@echo off
setlocal
cd /d "%~dp0"
title DebrisWatch - BRUNO
echo DebrisWatch - BRUNO Mission Assistant
echo First run installs dependencies in this folder and builds the web app.
where node >nul 2>nul || goto :tools
where npm.cmd >nul 2>nul || goto :tools
if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv .venv || python -m venv .venv || goto :tools
)
if not exist ".venv\bruno-installed" (
  ".venv\Scripts\python.exe" -m pip install -r backend\requirements.txt || goto :fail
  echo installed > ".venv\bruno-installed"
)
pushd frontend
if not exist "node_modules\vite\bin\vite.js" (
  call npm.cmd ci --no-audit --no-fund || goto :fail
)
if not exist "dist\index.html" (
  call npm.cmd run build || goto :fail
)
popd
".venv\Scripts\python.exe" -c "import socket,sys; sys.exit(any(socket.socket().connect_ex(('127.0.0.1',p)) == 0 for p in (4173,8000)))"
if errorlevel 1 (
  echo Port 4173 or 8000 is in use. Close your old development server before starting this copy.
  goto :fail
)
start "DebrisWatch API" ".venv\Scripts\python.exe" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
start "DebrisWatch web" /D "%CD%\frontend" node node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4173 --strictPort
".venv\Scripts\python.exe" -c "import time,socket,sys; sys.exit(not any((time.sleep(0.5) or all(socket.socket().connect_ex(('127.0.0.1',p)) == 0 for p in (4173,8000))) for _ in range(60)))"
if errorlevel 1 goto :fail
start "" "http://127.0.0.1:4173/"
exit /b 0
:tools
echo Install Python 3.12 and Node.js 24 with npm. Then reopen this file.
:fail
echo Startup stopped. Check the messages above and the two server windows, if opened.
pause
exit /b 1
