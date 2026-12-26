# DebrisWatch — Implemented Features Inventory

Every feature listed below reflects the **actual source code** in this repository. Status labels are strictly factual.

| Status Label | Meaning |
| :--- | :--- |
| **Implemented & Tested** | Present in source and verified by automated `pytest` / `Vitest` / build checks |
| **Simulation Only** | Educational model or fictional exercise — never real operational telemetry |
| **Optional External Service** | Works with an external API/file or webcam/mic when available; degrades cleanly offline |
| **Partially Verified Hardware** | Software & emulated/mocked tests pass; physical device testing pending |

---

## Feature Matrix

| Category | Feature | Key Source Files | Status |
| :--- | :--- | :--- | :--- |
| **3D Globe & UI** | Full-screen CesiumJS Earth, Natural Earth II local textures, UTC solar day/night lighting, quality presets (`Low / Balanced / High / Ultra`) | `WorldGlobe.tsx`, `HeaderBar.tsx` | Implemented & Tested |
| **3D Globe & UI** | Functional 2D Canvas fallback (`/?mode=2d`) | `Fallback2DView.tsx` | Implemented & Tested |
| **3D Globe & UI** | Single upper-right `•••` grouped menu (Monitoring, Collision, Launches, Tools, Demos) | `MasterMenus.tsx` | Implemented & Tested |
| **Catalog & Categories** | 15,774 CelesTrak active GP objects + 38 non-operational payloads + 32-object reference TLE snapshot | `world-catalog.json`, `public_tle_snapshot.tle`, `world.worker.ts` | Implemented & Tested |
| **Catalog & Categories** | 16 color-coded satellite categories + search by name / NORAD ID + hover/pinned cards + yellow 30-min trajectory | `categories.ts`, `CategoryMenu.tsx`, `MissionCard.tsx` | Implemented & Tested |
| **Map & Geography** | Auto / Globe / Streets map modes, local GeoNames (`779,456` places) + Natural Earth + LGD 2023 India district borders | `EarthMap.tsx`, `geography.ts`, `atlas.ts` | Implemented & Tested *(OSM street tiles require internet)* |
| **Map & Geography** | Point Nemo landmark, offshore marker toggles, shortcuts & separated 2023 archive | `MasterOverlays.ts`, `flight_history.py` | Implemented & Tested |
| **Propagation & Frames** | Strict Mod-10 TLE parser, Alpha-5 IDs, SGP4/SDP4, `TEME ↔ J2000 ↔ ITRF` conversion | `tle.py`, `frames.py`, `propagator.py` | Implemented & Tested |
| **Screening** | Multi-interval brief-encounter screening, pairwise linear-chord + curvature guard, Brent TCA refinement, continuous-pass grouping | `screening.py`, `global_screening.py`, `globalScreening.worker.ts` | Implemented & Tested |
| **Screening** | Unified UTC start / snapshot ID / paging / cancellation across Python & Web Worker | `masterClient.ts`, `globalScreening.worker.ts`, `global_screening.py` | Implemented & Tested |
| **Probability & Ranking** | 2D B-plane `Simulated Pc` (`erf` quadrature), adaptive ranking, `Pc unavailable` honesty rule | `probability.py`, `ranking.py` | Implemented & Tested |
| **Uncertainty** | 6×6 CW STM + diffusion, Monte Carlo check, strict CCSDS CDM/OEM/OPM validation, 3D `1σ/2σ/3σ` ellipsoids | `uncertainty.py`, `MasterOverlays.ts` | Implemented & Tested |
| **Avoidance** | 4-option RTN burn comparison (`DOP853` $J_2$+drag), secondary conjunction rejection, optional `J2000 ECI` catalog re-screen | `maneuver.py`, `scenarios.py` | Simulation Only *(unit-tested)* |
| **Robustness** | Nominal, Stale, Incomplete, and Noisy (`seed=2027042`) tracking replay variants | `robustness.py`, `offline-bundle.v1.json` | Implemented & Tested |
| **Alerts & XAI** | 5-tier severity (`GREEN/YELLOW/ORANGE/RED/PURPLE`), seeded Isolation Forest + EWMA, 8-field XAI, deduplication & expiry | `intelligence.py`, `health.py`, `incidents.ts`, `IncidentPanel.tsx` | Implemented & Tested *(live feed Optional External Service)* |
| **Alerts & XAI** | Hypothetical INR loss calculator (explicit user assumptions only) | `cost.ts`, `CostEstimator.tsx` | Simulation Only |
| **Launches & History** | Launch manifest (`Tracking unavailable`), Launch Library 2 adapter, CSV/JSON ascent trajectory screening | `flight_history.py`, `MasterMenus.tsx` | Implemented & Tested *(live LL2 Optional External Service)* |
| **Launches & History** | Historical replays: `Iridium 33 × Cosmos 2251 (2009)` & `ERS-2 (2024)` | `flight_history.py`, `MasterOverlays.ts` | Simulation Only *(illustrative visual replays)* |
| **Re-entry** | Supplied footprint, RK4 `USSA-1976` survival ablation, ±180° split MC contours, exact LAEA unions, observation audit | `backend/app/reentry/*`, `ReentryPanel.tsx`, `ReentryOverlay.ts` | Simulation Only *(educational model; unit-tested)* |
| **BRUNO AI** | Floating Three.js orb, draggable glass chat, satellite context chip, Demo 9, EN/HI/TE routing, `< 4 s` budget, `scenario_cache.py` | `BrunoOrb.tsx`, `DebrisWatchAI.tsx`, `agent.py`, `tools.py`, `scenario_cache.py` | Implemented & Tested *(external LLM Optional External Service)* |
| **Imagery** | Element84 STAC Sentinel-2 (+ Sentinel-1 / Landsat adapters) parallel search, comparison slider & local PNG/JPEG/WebP/GIF checks | `imagery.py`, `DebrisWatchAI.tsx` | Optional External Service *(offline fallback tested)* |
| **Voice & Gestures** | EN/HI/TE Web Speech STT/TTS, wake-word `"Hey Bruno"`, spoken alert cues | `bruno.ts`, `useBruno.ts` | Partially Verified Hardware *(simulated in CI)* |
| **Voice & Gestures** | Local MediaPipe hand tracking worker, natural `dragGlobe()`, 2-hand zoom, smart snapping, 3× magnifier, cluster cycling, camera diagnostics | `handTracker.ts`, `handDetection.worker.ts`, `gestureSelection.ts`, `gestureLens.ts`, `CameraDiagnosticsModal.tsx` | Partially Verified Hardware *(unit/synthetic tests pass)* |
| **Exports & PWA** | PDF 1.4, CSV, JSON, GeoJSON export; manifest, icons, SHA-256 precached Service Worker (`436` entries) | `reports.ts`, `sw.js`, `finalize_sw.mjs` | Implemented & Tested *(physical Android install pending)* |
| **ESA ML Dataset** | Reproducible CSV loader/validator (keeps physics screening independent) | `ml_loader.py` | Import Support Only *(no pre-trained ESA model claimed)* |
