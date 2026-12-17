# DebrisWatch — 3-Minute Unedited Demonstration Script

**[0:00 – 0:25 | Full Earth, Catalogue & Grouped `•••` Menu]**
"Low Earth orbit congestion demands tools that separate what we actually know from what is simulated. Open **DebrisWatch**: our default screen is a clean, high-performance 3D CesiumJS Earth plotting the active CelesTrak GP catalogue off the UI thread. Everything—from satellite search (`ISS 25544`) and 16 colour categories to Global Screening, Uncertainty, Re-entry, and Reports—lives cleanly inside the upper-right **`•••`** grouped menu, with zero permanent sidebars."

**[0:25 – 0:55 | DEMO 1 & Global Screening (`Pc unavailable`)]**
"Clicking **`Hackathon Demos → DEMO 1`** proves time-phased honesty: two crossing orbits miss by over 6,800 km in inertial space at equal UTC and raise zero false alert. Back on Earth, **`06. Global Collision Screening`** scans full-catalogue pairs with shell pruning plus a 3D spatial voxel hash and strictly labels public GP/TLE hits as **`Pc unavailable`**, never inventing probabilities without covariance."

**[0:55 – 1:40 | DEMO 2, 6×6 Uncertainty & DEMO 3 Robustness]**
"Launching **`DEMO 2`** brings us to a fictional critical conjunction (`CIVSAT-1` vs `DEBRIS-ALPHA`) inside the unified **Encounter View**. Notice all avoidance candidates appear together on the globe: **Yellow** baseline, **Green** recommended fuel-efficient burn (`Option A`), **Red** rejected secondary-conflict and budget-violating burns, and **Cyan** alternatives. Back on the main globe, **`08. Position & Velocity Uncertainty`** validates a CCSDS CDM 6×6 covariance matrix via the Clohessy–Wiltshire STM and draws concentric **`1σ / 2σ / 3σ`** RTN ellipsoids. Switching DEMO 2 to **`DEMO 3 (Stale Tracking)`** demonstrates authentic probability dilution—Option A loses 2.5σ clearance and DebrisWatch deterministically promotes **Option B**."

**[1:40 – 2:30 | DEMO 4–8: Launches, History, Re-entry Heatmap & Emergency XAI]**
"In **`DEMO 4`**, shifting a fictional rocket liftoff from `+0s` to `+90s` avoids an orbital shell intersection, while scheduled public launches honestly stay marked **`Tracking unavailable`**. **`DEMO 5` & `DEMO 6`** present independent historical illustrations of **Iridium 33 × Cosmos 2251** (2009, orbital only) and **ERS-2** (2024, North Pacific, zero fabricated recovery pins). **`DEMO 7`** runs the fictional Kakinada atmospheric re-entry: Sutton–Graves component survival conserved to the kilogram, a 3D transparent Monte Carlo debris exposure heatmap, deduplicated LAEA residential overlap, `STALE RIG` warnings, Cyan Point Nemo reference, and conflicting observation expansion. Finally, **`DEMO 8`** injects a fictional battery thermal fault, opens our **5-tier RED badge** Emergency XAI card comparing intervention options via seeded Isolation Forest, and exports a standalone **PDF 1.4 / CSV / GeoJSON** audit report—all working **100% offline** in our PWA."

**[2:30 – 3:00 | Wrap-up]**
"DebrisWatch: 60 scientific Python tests, 32 frontend tests, offline-certified Service Worker, civilian-only orbital safety and uncertainty transparency. Thank you."
