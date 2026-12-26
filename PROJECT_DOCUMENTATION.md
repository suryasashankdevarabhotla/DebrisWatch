# DebrisWatch — Project Documentation

**Project Title:** DebrisWatch — Interactive 3D Space Situational Awareness & Orbital Safety Simulator  
**Hackathon:** AICUXORA 2027  
**Domain:** Space Technology · Problem Statement 1  
**Institution:** Aditya University, Kakinada  

---

## 1. Executive Summary

DebrisWatch is a civilian, offline-capable, installable 3D orbital monitoring and collision-avoidance simulation platform built for **Windows PCs/laptops** and **Android phones/tablets**. It unifies satellite catalog exploration, multi-interval conjunction screening, 6×6 uncertainty modeling, simulated avoidance comparison, telemetry anomaly XAI, atmospheric re-entry exposure screening, launch monitoring, historical space event replays, and **BRUNO** — a fast voice, chat, and local hand-gesture mission assistant — inside a single persistent **CesiumJS 3D Earth** interface.

---

## 2. Design Principles

1. **Show What Is Known vs. Simulated vs. Unknown**: Public GP/TLE elements never display fabricated collision probabilities (`Pc unavailable`). Disconnected telemetry never displays healthy (`Health data unavailable` / `PURPLE`). Missing re-entry manifests display `Survival estimate unavailable`.
2. **Equal-UTC Inertial Physics, Separate Rendering**: Screening runs in inertial frames (`TEME` / `J2000 ECI`) at equal UTC timestamps. `ITRF/ECEF` conversion is performed exclusively for 3D Earth visualization.
3. **Never Edit a TLE to Simulate a Maneuver**: Avoidance alternatives apply RTN impulsive burns integrated with `DOP853` ($J_2$ + atmospheric drag) and re-screen against scenario objects plus optional catalog checks.
4. **Offline-First & Zero Database**: All core data and precomputed demo bundles are versioned static files cached by a SHA-256 revisioned Service Worker (`sw.js`).
5. **Civilian Safety Scope**: Educational and analytical simulation only — never connects to or commands real spacecraft.

---

## 3. Core Subsystems

### 3.1 Orbital Propagation & Frames (`tle.py`, `frames.py`, `propagator.py`)
- Modulo-10 TLE checksum validation, Alpha-5 6-digit NORAD ID support (`A0001 → 100001`), and structured SGP4 error reporting.
- `TEME ↔ J2000` and `TEME → ITRF` transformations verified against Vallado Example 3-15 reference vectors.
- `DOP853` numerical propagator with $J_2$ zonal harmonic and exponential atmospheric drag for maneuver simulation.

### 3.2 Conjunction Screening & Probability (`screening.py`, `global_screening.py`, `probability.py`, `ranking.py`)
- **All-Interval Screening**: Retains all qualifying intervals (not just the first sample), applies kinematic linear-chord / curvature bounds to catch brief encounters between coarse steps, refines with Brent minimization (`minimize_scalar`), and groups continuous passes into single review events.
- **Full-Catalogue Global Screening**: Runs identically in Python (`global_screening.py`) and off-thread browser Web Worker (`globalScreening.worker.ts`) using shell pruning and 3D spatial voxel hashing across configurable windows (`15m` to `24h`).
- **2D B-Plane `Simulated Pc`**: Exact 1D `erf` quadrature matching closed-form isotropic and `scipy.integrate.dblquad` anisotropic reference cases when valid covariance and hard-body radius inputs exist.
- **Adaptive Risk Ranking**: Combines `Simulated Pc`, time to TCA, uncertainty envelope width, and epoch freshness — separating `PROVEN_HIGH_RISK`, `UNCERTAIN_REVIEW`, and `Screening Priority`.

### 3.3 6×6 Uncertainty & CCSDS Validation (`uncertainty.py`, `robustness.py`)
- Clohessy–Wiltshire (CW) 6×6 state transition matrix (STM) with diffusion matrix $Q(\Delta t)$, cross-correlation tracking (`R ↔ Vt`), and seeded Monte Carlo verification.
- Strict parser for CCSDS CDM / OEM / OPM KVN and JSON covariance records: distinguishes omitted terms from explicit zeros, requires frame/units/epoch/provenance, and rejects diagonal-only inputs masquerading as full measured covariances.
- **Robustness Replay Variants**: Nominal, Stale (42 h drag drift & probability dilution), Incomplete (`Pc unavailable`), and Noisy (fixed seed `2027042`) all recompute underlying outputs.

