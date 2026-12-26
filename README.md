# DebrisWatch

**Interactive 3D Space Situational Awareness, Collision Risk Analysis & Orbital Safety Simulator**

**Hackathon:** AICUXORA 2027  
**Domain:** Space Technology (Problem Statement 1)  
**Institution:** Aditya University, Kakinada  

> **Civilian Safety & Simulation Notice:** DebrisWatch is built strictly for civilian orbital safety, education, and collision-avoidance simulation. All avoidance maneuvers, telemetry faults, launch insertion checks, and re-entry footprints are simulated or derived from dated public archives. DebrisWatch never connects to or commands real spacecraft, never issues operational clearance, and is not certified by NASA ORSAT/DAS or ESA DRAMA/SCARAB.

---

## Screenshots

| BRUNO Assistant & 3D Globe | Hand-Gesture Selection (Desktop) | Mobile Touch Layout |
| :---: | :---: | :---: |
| ![DebrisWatch BRUNO Assistant beside 3D Earth](docs/BRUNO_Preview.png) | ![Desktop hand gesture satellite selection](docs/Gesture-desktop.png) | ![Phone layout preview](docs/Gesture-phone.png) |

---

## Project Overview

DebrisWatch turns complex orbital tracking, conjunction assessment, atmospheric re-entry, and telemetry anomaly data into a single full-screen interactive **3D Earth** web application (installable **PWA** for Windows and Android) backed by a **Python / FastAPI** scientific simulation engine.

A first-time user can immediately:
1. Explore **15,774** active public catalog objects (plus **38** curated non-operational payloads and a **32-object** reference TLE snapshot) on a realistic CesiumJS globe.
2. Search by satellite name or NORAD ID, inspect hover/pinned cards with 30-minute predicted trajectories, and filter across **16 color-coded mission categories**.
3. Run full-catalog collision screening, inspect published close approaches, and replay fictional conjunction scenarios comparing **No Action** against simulated avoidance burns under **Nominal, Stale, Incomplete, and Noisy** tracking.
4. Explore **atmospheric re-entry survival & ground exposure**, **launch monitoring**, **historical replays** (Iridium 33 × Cosmos 2251 and ERS-2), **automated emergency alerts**, and **BRUNO** — an optional voice, chat, and webcam hand-gesture mission assistant.

---

## Problem Statement

As mega-constellations and orbital debris populations expand, operators, researchers, and students face fragmented tools that often obscure the boundary between **measured data**, **predicted orbits**, and **assumed uncertainty**. Simple distance-only alerts trigger false alarms on phased crossing orbits, miss brief high-speed encounters between coarse time steps, or hide whether a probability estimate is physically grounded.

---

## Proposed Solution

DebrisWatch integrates end-to-end civilian orbital safety workflows inside one persistent, dark-glass **3D Earth** interface with strict provenance labeling:
- **Zero-database, offline-capable PWA** using versioned local snapshots (`offline-bundle.v1.json`, `master-bundle.v1.json`, `reentry-practice.v1.json`) and a precached Service Worker.
- **Physics-grounded backend (`FastAPI`, `SGP4`, `NumPy`, `SciPy`)** separating propagation, reference frames, screening, 2D B-plane probability (`Simulated Pc`), 6×6 Clohessy–Wiltshire covariance propagation, adaptive ranking, `DOP853` $J_2$+drag maneuver simulation, and re-entry ablation.
- **Honest uncertainty communication**: public TLE-only events always display **`Pc unavailable`** (never `0` or invented percentages); disconnected health telemetry always displays **`Health data unavailable`** / `PURPLE`; missing re-entry component data displays **`Survival estimate unavailable`**.

---

## Key Innovations

