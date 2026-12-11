# DebrisWatch Validation and Performance Report

This report records only directly observed test outcomes, reference comparisons, and measured timings from this repository's validation runs on Windows 11.

---

## 1. Scientific & Functional Validation (Backend `pytest`)

Command executed: `.\.venv\Scripts\python.exe -m pytest backend\tests -v`
Result: **36 passed, 0 failed** (`65.30 s`, schema `1.1.0`).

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
- `tests/math.test.ts` (3 tests) + `tests/client.test.ts` (1 test) + `tests/v2.test.ts` (4 tests): **8 passed, 0 failed** (`1.63 s`).

### Production Build (`npm.cmd run build`)
- `dist/index.html`: `1.04 kB` (gzip `0.55 kB`)
- `dist/assets/orbitWorker-*.js`: `23.91 kB` (ES module Web Worker with `satellite.js`)
- `dist/assets/index-*.css`: `49.18 kB` (gzip `10.94 kB`)
- `dist/assets/index-*.js`: `308.76 kB` + `343.45 kB` (gzip `111.28 kB` for lazy chunk)
- `dist/assets/cesium-*.js`: `4,258.27 kB` (gzip `1,144.08 kB`)
- Service worker precache manifest (`dist/sw.js`): **355 entries** (`debriswatch-v1-529b6eeaa73d`, including app shell, icons, Natural Earth II tiles, Cesium assets/workers, and `offline-bundle.v1.json` at `12,836.9 KB`, schema `1.1.0`).

### Real Chrome E2E, Performance & Offline Measurements (`scripts/perf_e2e_verify.mjs`, `2026-12-11T06:02:31Z`)

| Test Environment | Browser / Build | Resolution & Catalog Size | Quality Mode | Measured Result | Target Comparison |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Windows Desktop (3D WebGL)** | Chrome `158.0.8127.108` | `1440x900` · `32/32` plotted objects | `Balanced` | **`36.7 FPS`** (`93` frames / `2534 ms`), `catalogLoadMs: 3802` (`Local snapshot` via FastAPI), `0` horizontal overflow, `low-graphics` blur-off verified | Exceeds 30 FPS target |
| **Emulated Android Phone (Portrait & Landscape)** | Chrome `158.0.8127.108` (DevTools mobile emulation, `hasTouch=true`) | `412x915` / `915x412` | `Fast` (auto-selected) | **`56.4 FPS`** (`141` frames / `2500 ms`), `44 px` touch targets, `398 px` visible globe, `0` horizontal overflow (`Summary`, `Orbit`, `Alerts (29)` tabs) | Exceeds 30 FPS target *(emulated)* |
| **2D Fallback (`?mode=2d`)** | Chrome `158.0.8127.108` | `1440x900` | N/A (2D Canvas) | `2D Fallback Mode` badge, `Plotted: 32/32`, `SENTINEL-2B` search & pinned card verified | Verified |
| **Critical 8/8 Interactive Workflows** | Chrome `158.0.8127.108` | `1440x900` & `412x915` | `Balanced` / `Fast` | First-screen onboarding, `ISS (ZARYA)` (`25544`) card, `Previous view` & dismiss, two-pass pair (`01:52:38Z` vs `06:15:20Z`), health dedup/unknown cause/expiry, Beta vs Alpha burn isolation & TCA `00:00:00` -> `Time since closest approach`, INR `₹2,300` calculator + negative rejection, Custom TLE -> `Reset` restore (`errors: []`) | `8/8` passed |
| **Offline Smoke Test** | Chrome `158.0.8127.108` (`setOffline=true`, FastAPI stopped) | `1440x900` | `Balanced` | `Offline demo ready` observed; reloaded offline, `Saved simulation` label shown, `ISS (ZARYA)` search and all replays worked (`errors: []`) | Verified |

### Unverified / Scope Notes
- **Physical Android Hardware & Live HTTPS Install Flow**: Mobile verification ran under Chrome headless mobile touch emulation (`412x915` and `915x412`), not on a physical Android phone or physical Microsoft Edge install prompt; live HTTPS hosting is needed for browser `beforeinstallprompt` installation on mobile devices.
- **Custom TLE Live Screening**: Verified in both FastAPI `TestClient` (`422` on malformed checksum, `200` on valid SGP4 catalog) and desktop Chrome E2E (`Custom TLE -> Run Online SGP4 Screen -> Reset`); offline mode intentionally requires a live local FastAPI server for new custom TLE uploads.
