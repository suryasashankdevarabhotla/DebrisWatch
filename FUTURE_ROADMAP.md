# DebrisWatch — Future Roadmap

The roadmap below separates **verified current capabilities** (already shipped in this repository) from **planned post-hackathon engineering milestones**.

---

## Phase 1 — Physical Device & User Validation (Near Term)
- Benchmark `Low / Balanced / High / Ultra` presets across real desktop GPUs and mid-range Android Chrome devices (target: steady 30+ FPS).
- Field-test BRUNO webcam hand-gesture lighting, ergonomics, and hold timings on diverse built-in laptop cameras.
- Validate Android Chrome PWA home-screen installation, offline relaunch, microphone STT, and TTS voices across English, Hindi, and Telugu.
- Expand native PDF report generation (`reports.ts`) with Unicode font embedding for full Hindi and Telugu script support.

## Phase 2 — Higher-Fidelity Orbital & Covariance Pipelines
- Add validated automated ingestion for **CCSDS CDM v2**, **OEM/OPM XML**, and additional public orbital debris groups with differential snapshot updates.
- Integrate numerical force-model options (higher-degree geopotential harmonics, solar radiation pressure, NRLMSISE-00 / JB2008 drag) for longer prediction horizons.
- Support multi-burn, finite-thrust, and electric-propulsion low-thrust avoidance maneuver planning alongside impulsive RTN options.
- Add full background-scheduled catalog rescreening with delta alert notifications for sustained deployments.

## Phase 3 — Validated Machine Learning & Risk Modeling
- When permissioned **ESA Kelvins / Spacecraft Anomaly / Encounter** datasets are supplied locally, run reproducible time-split training and benchmark calibration against the physics-based adaptive risk ranking baseline (via `backend/app/ml_loader.py`).
- Add uncertainty-aware anomaly scoring with operator-supplied nominal flight envelopes and explainable drift diagnostics.

## Phase 4 — Re-entry, Geospatial & Earth Observation Enhancements
- Upgrade educational atmospheric entry with optional space-weather flux (`F10.7` / `Ap`) inputs and validated open-source aerothermal benchmark comparisons.
- Add optional dated population density (e.g., WorldPop) and gridded wind datasets with transparent licensing and resolution labels.
- Expand co-registered multi-sensor imagery comparison across Sentinel-1 SAR, Sentinel-2 optical, and Landsat 8/9 scenes.

## Phase 5 — Operational Collaboration & Packaging
- Optional opt-in multi-user workspaces, audit logs, and role-based access control for institutions running self-hosted instances.
- Optional native Android wrapper (TWA / Capacitor) alongside the installable PWA for managed classroom or exhibition tablets.
- Formal accessibility audit (WCAG 2.2 AA) across floating glass windows, keyboard focus traps, and screen-reader announcements.