1. **Multi-Interval Brief-Encounter Screening with Pairwise Curvature Guard**: Preserves all qualifying intervals (avoiding missed repeat passes), bounds motion between coarse samples, refines each candidate with Brent minimization, and groups continuous passes into distinct review events across both Python (`global_screening.py`) and the browser Web Worker (`globalScreening.worker.ts`).
2. **Simultaneous Uncertainty-Aware Avoidance & Degraded Tracking Robustness**: Re-screens candidate RTN impulsive burns with `DOP853` $J_2$+drag (never editing TLEs) and demonstrates how **Stale**, **Incomplete**, and **Noisy** tracking visibly shift risk rank and optimal maneuver choice.
3. **BRUNO Fast Mission Assistant with Local Hand-Gesture Control**: Combines a lightweight Three.js wireframe orb, local MediaPipe hand tracking (running inside a Web Worker with zero frame upload), smart satellite snapping + 3× magnifier lens + cluster cycling, wake-word / EN-HI-TE voice controls, `scenario_cache.py`, and `< 4 s` targeted local response budgets.
4. **Educational Re-entry & Equal-Area Ground Exposure**: Separates manual ellipses from seeded Monte Carlo `USSA-1976` RK4 ablation simulations, splits antimeridian (`±180°`) contours cleanly, and computes exact deduplicated LAEA polygon unions (`COVERAGE_UNAVAILABLE` stays distinct from zero overlap).
5. **Reversible Feature Switches & Offline Resilience**: AI, Master modules, and Re-entry modules toggle cleanly via environment variables; the entire core demo runs offline once precached.

---

## Data Honesty: Live vs. Refreshed vs. Cached vs. Predicted vs. Simulated

DebrisWatch explicitly distinguishes every data tier in the UI, API responses, and reports:

| Data Tier | Examples in DebrisWatch | Important Caveat |
| :--- | :--- | :--- |
| **Live (Optional / On-Demand)** | Element84 Earth Search STAC imagery metadata, optional external AI/vision LLM (`AI_PROVIDER`), browser OSM street tiles (`Streets` / `Auto` mode below ~610 km), optional local operator health JSON (`DEBRISWATCH_HEALTH_FILE`), optional Launch Library 2 fetch | Requires internet or configured local file; never fabricated when unreachable |
| **Periodically Refreshed** | CelesTrak active GP OMM catalog & SOCRATES screening CSV via backend endpoints when online | Refresh timestamps and data age are always shown; old observations never appear fresh |
| **Cached Snapshots** | `world-catalog.json` (`15,774` rows, `2026-12-11T05:01:48Z`), `world-events.json` (`8,983` rows, `2026-12-11T05:02:31Z`), `public_tle_snapshot.tle` (`32` objects, `2026-12-06T06:07:30Z`), Natural Earth II / Blue Marble imagery, GeoNames / Natural Earth / LGD 2023 India atlas | Fixed snapshots; orbital error grows with element age |
| **Predicted Positions & Geometry** | SGP4/SDP4 orbital propagation (`python-sgp4` & `satellite.js`), 30-minute yellow trajectories, predicted closest approach (TCA), miss distance & relative speed | Model predictions from GP elements, **not** live telemetry or guaranteed collisions; **`Pc unavailable`** without valid covariance |
| **Simulated Scenarios** | Replays 1–3 (`CIVSAT-1` vs `DEBRIS-ALPHA/BETA/GAMMA`), Demo 7/8/9, 6×6 CW STM exercise, maneuver Δv alternatives, re-entry survival & Kakinada residential exercise, `Iridium 33 × Cosmos 2251` & `ERS-2` historical visual replays | Explicitly labeled fictional exercises or illustrative replays; never operational instructions |

---

## Implemented Features

