# DebrisWatch System Architecture

DebrisWatch preserves a single persistent CesiumJS Earth dashboard (`WorldGlobe`) with clean separation across SGP4 propagation, numerical $J_2$+drag maneuvering, 6×6 CW STM covariance growth, spatial-hashed all-pairs screening, Isolation Forest telemetry XAI, atmospheric re-entry ground exposure, and offline Service Worker PWA assets.

## Unified Architecture Diagram

```mermaid
flowchart TB
    subgraph Data["Versioned Offline & Catalog Data (frontend/public/data & backend/data)"]
        WCAT["world-catalog.json\n15,774 CelesTrak OMM GP"]
        TLE["public_tle_snapshot.tle\n32-Object Reference Snapshot"]
        OBDL["offline-bundle.v1.json\nSaved Conjunction Scenarios & Variants"]
        MBDL["master-bundle.v1.json\nDemos 1–8, CDM, OceanMarks & History"]
        RBDL["reentry-practice.v1.json\nRe-entry & Observation Exercises"]
    end

    subgraph Backend["Python Scientific Simulation Engine (backend/app/)"]
        PROP["propagator.py + frames.py\nSGP4 + DOP853 J2+Drag · TEME/J2000/ITRF"]
        ENC["screening.py + probability.py + ranking.py + maneuver.py\nBrief-Guard TCA · B-Plane Pc · Multi-Color Avoidance"]
        GLOB["global_screening.py\nShell Pruning + 3D Voxel Hash + Brent TCA"]
        UNC["uncertainty.py\n6x6 CW STM + CCSDS CDM/OEM + MC Verification"]
        INTEL["intelligence.py\nSeeded Isolation Forest + EWMA + 5-Tier XAI"]
        FLT["flight_history.py\nAscent Timing Screen + Iridium/ERS-2 + OceanMarks"]
        REENT["reentry/ (atmosphere, footprint, geography, observations)\nRK4 Ablation + ±180° Split Contours + LAEA Union"]
        AI["ai/ (config, schemas, tools, imagery, agent, router)\nTool Planner + STAC Imagery + SSE + Optional LLM"]
        API["main.py + world.py + master_router.py + reentry/router.py + ai/router.py\nFastAPI /api/v1 (Reversible Feature Switches)"]
    end

    subgraph Frontend["React 19 + TypeScript + CesiumJS PWA (frontend/src/)"]
        SW["public/sw.js\nSHA-256 Precached Offline Runtime"]
        WRK["Web Workers\nworld.worker.ts · orbitWorker.ts\nglobalScreening.worker.ts · reentryParse.worker.ts"]
        WGS["WorldGlobe.tsx + EarthMap.tsx + MasterOverlays.ts + ReentryOverlay.ts\nSingle Cesium Viewer (15k+ Points, 3σ Ellipsoid, Heatmap, OceanMarks)"]
        WIN["Three Interconnected Floating Windows\nA: MissionCard · B: SatelliteAlertsWindow · C: DebrisWatchAI Orb/Chat"]
        MENUS["MasterMenus.tsx (24-Item Grouped Options Menu) + ReentryPanel.tsx + IncidentPanel.tsx"]
        LAB["App.tsx + GlobeView.tsx + Fallback2DView.tsx\nMulti-Color Avoidance (Y/G/R/C) + DistanceChart + 2D Fallback"]
        REP["engine/reports.ts\nPDF 1.4 / CSV / JSON / GeoJSON Audit Exporter"]
    end

    WCAT --> GLOB
    TLE --> PROP
    PROP --> ENC
    ENC --> API
    GLOB --> API
    UNC --> API
    INTEL --> API
    FLT --> API
    REENT --> API
    ENC & GLOB & UNC & INTEL & REENT --> AI
    AI --> API
    API -->|Offline Generators| OBDL & MBDL & RBDL
    OBDL & MBDL & RBDL -->|Service Worker CacheFirst| SW
    API <--> WRK
    SW --> WGS
    WRK --> WGS
    WGS --> WIN
    WIN <-->|Context & Globe Commands| WGS
    WGS --> MENUS
    MENUS --> REP
    OBDL --> LAB
```

## Reversible Integration Switches
- **DebrisWatch AI Agent, Imagery & Voice**: Disable backend routes with `DEBRISWATCH_ENABLE_AI=0`.
- **Master Modules (Global Screening, 6×6 Uncertainty, XAI, Flight/History, Demos)**: Disable backend routes with `DEBRISWATCH_ENABLE_MASTER=0`.
- **Re-entry & Ground Exposure**: Disable with `DEBRISWATCH_ENABLE_REENTRY=0` and `VITE_ENABLE_REENTRY=false`.
