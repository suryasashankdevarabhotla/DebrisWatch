# DebrisWatch Architecture

DebrisWatch cleanly separates orbital propagation, closest-approach screening, collision probability, adaptive risk ranking, maneuver simulation, scenario storage, and 3D/2D UI rendering across a typed, versioned boundary (`schema_version = "1.0.0"`).

## System Architecture Diagram

```mermaid
flowchart LR
    subgraph Data["Versioned Scenario & Catalog Files"]
        TLE["backend/data/public_tle_snapshot.tle\n(CelesTrak GP Snapshot)"]
        META["backend/data/public_tle_metadata.json"]
        BUNDLE["frontend/public/data/offline-bundle.v1.json"]
    end

    subgraph Engine["Python Scientific Engine (backend/app/)"]
        P_TLE["tle.py\nTLE Parser & Mod-10 Validator"]
        P_FRM["frames.py\nTEME <-> J2000 <-> ITRF & RTN"]
        P_PROP["propagator.py\nSGP4 + DOP853 J2+Drag"]
        P_SCR["screening.py\nCoarse Sweep + Cord Guard + Brent TCA"]
        P_PC["probability.py\nAlfano/Foster 2D B-Plane Pc"]
        P_RNK["ranking.py\nAdaptive Risk vs Screening Priority"]
        P_MAN["maneuver.py\nRTN Impulsive Burns + Re-Screening"]
        P_ROB["robustness.py\nNominal / Stale / Incomplete / Noisy"]
        API["main.py\nFastAPI /api/v1"]
    end

    subgraph Client["Installable React + TypeScript PWA (frontend/src/)"]
        SW["public/sw.js\nVersioned Precache & Offline Router"]
        CLI["engine/client.ts\nAPI + Offline Snapshot Fallback + Cache"]
        GL["components/GlobeView.tsx\nPersistent CesiumJS Viewer + Natural Earth II"]
        F2D["components/Fallback2DView.tsx\n2D Canvas Fallback + Solar Terminator"]
        UI["AlertsSidebar / EventDetailsPanel /\nDistanceChart / PlaybackBar / MobileBottomSheet"]
    end

    TLE --> P_TLE
    META --> P_TLE
    P_TLE --> P_PROP
    P_FRM --> P_PROP
    P_PROP --> P_SCR
    P_SCR --> P_PC
    P_PC --> P_RNK
    P_PROP --> P_MAN
    P_SCR --> P_MAN
    P_ROB --> P_PROP
    P_RNK --> API
    P_MAN --> API
    API -->|export_offline_bundle| BUNDLE
    API -->|/api/v1/scenarios & custom| CLI
    BUNDLE -->|CacheFirst SW| SW
    SW --> CLI
    CLI --> GL
    CLI --> F2D
    CLI --> UI
```

## Module Responsibilities

- **`backend/app/tle.py`**: Strict Two-Line / Three-Line Element parser, Modulo-10 checksum checker, physical orbital bounds validation, and explicit SGP4 error reporting.
- **`backend/app/frames.py`**: Reference-tested IAU-76/80 `TEME <-> J2000`, GMST `TEME -> ITRF/ECEF`, and `RTN -> ECI` coordinate transforms.
- **`backend/app/propagator.py`**: `SGP4Propagator` for public catalog TLEs and `NumericalJ2DragPropagator` (SciPy `DOP853` with Vallado piecewise exponential atmosphere + $J_2$ oblateness) for fictional scenarios and simulated maneuvers.
- **`backend/app/screening.py`**: Coarse grid sweep combined with linear-chord and radial-dot sign-flip guards to catch brief mid-step encounters, followed by bounded Brent refinement (`xatol = 1e-4 s`).
- **`backend/app/probability.py`**: Exact 1D error-function reduction of the 2D encounter B-plane collision probability integral (`Simulated Pc`), strictly returning `Pc unavailable` when covariance or hard-body radius is absent.
- **`backend/app/ranking.py`**: Separates `PROVEN_HIGH_RISK` from `UNCERTAIN_REVIEW` (including probability dilution under stale covariance) and assigns independent `Screening Priority` when `Pc` is unavailable, alongside `distance_baseline_rank` and explicit `rank_drivers`.
- **`backend/app/maneuver.py`**: Applies impulsive $\Delta\mathbf{v}_{\text{RTN}}$ to the osculating ECI state (never editing TLEs), re-screens post-burn trajectories against all catalog objects, checks fuel/mission/uncertainty constraints, and selects the lowest-cost qualifying burn.
- **`backend/app/robustness.py`**: Recomputes full propagation, screening, Pc, rank, and avoidance outputs from modified epoch/drag (`Stale`), dropped covariance (`Incomplete`), or fixed-seed Gaussian noise (`Noisy`).
- **`frontend/src/engine/client.ts` + `public/sw.js`**: Cancels stale requests via `AbortController`, caches computed scenario/variant payloads in memory, precaches the entire built PWA + Natural Earth II tiles + `offline-bundle.v1.json`, and falls back cleanly when offline.
