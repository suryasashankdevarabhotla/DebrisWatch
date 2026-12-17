# Hosting & Deployment Guide

DebrisWatch supports two clean deployment tiers: **Static HTTPS PWA Hosting** (full core UI, globe, 15,774 OMM catalogue snapshot, saved conjunction scenarios/variants, re-entry exercises, and all 8 Hackathon Demos offline) and **Full Online Deployment** (adding FastAPI for dynamic custom TLE screening, 6×6 CCSDS API evaluation, custom trajectory screening, and Shapely LAEA re-entry simulation).

## 1. Static HTTPS PWA Hosting (Offline-Capable Core Demo)

Generating all three offline bundles (`offline-bundle.v1.json`, `master-bundle.v1.json`, `reentry-practice.v1.json`) and building `frontend/dist/` packages every UI view, Natural Earth II tile set, Cesium WebGL worker, and dataset cleanly inside `frontend/dist/`:

```powershell
.\.venv\Scripts\python.exe scripts\generate_offline_bundle.py
.\.venv\Scripts\python.exe scripts\generate_master_bundle.py
.\.venv\Scripts\python.exe scripts\generate_reentry_practice.py
Set-Location frontend
npm.cmd run build
```

- **Publish directory**: `frontend/dist` (`Cloudflare Pages`, `Vercel Static`, `Netlify`, `GitHub Pages`, or `Nginx TLS`).
- **HTTPS Requirement**: Service Workers (`sw.js`) and PWA installation on Android Chrome and Windows Edge/Chrome require **HTTPS** (or `http://127.0.0.1` / `http://localhost` locally).

## 2. Online FastAPI Deployment (Dynamic Screening, Custom TLEs & Live Feeds)

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
```

- **Reverse Proxy**: Forward `/api/*` on the same HTTPS origin to FastAPI port `8000`.
- **Feature Switches**:
  - `DEBRISWATCH_ENABLE_MASTER=0` disables `/api/v1/uncertainty/*`, `/api/v1/screening/global`, `/api/v1/intelligence/*`, `/api/v1/flight/*`, `/api/v1/history/*`, `/api/v1/ocean-marks`, `/api/v1/demos/bundle`.
  - `DEBRISWATCH_ENABLE_REENTRY=0` and `VITE_ENABLE_REENTRY=false` disable re-entry and ground exposure routes cleanly.
  - Optional telemetry feed: `DEBRISWATCH_HEALTH_FILE=<path-to-json>` supplies operator telemetry without code edits.
