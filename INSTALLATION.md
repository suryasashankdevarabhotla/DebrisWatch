# DebrisWatch — Installation & Running Guide

This guide provides reproducible commands to install, configure, build, test, and run **DebrisWatch** locally from a clean clone on Windows (PowerShell 5.1+) and summarizes cross-platform notes.

---

## 1. Prerequisites

- **Operating System:** Windows 10 / 11 (recommended for `Start_BRUNO.cmd` and PowerShell scripts)
- **Python:** `3.12+` (with `venv` and `pip`)
- **Node.js:** `20+` (tested with Node `24`) and `npm`
- **Browser:** Google Chrome or Microsoft Edge (WebGL enabled for 3D Earth; fallback 2D Canvas works without WebGL)
- **Optional:** Webcam (for BRUNO local hand gestures) and microphone (for browser Web Speech STT) — **neither is required** for mouse/touch/text usage.

> **No database, login, paid API key, or Cesium Ion token is required** to run DebrisWatch.

---

## 2. Clone the Repository

```powershell
git clone https://github.com/suryasashankdevarabhotla/DebrisWatch.git
cd DebrisWatch
```

---

## 3. Fast Windows Launch (`Start_BRUNO.cmd`)

Double-click **`Start_BRUNO.cmd`** in Windows File Explorer or run it from PowerShell:

```powershell
.\Start_BRUNO.cmd
```

On first run, it automatically:
1. Creates `.venv` using Python 3.12 (or default `python`).
2. Installs pinned Python packages from `backend\requirements.txt`.
3. Runs `npm.cmd ci --no-audit --no-fund` inside `frontend/`.
4. Builds `frontend/dist/` via `npm.cmd run build` (including Cesium static copy and Service Worker finalization).
5. Verifies ports `4173` and `8000` are free, starts both local servers, and opens `http://127.0.0.1:4173/`.

---

## 4. Manual Step-by-Step Setup (Windows PowerShell)

### Backend Environment

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

