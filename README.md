# DebrisWatch

> **BRUNO edition · 24 December 2026**  
> Extract the full archive into a new folder. Open that folder in Antigravity. On Windows, run **Start_BRUNO.cmd** for first-time setup and launch. See [BRUNO_GUIDE.md](BRUNO_GUIDE.md) for prerequisites, gestures, microphone permissions, test results and limitations. The older performance reports describe earlier builds.


**AICUXORA 2027 · Space Technology · Statement 1**

DebrisWatch is an installable, offline-capable civilian orbital-traffic and collision-avoidance simulator for **Windows PCs/laptops** and **Android phones/tablets**.

> **Civilian Safety Notice:** Build strictly for civilian orbital safety and educational simulation. All avoidance maneuvers are simulated against fictional scenarios or read-only orbital catalogs; DebrisWatch never connects to or commands real spacecraft.

---

## Features & Organizer Challenges Implemented

- **A. Orbit Propagation & Reference Frames**:
  - Curated, dated CelesTrak GP public TLE snapshot ([`backend/data/public_tle_snapshot.tle`](backend/data/public_tle_snapshot.tle), fetched `2026-12-06T06:07:30Z`, 32 objects).
  - Strict TLE parser with Modulo-10 checksum validation, orbital bounds checks, and explicit SGP4 error reporting ([`backend/app/tle.py`](backend/app/tle.py)).
  - Explicit inertial comparison (`TEME`/`J2000` at equal UTC) vs Earth-fixed (`ITRF/ECEF`) 3D globe coordinates, tested against Vallado reference vectors ([`backend/app/frames.py`](backend/app/frames.py)).
- **B. Closest Approach & Collision Probability (`Pc`)**:
  - Coarse grid screening + kinematic linear-chord / approaching-to-receding brief-encounter guard + Brent local TCA refinement ([`backend/app/screening.py`](backend/app/screening.py)).
  - Reference-tested 2D encounter B-plane collision probability (`Simulated Pc`) via exact 1D `erf` quadrature ([`backend/app/probability.py`](backend/app/probability.py)).
  - Public TLE-only events and missing-covariance variants strictly report **`Pc unavailable`** (never `0` or a fabricated percentage).
  - Intersecting orbits phased in time (Replay 1) do not trigger false collision alerts.
- **C. Adaptive Risk Ranking**:
  - Combines `Simulated Pc`, time remaining to TCA, uncertainty envelope width, and epoch freshness ([`backend/app/ranking.py`](backend/app/ranking.py)), clearly separating **`Proven High Risk`** from **`Uncertain — Review Required`** and assigning a separate **`Screening Priority`** when `Pc` is unavailable, with explainable rank drivers and distance-only baseline comparisons.
- **D. Simulated Avoidance**:
  - Compares `No Action` against multiple RTN impulsive burn options propagated with the identical documented `DOP853` $J_2$+Drag model ([`backend/app/maneuver.py`](backend/app/maneuver.py), never editing TLEs).
  - Re-screens post-burn trajectories across the supplied scenario objects, rejects options failing fuel, mission, secondary conjunction, or uncertainty-clearance constraints, and recommends the lowest-cost qualifying burn.
- **E. Robustness Variants**:
  - **Nominal**, **Stale** (42h drag drift + probability dilution), **Incomplete** (missing covariance stays null -> `Pc unavailable`), and **Noisy** (fixed seed `2027042`) recompute all outputs and visibly shift priority and avoidance recommendations ([`backend/app/robustness.py`](backend/app/robustness.py)).
- **3D Globe, Encounter View, 2D Fallback & Offline PWA**:
  - Persistent CesiumJS 3D globe with locally bundled **Natural Earth II** imagery (zero live imagery or tokens), UTC clock-driven day/night lighting, clickable orbits, Encounter close-up with 3σ RTN uncertainty ellipsoid & scale legend, synchronized distance-vs-time chart, Android touch bottom sheet (portrait/landscape), keyboard controls, reduced-motion support, functional 2D Canvas fallback, and precached offline PWA.

---

## One-Click Replay Presets

1. **Replay 1 · Harmless Crossing**: Phased crossing orbits intersecting geometrically at the equator (~0.1 km MOID) but arriving ~17 minutes apart (`> 6,800 km` actual separation, zero false alert).
2. **Replay 2 · Critical Conjunction**: `CIVSAT-1` vs `DEBRIS-ALPHA` (`0.096 km` separation, `Simulated Pc: 1.35e-03`) with feasible `Option A` (`0.36 m/s`, recommended), higher-cost `Option B` (`0.922 m/s`, qualifies), `Option C` (rejected on secondary conjunction re-screening), and `Option D` (rejected on fuel & mission constraints).
3. **Replay 3 · Degraded Tracking**: Same encounter recomputed under **Stale** (diluted `Pc`, `Option A` fails 2.5σ clearance, switching recommendation to `Option B` `0.922 m/s`), **Incomplete** (`Pc unavailable`, burn held), and **Noisy** (deterministic seed `2027042`).

---

## Repeatable Windows PowerShell Setup, Tests & Launch

### Prerequisites
- Windows 10/11 with **Python 3.12+** and **Node.js 20+** (`npm.cmd`)
- Google Chrome or Microsoft Edge

