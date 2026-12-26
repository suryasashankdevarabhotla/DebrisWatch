# DebrisWatch — Testing & Verification Guide

This document describes how to run all automated tests, records the verified results and performance measurements from the latest build (`feature/bruno-fast-replies`, commit `8724c1d`), and honestly states what has not been tested on physical hardware.

---

## 1. Automated Test Commands (Windows PowerShell)

```powershell
# Backend test suite (14 modules, 77 tests)
.\.venv\Scripts\python.exe -m pytest -q backend\tests

# Frontend unit & regression tests (16 modules, 69 tests)
Set-Location frontend
npm.cmd test

# TypeScript typecheck + Vite production build + Service Worker finalization
npm.cmd run build
Set-Location ..
```

Optional headless Chromium E2E scripts (requires Chromium / Playwright setup):
```powershell
node scripts\perf_e2e_verify.mjs
node scripts\master_e2e_verify.mjs
```

---

## 2. Verified Test Results (`8724c1d`)

| Suite | Command | Result | Duration / Notes |
| :--- | :--- | :--- | :--- |
| **Backend (`pytest`)** | `.\.venv\Scripts\python.exe -m pytest -q backend\tests` | **77 passed, 0 failed** | `~60.57 s`; 1 benign dependency warning (`StarletteDeprecationWarning: Using httpx with starlette.testclient is deprecated; install httpx2 instead.`) |
| **Frontend (`Vitest`)** | `npm.cmd test` | **16/16 files, 69/69 tests passed** | `~8.05 s` |
| **Production Build** | `tsc -b && vite build && node ../scripts/finalize_sw.mjs` | **PASS** | `~19.17 s`; **436 precache entries** (`sw.js`) |

---

## 3. Test Coverage Breakdown

### Backend (`backend/tests/` — 14 files)
- `test_tle.py`: Modulo-10 checksum, length/prefix/ID mismatch rejection, CelesTrak 32-object snapshot parsing, SGP4 decay error handling.
- `test_frames.py`: `TEME ↔ J2000 ↔ ITRF` orthogonality, round-trip accuracy, Vallado Example 3-15 vector check, frame-invariant separation.
- `test_screening.py`: Harmless crossing (0 false alerts), brief mid-step head-on encounter guard, Brent TCA refinement, CALSPHERE `90000`/`90001` multi-interval regression (~`1.67 km` at `+482 s`).
- `test_probability.py`: Closed-form isotropic & anisotropic `scipy.integrate.dblquad` 2D B-plane `Pc` verification, probability dilution, `Pc unavailable` on missing inputs.
- `test_ranking.py`: Adaptive risk ranking vs. distance-only baseline, separation of `PROVEN_HIGH_RISK`, `UNCERTAIN_REVIEW`, and `Screening Priority`.
- `test_maneuver.py`: `DOP853` $J_2$+drag RTN burns (never editing TLEs), secondary conjunction rejection, fuel/mission constraints, optional post-maneuver `J2000 ECI` catalog screening.
- `test_robustness.py`: Nominal, Stale (42 h drag drift shifting optimal option), Incomplete (null covariance preserved), and Noisy (fixed seed `2027042`).
- `test_v2_features.py`: Alpha-5 6-digit NORAD IDs, COSPAR IDs, multi-pass public catalog pairs, health feed deduplication & expiry.
- `test_world.py`: Public catalog & SOCRATES endpoint handling and offline fallbacks.
- `test_master_integration.py`: 6×6 CW STM propagation, cross-correlation growth, Monte Carlo validation, strict CCSDS CDM/OEM/OPM validation, spatial voxel global screening equivalence vs. brute force, 5-tier XAI severity (`PURPLE` on disconnected telemetry), launch honesty, historical replays, Point Nemo & 2023 archive.
- `test_reentry.py`: Refusal on missing manifests, domain guards, mass conservation (`Δm=0`), ±180° split footprints, deduplicated LAEA overlaps, `STALE RIG`, observation conflict audit trails.
- `test_ai_agent.py`: Context-bound routing (`approaching`, `compareSatellites`, `custom_alert`, history), EN/HI/TE routing, upload consent, STAC imagery adapters, honest fallbacks.
- `test_bruno_timing.py`: `< 4 s` backend response budgets, `scenario_cache.py` Demo 9 hit path, slow-LLM timeout cutoff preserving local tool results.
- `test_api.py`: FastAPI `/api/v1/*` contract round-trips and HTTP `422` validation errors.

### Frontend (`frontend/tests/` — 16 files)
`ai.test.ts`, `bruno.test.ts`, `calibration.test.ts`, `categories.test.ts`, `client.test.ts`, `geography.test.ts`, `gestures.test.ts`, `globeDrag.test.ts`, `importTle.test.ts`, `incidents.test.ts`, `master.test.ts`, `math.test.ts`, `reentry.test.ts`, `responseTime.test.ts`, `screening_regression.test.ts`, `v2.test.ts` — covering:
- Worker `CALSPHERE 90000/90001` regression & continuous-pass grouping.
- Natural direct-manipulation `dragGlobe()` directions (up/down/left/right & diagonals).
- Hand pose hold timers, cluster cycling, 3× magnifier snapping, and camera calibration diagnostics.
- Response-time timeouts (`3.6 s` client abort), cancellation, and fast local answers.
- Category filtering, map/atlas lookup, incident deduplication, re-entry GeoJSON handling, and offline bundle contracts.

---

## 4. Measured Performance Highlights

### Full Active-File Screening Regression (Historical Local Runs)
- **CALSPHERE `90000`/`90001` (`15 min`, `5 km`):** Previously missed (`0` encounters in old worker); now detected in both Python and browser worker (~`1.67 km` at `+482 s`).
- **Continuous-pass grouping:** Reduced duplicate per-sample rows (`59 → 1` for a single continuous pass, `10 → 3` for three separated passes).
- **Pairwise linear-chord + curvature guard:** Cut false candidate intervals drastically on the 15,774-object active snapshot (`1,027,170` down to a small fraction before refinement).

### BRUNO Fast Replies (`8724c1d` Local Measurements)
- **Cold Demo 9 request:** `16,542 ms → 147.8 ms` (via `scenario_cache.py` validated saved exercise cache).
- **STAC imagery parallel search:** `4,969 ms → 1,633 ms`.
- **Browser UI `Compare ISS and Hubble`:** `455 ms`.
- **Browser UI general question (local fallback):** `425 ms`.

*(See [docs/VALIDATION_AND_PERFORMANCE.md](docs/VALIDATION_AND_PERFORMANCE.md) and [BRUNO_GUIDE.md](BRUNO_GUIDE.md) for earlier reference tables.)*

---

## 5. Honest Verification Scope & Untested Hardware

The following items have **not** been independently verified on physical devices or live paid credentials:
- Physical webcam hand-gesture lighting, latency, and ergonomics on varied webcams.
- Physical Android Chrome home-screen installation, microphone STT, and TTS voices (automated mobile layout checks used emulated viewports).
- Live external OpenAI/Gemini/Ollama provider latency (tested with mocked/delayed providers and local fallback).
- Live operator spacecraft health telemetry server connections.
- Hardware-GPU desktop FPS profiling across varied GPUs (headless Chromium tests used SwiftShader software WebGL).