- **3D Globe & Monitoring**: Full-screen CesiumJS Earth, 2D Canvas fallback (`/?mode=2d`), local Natural Earth II + optional OpenStreetMap street zoom, **16 color-coded satellite categories** (with 38 inactive payloads), search by name / NORAD ID, hover & tap-to-pin cards, yellow 30-min trajectory, ocean landmarks (**Point Nemo**, offshore markers, 2023 archive), `Low / Balanced / High / Ultra` quality presets.
- **Orbital Screening & Conjunction Lab**: Strict Mod-10 TLE validation, `TEME ↔ J2000 ↔ ITRF` frame conversion, full-catalogue spatial-voxel screening (`15m–24h`) with cancellation & paging, 2D B-plane `Simulated Pc`, adaptive risk ranking, **Nominal / Stale / Incomplete / Noisy** robustness variants, and **4-option RTN maneuver comparison** with optional post-maneuver `J2000 ECI` catalog re-screening.
- **6×6 Uncertainty & CCSDS Imports**: Clohessy–Wiltshire STM + diffusion propagation, Monte Carlo validation, strict CDM/OEM/OPM validation (rejecting incomplete diagonal-only claims as full measured covariance), and 3D `1σ/2σ/3σ` RTN ellipsoids.
- **Emergency Alerts & Telemetry XAI**: 5-tier severity (`GREEN / YELLOW / ORANGE / RED / PURPLE`), seeded Isolation Forest + EWMA anomaly detection, 8-field XAI rationale, operator file ingestion with deduplication & expiry, compact automatic incident card, hypothetical INR loss calculator (user-supplied assumptions only), and recovery comparison exercises.
- **Launch Monitoring, History & Re-entry**: Launch manifest with honest `Tracking unavailable`, CSV/JSON ascent trajectory screening, `Iridium 33 × Cosmos 2251 (2009)` & `ERS-2 (2024)` replays, RK4 `USSA-1976` survival ablation, ±180° split Monte Carlo footprints, exact LAEA overlap math, and observation conflict auditing.
- **BRUNO AI Assistant, Imagery & Gestures**: Floating Three.js orb + draggable glass chat, satellite context chip, English / Hindi / Telugu local routing & Web Speech voice, `scenario_cache.py` fast replies, Element84 STAC Sentinel-2 (plus Sentinel-1 / Landsat 8/9 adapters) parallel imagery search, local image inspection, PDF 1.4 / CSV / JSON / GeoJSON report exports, and local MediaPipe webcam hand controls (point-to-dwell, pinch-drag, two-hand zoom, 3× magnifier, cluster cycling, camera diagnostics wizard).

See [FEATURES.md](FEATURES.md) for the complete module-by-module status matrix.

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend & PWA** | React `19.3.1`, TypeScript `5.9.3`, Vite `6.4.1`, CesiumJS `1.148.1`, `satellite.js` `^7.2.0`, Three.js `0.188.0`, `@mediapipe/tasks-vision` `0.10.35`, Web Workers, Service Worker (`sw.js`) |
| **Backend API & Physics** | Python `3.12+`, FastAPI `0.141.1`, Uvicorn `0.53.0`, Pydantic `2.13.5`, `sgp4` `2.27`, NumPy `2.5.3`, SciPy `1.18.1` |
| **Testing & Tooling** | `pytest` `9.1.1`, `httpx` `0.28.1`, Vitest `3.2.7`, `playwright-core` `^1.65.2` |
| **Storage** | Zero-database architecture — versioned JSON, GeoJSON, binary atlas (`.bin`), and `.tle` files |

---

## Repository Structure