### Configuration (Zero API Keys or Database Setup Required)
- **API Keys / Tokens:** None required. Zero `.env` file is needed. DebrisWatch uses unauthenticated CelesTrak snapshots in [`backend/data/`](backend/data/) and bundles **Natural Earth II** imagery + CesiumJS WebGL workers locally from `node_modules/cesium` during build/dev (`CESIUM_BASE_URL="/cesium/"` in [`frontend/vite.config.ts`](frontend/vite.config.ts)).
- **Database:** None required. Scenarios, TLE snapshots, and precomputed offline snapshots are stored in versioned files (`backend/data/` and `frontend/public/data/offline-bundle.v1.json`).
- **Android Packaging:** Delivered as an installable, touch-adapted **PWA** (`frontend/public/manifest.webmanifest`, `frontend/public/sw.js`, icons in `frontend/public/icons/`); no separate Gradle/Android Studio project is required.
- **Port & Proxy Wiring:** FastAPI listens on `http://127.0.0.1:8000`, and [`frontend/vite.config.ts`](frontend/vite.config.ts) proxies `/api/*` to `http://127.0.0.1:8000` for both Vite preview (`4173`) and Vite dev (`5173`).

### 1. Backend Setup & Tests

```powershell
# Create virtual environment and install pinned Python dependencies
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# Run all 60 scientific, validation, uncertainty, screening, XAI, reentry, and API tests
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# Regenerate precomputed offline snapshot bundles
.\.venv\Scripts\python.exe scripts\generate_offline_bundle.py
.\.venv\Scripts\python.exe scripts\generate_master_bundle.py
.\.venv\Scripts\python.exe scripts\generate_reentry_practice.py
```

### 2. Frontend Setup, Unit Tests & Production PWA Build

```powershell
cd frontend
npm.cmd install
npm.cmd test
npm.cmd run build
cd ..
```

### 3. Run the Application Locally (Windows)

Open two PowerShell terminals in the repository root:

**Terminal 1 — FastAPI Simulation Backend (`http://127.0.0.1:8000`):**
```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

**Terminal 2 — Production PWA Frontend (`http://127.0.0.1:4173`):**
```powershell
cd frontend
.\node_modules\.bin\vite.cmd preview --host 127.0.0.1 --port 4173 --strictPort
```
*(Or for Vite hot-reload development without service-worker precaching: `npm.cmd run dev` on `http://127.0.0.1:5173`.)*

**Open DebrisWatch locally:**
```powershell
Start-Process "http://127.0.0.1:4173"
```
(Or open `http://127.0.0.1:4173` in Microsoft Edge or Google Chrome; use `http://127.0.0.1:4173/?mode=2d` for 2D fallback mode and `http://127.0.0.1:8000/docs` for the FastAPI OpenAPI explorer.)

---

## Installing as an App (PWA) & Offline Testing

1. Open the app over HTTPS (or `http://127.0.0.1:4173` locally).
2. Wait for the header status badge to display **`Offline demo ready`** (meaning the shell, Natural Earth II tiles, Cesium assets, and `offline-bundle.v1.json` finished precaching).
3. **Windows Edge / Chrome**: Click the **Install** icon in the address bar (or Menu → *Apps → Install this site as an app*).
4. **Android Chrome**: Open the HTTPS URL (or ADB-forwarded `localhost:4173`), tap **Menu (⋮) → Install app / Add to Home screen**, and launch in standalone mode.
5. **Verify Offline Mode**: Stop the FastAPI backend (`Ctrl+C` in Terminal 1), switch your browser/device to Offline / Airplane mode, close and reopen the installed app — all 4 scenarios and tracking variants continue working from cached saved snapshots (clearly labeled **`Offline · Saved Simulation Snapshot`**).

---

## Keyboard Controls

- `Space`: Play / Pause simulation clock
- `Left` / `Right` Arrow: Scrub `-60 s` / `+60 s` (`Shift` + Arrow: `±10 s`)
- `J`: Jump to closest approach (TCA)
- `V`: Toggle Globe / Encounter view
- `R`: Reset view / restore active baseline or replay after Custom TLE screening

---

## Automated E2E, Performance & Offline Verification

```powershell
node scripts\perf_e2e_verify.mjs
node scripts\master_e2e_verify.mjs
```

---

## Documentation Index

- [**Start Here (24-Item Grouped Options Menu & Windows Launch)**](START_HERE.md)
- [**DebrisWatch AI Agent, Imagery & Voice Guide**](docs/AI_AGENT.md)
- [Mathematical & Physical Models Reference](docs/MATHEMATICAL_MODELS.md)
- [FastAPI & Offline API Contract](docs/API.md)
- [Collision Screening & Global Voxel Guide](docs/SCREENING.md)
- [Re-entry & Ground Exposure Model & Limitations](docs/REENTRY.md)
- [Architecture & Mermaid Diagram](docs/ARCHITECTURE.md)
- [Validation & Performance Report](docs/VALIDATION_AND_PERFORMANCE.md)
- [Brief → Feature → Evidence Checklist](docs/SUBMISSION_CHECKLIST.md)
- [Attribution & Licenses](docs/ATTRIBUTION.md)
- [Hosting & Deployment Guide](docs/HOSTING_AND_DEPLOYMENT.md)
- [Technical Deck Outline (≤10 Slides)](docs/PITCH_DECK_OUTLINE.md)
- [3-Minute Unedited Pitch Script](docs/PITCH_SCRIPT_3MIN.md)
