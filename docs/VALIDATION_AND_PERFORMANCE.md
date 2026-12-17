# DebrisWatch Validation and Performance Report

This report records only directly observed test outcomes, reference comparisons, and measured timings from this repository's validation runs on Windows.

---

## 1. Scientific & Functional Validation (Backend `pytest`)

Command executed: `.\.venv\Scripts\python.exe -m pytest backend\tests -v`
Result: **60 passed, 0 failed** (`66.51 s`, schema `1.1.0`).

Key added verification modules:
- **`test_master_integration.py` (`8` tests)**: Full 6×6 CW STM propagation + cross-correlation growth (`R<->Vt`) + deterministic Monte Carlo validation; rejection of invalid/missing covariances (`Uncertainty Unavailable`); CCSDS CDM `m^2 -> km^2` conversion; orthonormal 6×6 RTN block transform; exact equivalence of spatial voxel global screening vs exhaustive pairwise brute force (`150` objects, `<=35 km`, `100%` pair coverage, `Pc unavailable`); 5-tier severity (`PURPLE` on disconnected telemetry, `RED` thermal anomaly + XAI); launch schedule honesty (`Tracking unavailable`), timing offset sensitivity (`+0s` vs `+90s`), **Iridium 33 × Cosmos 2251** (789 km orbital only) & **ERS-2** (unconfirmed recovery coords), Cyan **Point Nemo** & separated 2023 archive; FastAPI endpoints roundtrip.
- **`test_reentry.py` (`12` tests)**: Refusal on insufficient properties, invalid covariance rejection, unsupported altitude stoppage, mass conservation (`Δm=0`), bimodal split footprints, antimeridian ±180° splitting, ocean vs unavailable coverage, exact LAEA deduplicated union, STALE RIG warning, and observation conflict/audit trails.

### Summary of Verified Reference & Edge Cases

1. **Challenge A — Orbit Propagation & Frame Transformations** (`test_tle.py`, `test_frames.py`):
   - **CelesTrak GP Public Snapshot (`2026-12-06T06:07:30Z`)**: All 32 objects parse cleanly and validate Modulo-10 checksums.
   - **Malformed TLEs & SGP4 Errors**: Checksum mismatches (`CHECKSUM_MISMATCH`), wrong line lengths (`LINE1_LENGTH`), wrong prefixes (`LINE1_PREFIX`, `LINE2_PREFIX`), catalog ID mismatches (`CATNR_MISMATCH`), empty inputs (`EMPTY_INPUT`), and decayed-orbit SGP4 non-zero error codes (`SGP4PropagationError`) raise structured errors explicitly (and HTTP `422` via FastAPI).
   - **Coordinate Frame Accuracy**:
     - `teme_to_j2000_matrix` verified orthogonal ($Q^T Q = I$ within `1e-13`, $\det = +1$).
     - `teme_to_j2000` <-> `j2000_to_teme` round-trip error `< 1e-11 km`.
     - `teme_to_itrf` matches `teme_to_j2000 -> j2000_to_itrf` within `1e-10 km`.
     - **Vallado Example 3-15 Reference Vector (`2004-04-06 UT1`)**: GMST (`312.8098943 deg`) matched within `< 1e-4 deg`; PEF coordinates `[-9575.258, -3479.905, 813.959] km` matched within `< 0.01 km`.
     - Equal-UTC separation between ISS (`25544`) and CSS Tianhe (`48274`) confirmed invariant across TEME, J2000, and ITRF within `< 1e-10 km`.

2. **Challenge B — Closest Approach & Collision Probability (`Pc`)** (`test_screening.py`, `test_probability.py`):
   - **Harmless Crossing (`replay-1-harmless-crossing`)**: Crossing 540 km orbits sharing the equatorial node (~0.1 km geometric MOID) phased 17.3 min apart maintain `6811.405 km` minimum equal-UTC separation and trigger **0** collision alerts.
   - **Brief Mid-Step Encounter Guard**: Synthetic head-on encounter (`> 14 km/s` relative speed, `0.15 km` miss strictly at `1830.0 s` halfway between `1800 s` and `1860 s` coarse steps where endpoints are `> 400 km` apart) was detected and refined within `< 0.05 s` in TCA and `< 0.01 km` in separation.
   - **2D B-Plane `Pc` Reference Verification**:
     - Isotropic centered Gaussian matched closed-form $1 - \exp(-R^2 / 2\sigma^2)$ within `< 1e-12`.
     - Anisotropic off-center case matched direct 2D `scipy.integrate.dblquad` within `< 1e-10`.
     - Missing covariance or missing hard-body radius strictly returns `pc = None` and `"Pc unavailable"`.
     - Enlarging covariance at fixed miss distance confirmed **probability dilution** (`Pc` drops rather than rising artificially).