### 3.4 Simulated Avoidance (`maneuver.py`, `scenarios.py`)
- Evaluates `No Action` plus multiple RTN impulsive burn options against fuel budgets, mission constraints, minimum uncertainty clearance (`2.5σ`), and secondary conjunction checks.
- Supports optional post-maneuver screening against compatible catalog objects in `J2000 ECI` with honest coverage status (`scenario-only`, `partial`, or `complete`).
- Deterministically recommends the lowest-cost qualifying burn (`Δv` labeled as a fuel-use proxy).

### 3.5 Telemetry XAI, Emergency Alerts & Health (`intelligence.py`, `health.py`, `world_health.py`, `ml_loader.py`)
- Pure-NumPy seeded Isolation Forest + EWMA anomaly scoring over 11 subsystems, distinct from physics-based orbital risk ranking.
- 5-tier severity (`GREEN`, `YELLOW`, `ORANGE`, `RED`, `PURPLE` for disconnected telemetry) with 8-field XAI rationale.
- Local operator JSON file monitoring (`DEBRISWATCH_HEALTH_FILE`) with alert deduplication, expiry enforcement, and automatic compact incident cards.
- Reproducible ESA encounter CSV loader/validator (`ml_loader.py`) that honestly reports unavailable training data rather than fabricating accuracy.

### 3.6 Launch Monitoring, Historical Replays & Ocean Landmarks (`flight_history.py`)
- Curated launch manifest (scheduled launches marked `Tracking unavailable`), optional Launch Library 2 adapter, and CSV/JSON ascent trajectory screening.
- Independent historical replays: **10 Feb 2009 Iridium 33 × Cosmos 2251** (orbital only, no fake ground impact) and **21 Feb 2024 ERS-2** (no fabricated recovery coordinates).
- **Point Nemo** reference landmark (`48°52.6'S, 123°23.6'W`), offshore marker layers, and separated 2023 archive.

### 3.7 Re-entry & Ground Exposure (`backend/app/reentry/`)
- Three separate modes: **Supplied footprint** (manual ellipse), **Simulation** (seeded Monte Carlo RK4 `USSA-1976` + lumped-mass aero-heating & demise), and **Observations** (local JSON/GeoJSON sighting validation with `3.5σ` conflict detection).
- Enforces mass conservation (`Δm = 0`), splits antimeridian (`±180°`) rings cleanly, and uses exact horizontal-sweep Lambert Azimuthal Equal-Area (`LAEA`) boolean unions to avoid double counting.

### 3.8 BRUNO AI Assistant & Hand-Gesture Control (`backend/app/ai/`, `frontend/src/engine/bruno.ts`, `handTracker.ts`)
- **Three linked floating windows**: Satellite Info (`MissionCard`), Alerts & Simulation (`SatelliteAlertsWindow`), and BRUNO (`DebrisWatchAI` + `BrunoOrb` Three.js wireframe orb).
- **Context-bound local routing** in English, Hindi, and Telugu for satellite lookup, two-object comparison, approaching objects, Demo 8/9 launches, and follow-up questions.
- **Fast Replies (`< 4 s` target)**: Validated `scenario_cache.py` for Demo 9, parallel STAC imagery queries (`sentinel-2-l2a`, plus `sentinel-1` & `landsat` adapters), `3.05 s` backend / `2.5 s` optional LLM / `3.6 s` frontend timeout budgets.
- **Local Hand Gestures**: MediaPipe `hand_landmarker.task` (`7.46 MB`) running in `handDetection.worker.ts` with zero frame upload, natural direct-manipulation `dragGlobe()`, two-hand pinch zoom, smart snapping, 3× magnifier lens, cluster cycling, hold-to-select poses, and 17-step camera diagnostics wizard.

---

## 4. Deep-Dive Technical References

- [docs/MATHEMATICAL_MODELS.md](docs/MATHEMATICAL_MODELS.md)
- [docs/API.md](docs/API.md)
- [docs/SCREENING.md](docs/SCREENING.md)
- [docs/REENTRY.md](docs/REENTRY.md)
- [docs/AI_AGENT.md](docs/AI_AGENT.md)
- [docs/CATEGORIES.md](docs/CATEGORIES.md)
- [docs/MAP.md](docs/MAP.md)
- [docs/INCIDENTS.md](docs/INCIDENTS.md)
- [BRUNO_GUIDE.md](BRUNO_GUIDE.md)
