# One-command local launcher for DebrisWatch (FastAPI :8000 + Vite Production PWA :4173)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Starting DebrisWatch FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
$py = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) { $py = "python" }
Start-Process -FilePath $py -ArgumentList "-m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000" -WorkingDirectory $Root

Write-Host "Starting DebrisWatch Production PWA Preview on http://127.0.0.1:4173/ ..." -ForegroundColor Cyan
$feDir = Join-Path $Root "frontend"
Start-Process -FilePath "node" -ArgumentList "node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4173 --strictPort" -WorkingDirectory $feDir

Start-Sleep -Seconds 2
Start-Process "http://127.0.0.1:4173/"