3. **Challenge C — Adaptive Risk Ranking vs. Distance-Only Baseline** (`test_ranking.py`, `test_v2_features.py`):
   - In Replay 2 (`Nominal`), `DEBRIS-BETA` pass 2 (`1.1195 km`, `Simulated Pc: 4.00e-06`, TCA `+1.15 h`) ranks **#2** adaptively (`Distance Baseline #3`), outranking `DEBRIS-GAMMA` (`1.0562 km`, `Simulated Pc: 7.98e-22`, TCA `+5.45 h`, `Distance Baseline #2`), while earlier pass 1 (`14.8253 km`, `06:21:13Z`) carries a distinct `alert_id` and baseline-only screening status.
   - `PROVEN_HIGH_RISK` (`DEBRIS-ALPHA`, `Simulated Pc: 1.35e-03`) is explicitly separated from `UNCERTAIN_REVIEW` (`Stale` and `Incomplete`) and `Pc unavailable` `Screening Priority` events.

4. **Challenge D — Simulated Avoidance** (`test_maneuver.py`, `test_v2_features.py`):
   - Primary spacecraft propagates with `DOP853` $J_2$+Drag without editing any TLE (`tle_line1` / `tle_line2` remain `None`), bound strictly per encounter via `avoidance_by_alert`.
   - **Nominal Replay 2 — `DEBRIS-ALPHA`**:
     - `No Action`: `0.0958 km`, `Simulated Pc: 1.35e-03`, `1.26σ` -> **Rejected**.
     - `Option A (0.36 m/s Early Prograde)`: `7.1652 km`, `Simulated Pc: 1.88e-245`, `33.42σ` -> **Recommended** (lowest $\Delta v$ qualifying).
     - `Option B (0.922 m/s Radial + Normal)`: `1.6336 km`, `Simulated Pc: 7.68e-27`, `10.44σ` -> **Qualifies**.
     - `Option C (0.65 m/s Retrograde)`: Clears primary (`12.388 km`) but secondary re-screening flags `0.271 km` close approach with `DEBRIS-DELTA` -> **Rejected**.
     - `Option D (1.85 m/s High-Impulse)`: Exceeds `1.50 m/s` propellant budget & violates payload constraint -> **Rejected**.
   - **Nominal Replay 2 — `DEBRIS-BETA` Pass 2 (`07:09:00Z`)**: Evaluates its own `beta_prograde_1` recommendation inside `avoidance_by_alert` so Beta never displays Alpha's maneuver; `DEBRIS-BETA` Pass 1 (`06:21:13Z`) reports `supported = False` (no uncalculated burn substituted).

5. **Challenge E & v2 Regressions — Robustness, 6-Digit Alpha-5 IDs & Health Telemetry** (`test_robustness.py`, `test_v2_features.py`):
   - **Alpha-5 & COSPAR**: `A0001 -> 100001`, `B1234 -> 111234`, `26042B -> 2026-042B`, plus orbital period bounds validated.
   - **Full Public Catalog (`public-tle-catalog`)**: Plots all `32/32` CelesTrak objects (`failed_count = 0`, `health_feed_status = DISCONNECTED`) and verifies multi-pass SGP4 pairs produce distinct `alert_id` and `tca_utc` records over 24 h.
   - **Spacecraft Health Telemetry**: Disconnected feed reports `"Health data unavailable"`; repeat out-of-range measurements deduplicate (`deduplicated_count = 1`), default omitted causes to `"Cause under investigation"`, and drop expired records once `eval_dt >= expires_utc`.
   - **Stale (42 h epoch + drag drift)**: `DEBRIS-ALPHA` shifts to `1.5669 km`, `Simulated Pc` dilutes to `1.97e-05` (`UNCERTAIN_REVIEW`), `Option A` drops to `1.77σ` (`< 2.5σ` required -> **Rejected**), and recommendation deterministically switches to **`Option B (0.922 m/s, 3.158 km, 2.98σ)`**.
   - **Incomplete**: Covariance stays `None`, `Simulated Pc` reports `"Pc unavailable"`, and automated burn recommendation is held (`recommended_option_id = None`).
   - **Noisy (`seed = 2027042`)**: Deterministic across repeated runs; visibly shifts miss distances, `Pc`, alert order (`DEBRIS-GAMMA #1`, `DEBRIS-BETA #2`, `DEBRIS-ALPHA #3`), and flips `Option B` to rejected (`0.585 km`).