```text
DebrisWatch/
├── backend/
│   ├── app/                  # FastAPI routers, SGP4, frames, screening, Pc, maneuver, CW STM, XAI, re-entry & AI
│   │   ├── ai/               # BRUNO AI agent, tool planner, STAC imagery, schemas & router
│   │   └── reentry/          # Atmosphere/ablation, footprint MC, LAEA geography, observations & router
│   ├── data/                 # public_tle_snapshot.tle (32 objects) & public_tle_metadata.json
│   ├── tests/                # 14 pytest modules (77 scientific, API, AI, re-entry & timing tests)
│   └── requirements.txt      # Pinned Python dependencies
├── frontend/
│   ├── public/
│   │   ├── atlas/            # Natural Earth, GeoNames & LGD 2023 India vector/index files
│   │   ├── bruno/            # Local MediaPipe hand_landmarker.task & WASM runtime
│   │   ├── data/             # world-catalog.json, world-events.json, offline/master/reentry bundles
│   │   ├── icons/            # PWA regular & maskable icons
│   │   ├── manifest.webmanifest
│   │   └── sw.js             # Versioned offline Service Worker template
│   ├── src/
│   │   ├── components/       # WorldGlobe, EarthMap, BrunoOrb, DebrisWatchAI, MasterMenus, ReentryPanel, etc.
│   │   ├── engine/           # Clients, categories, bruno, handTracker, gestureSelection, reports, etc.
│   │   └── workers/          # world, orbit, globalScreening, handDetection & reentryParse workers
│   ├── tests/                # 16 Vitest modules (69 frontend & regression tests)
│   ├── package.json
│   └── package-lock.json
├── scripts/                  # Offline bundle generators, SW finalizer, icon generator & E2E verifiers
├── docs/                     # Deep technical guides, licenses, examples & preview screenshots
├── .env.example              # Safe placeholder config template (zero secrets)
├── .gitignore
├── Start_BRUNO.cmd           # One-click Windows setup & launcher
├── launch_debriswatch.ps1    # PowerShell local launcher (:8000 + :4173)
├── README.md
├── PROJECT_DOCUMENTATION.md
├── INSTALLATION.md
├── FEATURES.md
├── BUSINESS_USE_CASE.md
├── FUTURE_ROADMAP.md
├── DATA_SOURCES.md
├── ARCHITECTURE.md
└── TESTING.md
```

---

## Quick Start (Windows)

See [INSTALLATION.md](INSTALLATION.md) for complete setup details, troubleshooting, PWA installation, and optional `.env` configuration.

### Option A — One-Click Windows Launcher
Double-click **`Start_BRUNO.cmd`** from the repository root (requires Python 3.12+ and Node.js 20+/24+ with npm). It creates `.venv`, installs dependencies, builds `frontend/dist`, starts both local servers, and opens `http://127.0.0.1:4173/`.

### Option B — Manual PowerShell Setup & Run

```powershell
# 1. Backend setup
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# 2. Frontend setup & production build
Set-Location frontend
npm.cmd ci
npm.cmd run build
Set-Location ..

# 3. Terminal 1 — Start FastAPI backend (http://127.0.0.1:8000)
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000

# 4. Terminal 2 — Start Vite production PWA preview (http://127.0.0.1:4173)
Set-Location frontend
node node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4173 --strictPort
```

Open **`http://127.0.0.1:4173/`** in Microsoft Edge or Google Chrome (`http://127.0.0.1:4173/?mode=2d` for 2D fallback; `http://127.0.0.1:8000/docs` for OpenAPI).

---

## Production Deployment Configuration (Prepared, Not Yet Deployed)

DebrisWatch is ready for split cloud hosting with **zero changes to local development**:

- **Frontend on Vercel** ([`frontend/vercel.json`](frontend/vercel.json)):
  - Set Vercel **Root Directory** to `frontend`.
  - Build command: `npm run build` · Output directory: `dist` · Framework: Vite.
  - Set Environment Variable `VITE_API_BASE_URL` to your hosted Render URL (e.g. `https://debriswatch-api.onrender.com`). Leave unset locally so Vite's `/api` proxy continues routing to `http://127.0.0.1:8000`.
- **Backend on Render** ([`render.yaml`](render.yaml)):
  - Blueprint deploys Python `3.12.7` FastAPI service using `pip install -r backend/requirements.txt` and `uvicorn backend.app.main:app --host 0.0.0.0 --port $PORT` with health check `/api/v1/health`.
  - Set `CORS_ORIGINS` to your deployed Vercel origin (comma-separated) and optionally add `AI_PROVIDER` / `AI_MODEL` / `AI_API_KEY` inside Render's dashboard (never commit real keys).
