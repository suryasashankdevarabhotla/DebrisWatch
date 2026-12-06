# Hosting & Deployment Guide

DebrisWatch supports two clean deployment tiers: **Static HTTPS PWA Demo Hosting** (full core demo + all 4 saved scenarios + all 4 tracking variants offline) and **Full Online Deployment** (adding FastAPI for custom TLE screening).

## 1. Static HTTPS PWA Hosting (Offline-Capable Core Demo)

Because `scripts/generate_offline_bundle.py` precomputes every saved scenario and tracking quality variant into `frontend/public/data/offline-bundle.v1.json` and `scripts/finalize_sw.mjs` precaches the complete `frontend/dist/` output (including Cesium workers and Natural Earth II tiles), you can host `frontend/dist/` on any static HTTPS host:

- **Targets**: Cloudflare Pages, GitHub Pages, Netlify, Vercel Static, Azure Static Web Apps, or Nginx over TLS.
- **Build command**:
  ```powershell
  .\.venv\Scripts\python.exe scripts\generate_offline_bundle.py
  cd frontend
  npm.cmd run build
  ```
- **Publish directory**: `frontend/dist`
- **Important HTTPS requirement**: Service Workers (`sw.js`) and PWA installation on Android Chrome / Windows Edge & Chrome require **HTTPS** in production (or `http://127.0.0.1` / `http://localhost` during local evaluation).
- **Compression**: Enable Brotli or Gzip on the static host (reduces `offline-bundle.v1.json` from ~7.1 MB raw to ~1 MB over the wire, and `cesium-*.js` from 4.26 MB to ~1.15 MB).

## 2. Online Backend Deployment (Required for Custom TLE Screening & Live Catalog Runs)

To enable **Custom TLE** screening (`POST /api/v1/screen/custom`) or fresh online catalog computations:

1. **Deploy FastAPI backend** (`backend/app/main.py`):
   - Container or PaaS (Render, Fly.io, Cloud Run, Azure Container Apps, or a Windows/Linux VM behind Nginx/Caddy TLS):
     ```bash
     uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
     ```
   - Required files: `backend/app/`, `backend/data/`, and `backend/requirements.txt`.
2. **Reverse-proxy `/api/` to FastAPI**:
   - Route `/api/*` on the same HTTPS origin to the Uvicorn server (eliminating CORS preflight delays and keeping PWA same-origin caching intact).
   - Serve `frontend/dist/` for all non-`/api/` paths with `Cache-Control: no-cache` on `index.html` and `sw.js`, and `Cache-Control: public, max-age=31536000, immutable` on `/assets/*`.
3. **Graceful Degradation**:
   - If the FastAPI service scales to zero or loses connectivity, the PWA automatically detects `/api/v1` failure, loads `/data/offline-bundle.v1.json` from Service Worker Cache Storage, and labels the session **`Offline · Saved Simulation Snapshot`**.
