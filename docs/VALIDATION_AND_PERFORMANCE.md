# DebrisWatch Validation and Performance Report

This report records only directly observed test outcomes, reference comparisons, and measured timings from this repository's validation runs on Windows 11.

---

## 1. Scientific & Functional Validation (Backend `pytest`)

Command executed: `.\.venv\Scripts\python.exe -m pytest backend\tests -v`
Result: **32 passed, 0 failed** (`31.38 s`).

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

3. **Challenge C — Adaptive Risk Ranking vs. Distance-Only Baseline** (`test_ranking.py`):
   - In Replay 2 (`Nominal`), `DEBRIS-BETA` (`1.0981 km`, `Simulated Pc: 4.69e-06`, TCA `+1.15 h`) ranks **#2** adaptively (`Distance Baseline #3`), outranking `DEBRIS-GAMMA` (`1.0562 km`, `Simulated Pc: 7.98e-22`, TCA `+5.45 h`, `Distance Baseline #2`).
   - `PROVEN_HIGH_RISK` (`DEBRIS-ALPHA`, `Simulated Pc: 1.35e-03`) is explicitly separated from `UNCERTAIN_REVIEW` (`Stale` and `Incomplete`) and `Pc unavailable` `Screening Priority` events.

4. **Challenge D — Simulated Avoidance** (`test_maneuver.py`):
   - Primary spacecraft propagates with `DOP853` $J_2$+Drag without editing any TLE (`tle_line1` / `tle_line2` remain `None`).
   - **Nominal Replay 2**:
     - `No Action`: `0.0958 km`, `Simulated Pc: 1.35e-03`, `1.26σ` -> **Rejected**.
     - `Option A (0.36 m/s Early Prograde)`: `7.1652 km`, `Simulated Pc: 1.88e-245`, `33.42σ` -> **Recommended** (lowest $\Delta v$ qualifying).
     - `Option B (0.922 m/s Radial + Normal)`: `1.6336 km`, `Simulated Pc: 7.68e-27`, `10.44σ` -> **Qualifies**.
     - `Option C (0.65 m/s Retrograde)`: Clears primary (`12.388 km`) but secondary re-screening flags `0.271 km` close approach with `DEBRIS-DELTA` -> **Rejected**.
     - `Option D (1.85 m/s High-Impulse)`: Exceeds `1.50 m/s` propellant budget & violates payload constraint -> **Rejected**.

5. **Challenge E — Robustness Variants** (`test_robustness.py`):
   - **Stale (42 h epoch + drag drift)**: `DEBRIS-ALPHA` shifts to `1.5669 km`, `Simulated Pc` dilutes to `1.97e-05` (`UNCERTAIN_REVIEW`), `Option A` drops to `1.77σ` (`< 2.5σ` required -> **Rejected**), and recommendation deterministically switches to **`Option B (0.922 m/s, 3.158 km, 2.98σ)`**.
   - **Incomplete**: Covariance stays `None`, `Simulated Pc` reports `"Pc unavailable"`, and automated burn recommendation is held (`recommended_option_id = None`).
   - **Noisy (`seed = 2027042`)**: Deterministic across repeated runs; visibly shifts miss distances, `Pc`, alert order (`DEBRIS-GAMMA #1`, `DEBRIS-BETA #2`, `DEBRIS-ALPHA #3`), and flips `Option B` to rejected (`0.585 km`).

---

## 2. Frontend Unit & Browser E2E / Performance Measurements

### Frontend Unit Tests (`cd frontend && npm.cmd test`)
- `tests/math.test.ts` (3 tests) + `tests/client.test.ts` (1 test): **4 passed, 0 failed**.

### Production Build (`npm.cmd run build`)
- `dist/index.html`: `1.04 kB` (gzip `0.54 kB`)
- `dist/assets/index-*.css`: `39.78 kB` (gzip `9.18 kB`)
- `dist/assets/index-*.js`: `279.99 kB` (gzip `87.69 kB`)
- `dist/assets/cesium-*.js`: `4,264.00 kB` (gzip `1,146.07 kB`)
- Service worker precache manifest (`dist/sw.js`): **353 entries** (including app shell, icons, Natural Earth II tiles, Cesium assets/workers, and `offline-bundle.v1.json` at `7,170.8 KB`).

### Real Chrome E2E, Performance & Offline Measurements (`scripts/perf_e2e_verify.mjs`)

| Test Environment | Browser / Build | Resolution & Catalog Size | Quality Mode | Measured Result | Target Comparison |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Windows Desktop (3D WebGL)** | Chrome `158.0.8127.89` | `1440x900` · 9–30 objects | `Balanced` | **`58.0 FPS`** (`174` frames / `3000 ms`) | Exceeds 30 FPS target |
| **Cached Scenario Switches** | Chrome `158.0.8127.89` | `1440x900` | `Balanced` | **`106 ms`** (Replay 3), **`116 ms`** (Replay 2), **`168 ms`** (Public TLE 30-obj) | Well under `< 1000 ms` target |
| **Emulated Android Phone (Portrait & Landscape)** | Chrome `158.0.8127.89` (DevTools mobile emulation, `hasTouch=true`) | `412x915` / `915x412` | `Fast` (auto-selected) | **`55.0 FPS`** (`166` frames / `3017 ms`), `44 px` touch targets, `0` horizontal overflow | Exceeds 30 FPS target *(emulated)* |
| **2D Fallback (`?mode=2d`)** | Chrome `158.0.8127.89` | `1440x900` | N/A (2D Canvas) | Rendered Natural Earth II map, day/night terminator, clickable markers | Verified |
| **Offline Smoke Test** | Chrome `158.0.8127.89` (`setOffline=true`, FastAPI stopped) | `1440x900` | `Balanced` | App loaded from SW Cache Storage, displayed `Offline · Saved Simulation Snapshot`, all 4 scenarios & variants ran cleanly | Verified |

### Unverified / Scope Notes
- **Physical Android Hardware & Live HTTPS Install Flow**: Mobile verification ran under Chrome headless mobile touch emulation (`412x915` and `915x412`), not on a physical Android phone or physical Microsoft Edge install prompt; live HTTPS deployment must be hosted on TLS to trigger production `beforeinstallprompt` on mobile devices.
- **Custom TLE Live Screening**: Tested via FastAPI `TestClient` (`422` on malformed checksum, `200` on valid SGP4 catalog); offline mode intentionally disables custom TLE submission because it requires a live backend.