- **Static PWA Option** ([`firebase.json`](firebase.json)):
  - Configured to serve `frontend/dist` at the web root for offline-first static hosting.

---

## Testing

Detailed verification results, benchmarks, and test commands are documented in [TESTING.md](TESTING.md).

```powershell
# Backend (77 pytest tests)
.\.venv\Scripts\python.exe -m pytest -q backend\tests

# Frontend (69 Vitest tests across 16 files)
Set-Location frontend
npm.cmd test
npm.cmd run build
```

---

## Dataset Sources & Attribution

Full dataset licenses, timestamps, and open-source library attributions are recorded in [DATA_SOURCES.md](DATA_SOURCES.md) and [docs/ATTRIBUTION.md](docs/ATTRIBUTION.md). Key sources include **CelesTrak GP & SOCRATES**, **Jonathan McDowell's GCAT (`psatcat.tsv`)**, **Natural Earth / Natural Earth II**, **NASA Earth Observatory Blue Marble**, **GeoNames**, **LGD/DataMeet/ramSeraph 2023 India District Boundaries**, **OpenStreetMap** (on-demand online tiles only), **Element84 Earth Search STAC**, **MediaPipe Tasks Vision** (Apache-2.0), **CesiumJS** (Apache-2.0), **Three.js** (MIT), and **ULTRON Orb UI** gesture tracker inspiration (MIT).

---

## Known Limitations

- Public GP/TLE snapshots lack validated covariance matrices and spacecraft dimensions; therefore **`Pc unavailable`** is displayed for public encounters.
- Orbital positions are SGP4 predictions whose uncertainty grows with element age; they are not real-time telemetry.
- Re-entry modeling uses an educational `USSA-1976` lumped-mass prototype and is **not** equivalent to NASA ORSAT/DAS or ESA DRAMA/SCARAB.
- External AI synthesis, live imagery queries, online OSM street tiles, and optional Launch Library 2 / operator health feeds require internet connectivity or configured credentials.
- Automated verification ran in Windows PowerShell and headless Chromium; **physical webcam gesture ergonomics, physical Android Chrome install/microphone/TTS, and hardware-GPU desktop FPS benchmarks** have not been independently executed on physical test devices.
- The native PDF report exporter focuses on English-friendly excerpts; preserve chat text for Hindi/Telugu output.

---

## Future Roadmap

See [FUTURE_ROADMAP.md](FUTURE_ROADMAP.md) for planned phases covering validated ESA encounter dataset evaluation, multi-agency covariance ingestion, higher-fidelity atmospheric modeling, hardware-in-the-loop mobile/webcam validation, and enterprise operator integrations.

---

## Documentation Index

- [**ARCHITECTURE.md**](ARCHITECTURE.md) — System architecture & standalone Mermaid diagram
- [**PROJECT_DOCUMENTATION.md**](PROJECT_DOCUMENTATION.md) — Comprehensive technical & domain documentation
- [**INSTALLATION.md**](INSTALLATION.md) — Windows setup, PWA install, offline use & `.env` guide
- [**FEATURES.md**](FEATURES.md) — Honest feature inventory & implementation status
- [**DATA_SOURCES.md**](DATA_SOURCES.md) — Datasets, timestamps, licenses & attribution
- [**TESTING.md**](TESTING.md) — Test suites, regression cases & performance measurements
- [**BUSINESS_USE_CASE.md**](BUSINESS_USE_CASE.md) — Stakeholders, value proposition & civilian safety use cases
- [**FUTURE_ROADMAP.md**](FUTURE_ROADMAP.md) — Post-hackathon roadmap
- [**BRUNO_GUIDE.md**](BRUNO_GUIDE.md) — Detailed voice, orb & hand-gesture user guide
- [**START_HERE.md**](START_HERE.md) — 24-item `•••` menu quick reference