### Frontend Dependencies & Production Build

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run build
Set-Location ..
```

*(Vite copies CesiumJS static assets and Natural Earth II textures locally to `frontend/dist/cesium/` and `scripts/finalize_sw.mjs` stamps the SHA-256 precache manifest into `frontend/dist/sw.js`.)*

---

## 5. Optional Environment Configuration (`.env`)

By default, DebrisWatch runs in **Local Assistant Mode** with zero `.env` file. If you want to connect an optional LLM/vision provider, operator health JSON file, or toggle feature switches:

```powershell
Copy-Item .env.example .env
```

Edit `.env` locally (never commit `.env`!). Key variables:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `DEBRISWATCH_ENABLE_AI` | `1` | Set `0` to disable `/api/v1/ai/*` |
| `DEBRISWATCH_ENABLE_MASTER` | `1` | Set `0` to disable master screening, uncertainty, XAI, flight/history & demos |
| `DEBRISWATCH_ENABLE_REENTRY` | `1` | Set `0` to disable `/api/v1/reentry/*` |
| `VITE_ENABLE_REENTRY` | `true` | Set `false` before `npm run build` to hide re-entry UI |
| `AI_PROVIDER` | *(blank)* | `openai` \| `gemini` \| `ollama` \| `custom` |
| `AI_MODEL` | *(blank)* | Model identifier for external provider |
| `AI_API_KEY` | *(blank)* | Backend-only API key (never exposed to browser) |
| `AI_BASE_URL` | *(blank)* | Optional custom OpenAI-compatible base URL |
| `VISION_MODEL` | *(blank)* | Optional multimodal vision model for uploaded images |
| `LOCAL_MODEL_URL` | *(blank)* | Optional local Ollama endpoint (`http://127.0.0.1:11434`) |
| `VOICE_PROVIDER` | `browser` | Browser Web Speech API by default |
| `DEBRISWATCH_HEALTH_FILE` | *(blank)* | Optional path to local operator telemetry JSON (see `docs/INCIDENTS.md`) |
| `COPERNICUS_API_URL` | Element84 STAC URL | Free public Sentinel-2 STAC search endpoint |
| `SENTINEL_CLIENT_ID` | *(blank)* | Optional STAC client ID |

---

## 6. Running the Application Locally

Open **two** PowerShell terminals in the repository root (or run `.\launch_debriswatch.ps1`).

**Terminal 1 — FastAPI Backend (`http://127.0.0.1:8000`):**
```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

**Terminal 2 — Production PWA Preview (`http://127.0.0.1:4173`):**
```powershell
Set-Location frontend
node node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4173 --strictPort
```

Open:
- **Main 3D Globe:** `http://127.0.0.1:4173/`
- **2D Canvas Fallback:** `http://127.0.0.1:4173/?mode=2d`
- **FastAPI OpenAPI Docs:** `http://127.0.0.1:8000/docs`

*(For hot-reload development without service-worker precaching, run `npm.cmd run dev` inside `frontend/` on `http://127.0.0.1:5173/`.)*

---

## 7. Installing as a PWA & Verifying Offline Mode

1. Open `http://127.0.0.1:4173/` (or an HTTPS hosted URL on Android).
2. Wait until the offline indicator reports **`Offline demo ready`** (Service Worker has finished precaching UI, Cesium assets, atlas files, and saved scenario bundles).
3. **Windows Edge / Chrome:** Click the **Install** icon in the address bar (or Menu → *Apps → Install this site as an app*).
4. **Android Chrome:** Open via HTTPS (or ADB port-forwarding), tap **⋮ → Install app / Add to Home screen**.
5. **Offline Check:** Stop FastAPI (`Ctrl+C`), disable networking, close and reopen the app — core globe navigation, saved conjunction replays, tracking variants, and Demo 1–8 continue from cached snapshots.

---

## 8. Regenerating Offline Bundles (Optional)

Precomputed bundles are already committed in `frontend/public/data/`. To regenerate them after inspecting source scripts:

```powershell
.\.venv\Scripts\python.exe scripts\generate_offline_bundle.py
.\.venv\Scripts\python.exe scripts\generate_master_bundle.py
.\.venv\Scripts\python.exe scripts\generate_reentry_practice.py
```

---

## 9. Production Hosting Configuration (Vercel + Render — Ready, Not Deployed)

Local development leaves `VITE_API_BASE_URL` unset so `/api/*` flows through Vite's proxy to `http://127.0.0.1:8000`. For hosted production:

1. **Render (Python FastAPI Backend):** Connect this repository using [`render.yaml`](render.yaml) (Python `3.12.7`, health check `/api/v1/health`). Set `CORS_ORIGINS` to your Vercel domain (e.g., `https://debriswatch.vercel.app`). Configure optional `AI_*` keys only in Render Environment Variables.
2. **Vercel (React + Vite PWA Frontend):** Import this repository with **Root Directory** set to `frontend` ([`frontend/vercel.json`](frontend/vercel.json) configures SPA rewrites and PWA/binary/WASM headers). Add `VITE_API_BASE_URL=https://<your-render-service>.onrender.com` and deploy.
3. **Firebase Hosting (Static PWA Only):** [`firebase.json`](firebase.json) is also prepared to serve `frontend/dist` at the web root for offline-only hosting.

---

## 10. Common Troubleshooting

- **Port `4173` or `8000` already in use:** Stop the previous server window or run `Get-NetTCPConnection -LocalPort 4173,8000 -ErrorAction SilentlyContinue`.
- **Stale cached frontend after rebuilding:** Rebuild (`npm.cmd run build`), close old app tabs, restart Vite preview, and hard-reload (`Ctrl+Shift+R`).
- **Camera or microphone blocked:** Hand control and voice require `http://127.0.0.1`, `localhost`, or **HTTPS**. Text, mouse, and touch controls always work without permissions.