---

## 2. Frontend Unit & Browser E2E / Performance Measurements

### Frontend Unit Tests (`cd frontend && npm.cmd test`)
- `9` test files (`importTle`, `master`, `math`, `incidents`, `client`, `geography`, `reentry`, `v2`, `categories`): **32 passed, 0 failed** (`5.87 s`).

### Production Build (`npm.cmd run build`)
- `dist/index.html`: `1.04 kB` (gzip `0.54 kB`)
- `dist/assets/reentryParse.worker-*.js`: `0.78 kB`
- `dist/assets/world.worker-*.js`: `20.67 kB`
- `dist/assets/orbitWorker-*.js`: `23.91 kB`
- `dist/assets/globalScreening.worker-*.js`: `26.69 kB`
- `dist/assets/index-*.css`: `74.43 kB` (gzip `17.17 kB`)
- `dist/assets/index-*.js`: `308.76 kB` + `515.31 kB` (gzip `168.87 kB`)
- `dist/assets/cesium-*.js`: `4,258.45 kB` (gzip `1,144.17 kB`)
- Service worker precache manifest (`dist/sw.js`): **426 entries** (`debriswatch-v1-075947b227f8`, including `offline-bundle.v1.json` `12,854.0 KB` and `master-bundle.v1.json` `31.5 KB`).

### Master Chrome E2E & Offline Verification (`scripts/master_e2e_verify.mjs`, `2026-12-17T09:13:17Z`)

| Verification Case | Configuration | Directly Observed Measurement | Notes |
| :--- | :--- | :--- | :--- |
| **Full Catalogue Rendering** | Chrome headless SwiftShader (`1366x820`) | `15,806 satellites` plotted cleanly, `initialLoadMs: 4626 ms`, `onlineHttpFailures: []` | Render-on-demand idle FPS `1.8`, Encounter Play `2.3 FPS` under CPU SwiftShader software WebGL rasterizer |
| **Grouped 24-Item `•••` Menu & Subpanels** | Desktop `1366x820` | `4` accordion groups, `24` menu items; Global Screening `500/500 Valid · 124,750 Pairs (100%) · 14 Encounters · 677.88 ms`; 6×6 CW STM `Measured Uncertainty HIGH · Cross-corr R<->Vt: -0.9951 · MC 1σ: 66.5%` | `0` page errors |
| **Hackathon Demos (DEMO 5–8) & Avoidance Lab** | Desktop `1366x820` | DEMO 5 Iridium orbital-only notice, DEMO 6 ERS-2 non-fabricated notice, DEMO 7 `SIM-SAT-4 (Fictional Exercise)` sheet, DEMO 8 `RED · CRITICAL ANOMALY` XAI badge, DEMO 2->3 `Stale` tracking switch | `0` console/HTTP failures while online |
| **Emulated Android Mobile Portrait** | `390x844` (`hasTouch=true`, `Low` auto-preset) | **`46.4 FPS`**, `menuBtnSize: 46x46 px` (`>= 44 px`), `horizontalOverflowPx: 0` | Emulated mobile browser viewport |
| **Offline PWA Smoke Test** | `setOffline(true)` + FastAPI stopped | `debriswatch-v1-075947b227f8` (`426` precached entries), reloaded cleanly offline with all `8/8` Hackathon Demos active | Verified without live backend |

### Scope & Limitations Disclosed
- Desktop Chrome E2E runs used `--enable-unsafe-swiftshader` CPU software rasterization inside headless verification; hardware GPU desktop rendering (`Balanced`/`High`) and physical Android device testing remain unmeasured in automated headless CI.
- Physical Microsoft Edge / Android Chrome home-screen install prompts require serving `frontend/dist` over HTTPS (or localhost in an interactive browser window).
