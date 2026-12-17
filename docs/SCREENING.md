# DebrisWatch Collision Screening & Uncertainty Guide

## 1. Equal-UTC Inertial Pairwise Screening (`backend/app/screening.py`)
- Evaluates trajectories at synchronized UTC timestamps in inertial ECI/TEME space (`||r_2(t) - r_1(t)||`).
- Employs coarse sweep steps, kinematic linear-chord / approaching-to-receding sign-flip guards (catching high-speed sub-km encounters strictly between coarse grid steps), and bounded 1D **Brent minimization** (`minimize_scalar`, tolerance `1e-3 s`) for exact TCA and miss distance.
- Earth-fixed (`ITRF/ECEF`) conversion is performed exclusively at rendering time so Earth rotation never distorts inertial relative motion or creates false separation errors.

## 2. Full-Catalogue Global Screening (`backend/app/global_screening.py`, `globalScreening.worker.ts`)
- Screens every valid unique object in the loaded catalogue (`15,774` CelesTrak GP objects or custom TLEs) independently of camera viewport or visible satellite category toggles.
- Combines **Orbital Shell Pruning** (apogee/perigee overlap with `±65 km` safety margin) + **Vectorized SGP4** + **3D Spatial Voxel Hashing** (grid width $\ge d_{\text{thresh}} + 16.5\,\text{km/s} \cdot \Delta t / 2 + 45\,\text{km}$) + local refinement.
- Public GP/TLE encounters strictly display **`Pc unavailable`** because public TLEs lack validated covariance and hard-body radius inputs.
- Configurable prediction windows: `15m`, `30m`, `1h`, `3h`, `6h`, `12h`, `24h` (with explicit drag-drift validity advisories for `12h–24h`).

## 3. Collision Probability & Adaptive Ranking (`probability.py`, `ranking.py`, `uncertainty.py`)
- Where valid 6×6 RTN/ECI covariance and hard-body radius inputs exist, `compute_b_plane_pc()` projects $C_1+C_2$ into the 2D encounter plane normal to relative velocity and integrates via exact 1D `erf` Gauss–Legendre quadrature, labeled **`Simulated Pc`**.
- `evaluate_uncertainty_6x6()` propagates full `6×6` covariance via linearized **Clohessy–Wiltshire (CW) STM** + continuous along-track/radial diffusion $Q(\Delta t)$, validates **CCSDS CDM / OEM / OPM** messages (`CR_R..CNDOT_NDOT`, `CX_X..CZDOT_ZDOT`), and renders `1σ / 2σ / 3σ` concentric RTN ellipsoids in `WorldGlobe`.
