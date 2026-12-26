# DebrisWatch — System Architecture

> This document holds the system architecture diagram separately from the hackathon presentation and README overview.

DebrisWatch is built around a **single persistent CesiumJS Earth dashboard (`WorldGlobe`)** paired with a **zero-database Python FastAPI scientific simulation engine**, Web Workers for off-thread propagation and screening, a **BRUNO** AI/voice/gesture layer, and a versioned Service Worker PWA for offline demos.

---

## Architecture Diagram

```mermaid
flowchart TB
    subgraph Data["Versioned Local Data & Assets (Zero Database)"]
        WCAT["frontend/public/data/world-catalog.json\n15,774 CelesTrak Active GP Records"]
        WEVT["frontend/public/data/world-events.json\n8,983 SOCRATES Screening Rows"]
        TLE["backend/data/public_tle_snapshot.tle\n32-Object Reference Snapshot"]
        OBDL["offline-bundle.v1.json\nConjunction Scenarios & Robustness Variants"]
        MBDL["master-bundle.v1.json & reentry-practice.v1.json\nDemos 1-8 & Re-entry Practice Packs"]
        ATLAS["frontend/public/atlas/\nNatural Earth + GeoNames + LGD 2023 India"]
        BRUNOA["frontend/public/bruno/\nhand_landmarker.task (7.46 MB) + Local WASM"]
    end

    subgraph External["Optional External Services (Degrade Gracefully Offline)"]
        STAC["Element84 Earth Search STAC\nSentinel-2 / Sentinel-1 / Landsat"]
        OSM["OpenStreetMap Tile Service\nOn-Demand Street Zoom Only"]
        LLM["Optional AI / Vision Provider\nOpenAI / Gemini / Ollama / Custom"]
        HEALTH["Optional Local Operator Health JSON\nDEBRISWATCH_HEALTH_FILE"]
    end

    subgraph Backend["Python 3.12 FastAPI Engine (backend/app/)"]
        API["main.py + world.py + master_router.py\nreentry/router.py + ai/router.py (/api/v1)"]
        PROP["propagator.py + frames.py + tle.py\nMod-10 TLE · SGP4 · DOP853 J2+Drag · TEME/J2000/ITRF"]
        ENC["screening.py + probability.py + ranking.py + maneuver.py\nMulti-Interval TCA · B-Plane Pc · RTN Avoidance"]
        GLOB["global_screening.py\nShell Pruning + Voxel Hash + Curvature Guard"]
        UNC["uncertainty.py + robustness.py\n6x6 CW STM · Strict CDM/OEM/OPM · Variants"]
        INTEL["intelligence.py + ml_loader.py\nSeeded Isolation Forest · EWMA · XAI"]
        FLT["flight_history.py + scenario_cache.py\nLaunches · Historical Replays · Fast Cache"]
        REENT["reentry/ (atmosphere, footprint, geography, observations)\nRK4 USSA-1976 · ±180° Split · LAEA Union"]
        AI["ai/ (agent, tools, imagery, config, schemas)\nTool Planner · EN/HI/TE · SSE · Parallel STAC"]
    end

    subgraph Frontend["React 19 + TypeScript + CesiumJS PWA (frontend/src/)"]
        SW["public/sw.js\nSHA-256 Precached Offline Runtime"]
        WRK["Web Workers\nworld.worker · orbitWorker · globalScreening.worker\nhandDetection.worker · reentryParse.worker"]
        WGS["WorldGlobe.tsx + EarthMap.tsx\nMasterOverlays.ts + ReentryOverlay.ts\nSingle Persistent Cesium Viewer"]
        WIN["Floating Glass Windows\nMissionCard · SatelliteAlertsWindow\nDebrisWatchAI + BrunoOrb (Three.js)"]
        GEST["Gesture Engine\nhandTracker · gestureSelection · globeTargets\nhandPoses · gestureLens · CameraDiagnosticsModal"]
        MENUS["MasterMenus.tsx (••• Menu)\nReentryPanel · IncidentPanel · Fallback2DView"]
        REP["engine/reports.ts\nPDF 1.4 / CSV / JSON / GeoJSON Exporter"]
    end

    TLE --> PROP
    WCAT --> GLOB
    WCAT & WEVT --> WRK
    OBDL & MBDL & ATLAS --> SW
    BRUNOA --> WRK
    PROP --> ENC --> API
    GLOB & UNC & INTEL & FLT & REENT & AI --> API
    STAC -.-> AI
    LLM -.-> AI
    HEALTH -.-> API
    OSM -.-> WGS
    API <-->|Vite /api proxy| WIN
    API <--> WRK
    SW --> WGS
    WRK --> WGS
    WRK --> GEST --> WGS
    WGS <--> WIN
    WGS --> MENUS --> REP
```

---

## Key Architectural Decisions

1. **Single Persistent 3D Viewer**: `WorldGlobe.tsx` mounts CesiumJS once and updates primitives/entities incrementally without tearing down the WebGL context on React state changes.
2. **Off-Thread Scientific Work**: SGP4 catalogue propagation (`world.worker.ts`, `orbitWorker.ts`), full-catalogue conjunction screening (`globalScreening.worker.ts`), MediaPipe hand landmark detection (`handDetection.worker.ts`), and re-entry JSON/GeoJSON parsing (`reentryParse.worker.ts`) all execute inside Web Workers.
3. **Equal-UTC Inertial Screening vs. Earth-Fixed Rendering**: Pairwise distances and closest approaches are computed in inertial space (`TEME` / `J2000 ECI`) at equal UTC timestamps; `ITRF/ECEF` conversion is reserved strictly for globe visualization.
4. **Offline-First Versioned Bundles**: `scripts/generate_offline_bundle.py`, `generate_master_bundle.py`, and `generate_reentry_practice.py` precompute validated JSON snapshots served cleanly via `public/sw.js` (finalized by `scripts/finalize_sw.mjs` with SHA-256 revision hashes).
5. **Reversible Feature Switches**:
   - `DEBRISWATCH_ENABLE_AI=0` disables `/api/v1/ai/*`.
   - `DEBRISWATCH_ENABLE_MASTER=0` disables master screening, 6×6 uncertainty, XAI, flight/history, ocean marks, and demo bundle routes.
   - `DEBRISWATCH_ENABLE_REENTRY=0` and `VITE_ENABLE_REENTRY=false` disable re-entry analysis routes and UI.
6. **Zero-Database Portability**: All state lives in versioned local files and browser session storage, making DebrisWatch immediately reproducible on Windows and Android without database setup or user accounts.
