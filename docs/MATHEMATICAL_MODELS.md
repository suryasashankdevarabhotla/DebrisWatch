# DebrisWatch — Mathematical & Physical Models Reference

Every calculation in DebrisWatch separates orbital physics, encounter screening, covariance propagation, statistical collision probability, atmospheric ablation, and telemetry anomaly detection across distinct pure-Python/TypeScript modules with explicit operating bounds and units.

---

## 1. Orbital Propagation & Reference Frames
- **Public Catalog (`backend/app/tle.py`, `backend/app/propagator.py`)**: Standard **NORAD SGP4/SDP4** (`sgp4==2.27` in Python, `satellite.js` v7.2 Off-Thread Web Worker in browser) evaluated over OMM GP JSON (`world-catalog.json`) and curated TLE snapshots (`public_tle_snapshot.tle`).
- **Maneuver & Fictional Conjunction Propagator**: SciPy **`DOP853`** high-order Runge-Kutta numerical integration in ECI (`MU_EARTH_KM3_S2 = 398600.4418 km^3/s^2`, Earth $J_2$ zonal harmonic perturbation + Vallado piecewise exponential atmospheric drag with ballistic coefficient $B_C$).
- **Coordinate Transformations (`backend/app/frames.py`)**:
  - `TEME <-> J2000` (equinox equation + IAU-76/80 precession/nutation matrix $Q$, verified $Q^T Q = I$ to $<10^{-13}$).
  - Equal-UTC pairwise comparisons are strictly performed in inertial frame (`TEME`/`ECI`); **Earth-fixed `ITRF/ECEF`** conversion (GMST Greenwich sidereal rotation + polar motion approximation) is isolated exclusively to 3D CesiumJS display coordinates.
  - **`RTN` (Radial, Transverse/Along-Track, Normal)**: Orthonormal right-handed local orbital frame $\hat{\mathbf{R}} = \mathbf{r}/\|\mathbf{r}\|$, $\hat{\mathbf{N}} = (\mathbf{r}\times\mathbf{v})/\|\mathbf{r}\times\mathbf{v}\|$, $\hat{\mathbf{T}} = \hat{\mathbf{N}}\times\hat{\mathbf{R}}$.

---

## 2. Full-Catalogue Global Screening & Closest Approach
- **Pairwise Screening (`backend/app/screening.py`)**: Coarse uniform time grid + approaching-to-receding kinematic chord guard catching fast sub-km passes strictly between coarse grid steps + 1D bounded **Brent minimization** (`scipy.optimize.minimize_scalar`) on Euclidean inertial separation $\|\mathbf{r}_2(t)-\mathbf{r}_1(t)\|$.
- **Full-Catalogue Spatial Hashing (`backend/app/global_screening.py` & `globalScreening.worker.ts`)**:
  1. Perigee/apogee orbital shell pruning with $\pm 65\,\text{km}$ safety margin: drops impossible pairs in $O(1)$.
  2. Vectorized `SatrecArray.sgp4` batch evaluation across configurable prediction windows (`15m..24h`).
  3. 3D Spatial Voxel Hashing with cell size $\text{cell} = d_{\text{thresh}} + v_{\max,\text{rel}}(\Delta t/2) + 45\,\text{km}$ so no collision candidate can cross between neighbor cells uninspected, followed by local Brent/Golden-section refinement.
  4. Public TLE/GP conjunctions strictly mark **`Pc unavailable`** because public TLEs contain zero uncertainty covariance or hard-body radii.

---

## 3. Full 6×6 State-Covariance Propagation (`backend/app/uncertainty.py`)
- **Clohessy–Wiltshire (CW / Hill) State Transition Matrix $\Phi(\Delta t)$**: Linearized relative orbital motion in `RTN` with mean motion $n = \sqrt{\mu / \|\mathbf{r}\|^3}$, propagating position-position ($P_{rr}$), position-velocity cross-correlations ($P_{rv}$), and velocity-velocity ($P_{vv}$):
  $$P_{\text{RTN}}(t) = \Phi(\Delta t) P_0 \Phi(\Delta t)^T + Q(\Delta t)$$
  where $Q(\Delta t)$ integrates continuous white-noise drag/solar acceleration diffusion along track and radially ($\frac{1}{3}q\Delta t^3$, $\frac{1}{2}q\Delta t^2$, $q\Delta t$).
- **6×6 Block Transform**: $T_6 = \text{diag}(R_{\text{RTN}\to\text{ECI}}, R_{\text{RTN}\to\text{ECI}})$ verified orthonormal ($T_6^T T_6 = I_6$).
- **Monte Carlo Check**: Deterministic seeded `np.random.default_rng(seed)` sampling of `N` multivariate draws checking 1D `1σ` (`~68.27%`), `2σ` (`~95.45%`), `3σ` (`~99.73%`), and 3D `9-sigma` $\chi^2_3$ containment.
- **Honesty Classification**: Strictly separates `Measured Uncertainty`, `Estimated Uncertainty`, `Simulated Uncertainty`, and `Uncertainty Unavailable` (rejecting non-positive-definite or asymmetric covariances).

---

## 4. 2D Encounter B-Plane Collision Probability & Adaptive Risk Ranking
- **Encounter-Plane `Pc` (`backend/app/probability.py`)**: Rotates combined ECI position covariance $C_1 + C_2$ into the 2D conjunction encounter plane orthogonal to $\mathbf{v}_{\text{rel}}$ and evaluates the integral of the bivariate Gaussian over the circular hard-body radius $R_{\text{HBR}} = R_1 + R_2$ via exact 1D `scipy.special.erf` Gauss–Legendre reduction (verified vs `dblquad` to $<10^{-10}$). Demonstrates authentic **probability dilution**: staler/larger covariance reduces peak `Pc` when miss distance > 0, never artificially inflating `Pc`.
- **Adaptive Ranking (`backend/app/ranking.py`)**: Separately prioritizes `PROVEN_HIGH_RISK`, `UNCERTAIN_REVIEW`, and `Screening Priority` (when `Pc` is unavailable) with explicit comparison vs a naive distance-only ranking baseline.

---

## 5. Simulated Autonomous Avoidance & Post-Maneuver Re-Screening
- Impulsive $\Delta\mathbf{v}_{\text{RTN}}$ applied analytically to osculating ECI state at burn offset $t_b$ and numerically propagated forward with the identical `DOP853` model (never modifying public TLE lines).
- Compares Baseline `No Action` (Yellow), Fuel-Efficient Early burn (Green if recommended), Delayed/Alternative RTN burn (Cyan), Conflict-triggering burn (Red), and Budget-exceeding burn (Red) against fuel caps, mission constraints, minimum separation, $2.5\sigma$ Mahalanobis clearance, and secondary conjunction checks across the entire active scenario catalog.

---

## 6. Atmospheric Re-Entry, Component Survival & Footprint Modeling
- **Re-entry Trajectory (`backend/app/reentry/atmosphere.py`)**: Separates orbital GP from **spherical rotating-atmosphere Runge-Kutta RK4** integration over the **U.S. Standard Atmosphere 1976** piecewise exponential density profile (stopped with explicit refusal outside valid entry domain — never extends SGP4 to street impact).
- **Lumped-Body Component Survival**: Tracks material ablation (Ti-6Al-4V, SS-316, Al-6061, CFRP) using Sutton–Graves convective heat-rate correlation $\dot{q} \propto \sqrt{\rho/R_n}\,v^3$, conservation checks ($\sum m_{\text{surviving}} + m_{\text{ablated}} = m_{\text{initial}}$ within numerical tolerance), and explicit `"Survival estimate unavailable"` refusal on missing properties.
- **Seeded Monte Carlo & Exact LAEA Geography (`footprint.py`, `geography.py`)**: Propagates seeded ensembles over initial state covariance + density/wind dispersion, constructs sample containment contours (`50%`, `90%`, `95%`) with **±180° antimeridian splitting**, projects onto **Lambert Azimuthal Equal-Area (`LAEA`)** coordinates, and applies Shapely unary polygon union so overlapping administrative/residential polygons are NEVER double-counted.

---

## 7. Explainable AI Telemetry Anomaly Detection (`backend/app/intelligence.py`)
- Pure-NumPy seeded **Isolation Forest** (`48` trees, standardized deviation + magnitude + temporal slope) combined with **EWMA** residual and `Z`-score metrics alongside operator physical min/max limits.
- Produces 5-tier color-independent classifications (`GREEN Normal`, `YELLOW Advisory`, `ORANGE Warning`, `RED Critical`, `PURPLE Insufficient Tracking / Disconnected Telemetry`) plus an 8-part natural-language XAI breakdown. Disconnected feeds ALWAYS map to `PURPLE`, never healthy `GREEN`.
