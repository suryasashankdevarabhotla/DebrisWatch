# Re-entry & Ground Exposure Model (`debriswatch-reentry-1.0.0`)

This document describes the physics scope, geometric area computations, observation update rules, coverage honesty rules, and limitations of DebrisWatch Re-entry & Ground Exposure (`••• → Flight & re-entry → Ground`).

## 1. Scientific Scope & Primary References

DebrisWatch models uncontrolled atmospheric entry as an **educational civilian orbital-safety screening prototype**. Physical assumptions and baseline limitations follow publicly documented frameworks:
- **NASA Orbital Debris Program Office — ORSAT**: [https://orbitaldebris.jsc.nasa.gov/reentry/orsat.html](https://orbitaldebris.jsc.nasa.gov/reentry/orsat.html)
- **ESA Re-entry Safety & Clean Space**: [https://technology.esa.int/page/re-entry-safety](https://technology.esa.int/page/reentry-safety)
- **ESA Re-entry Expertise**: [https://www.esa.int/et/articles/esa-reentry-expertise](https://www.esa.int/et/articles/esa-reentry-expertise)

**Important:** DebrisWatch is **not certified by, equivalent to, or validated against NASA ORSAT/DAS or ESA DRAMA/SCARAB**.

## 2. Physics Domain & Breakup Model (`backend/app/reentry/atmosphere.py`)

- **Model Domain Guard**: Requires an explicit UTC entry interface state within `70–200 km` geodetic altitude (`WGS84`), `2.0–12.5 km/s`, `-45° to +2.5°` flight-path angle, and symmetric positive-definite covariance when supplied. SGP4 two-line element sets alone (`>200 km`) are explicitly stopped (`UNSUPPORTED_DOMAIN`) and never extended straight to street impact.
- **3-DOF Atmospheric Dynamics**: Integrates gravity (`+J2` oblateness) + piecewise `USSA-1976` atmospheric density (`0–200 km`) + co-rotating atmosphere + wind perturbations (`w_e, w_n`) to breakup altitude (default `78.0 km` statistical mean per ORSAT/DRAMA literature, jittered across seeded Monte Carlo trials).
- **Lumped-Mass Aero-Heating & Demise**:
  - Uses Detra-Kemp-Riddell stagnation heating ($\dot{q}_s = 1.83\times 10^{-4}\sqrt{\rho/R_n}\,v^3$) scaled by primitive tumbling shape factors (`sphere`, `cylinder`, `box`, `flat_plate`), Stefan-Boltzmann radiation cooling ($\varepsilon \sigma T^4$), and material melt + enthalpy of ablation (`AL_6061`, `TI_6AL_4V`, `SS_316`, `CFRP`, `SIC`, `CU`).
  - Enforces strict mass conservation (`surviving + demised + unresolved == total_manifest_mass_kg`).
  - Refuses missing manifests (`"Survival estimate unavailable"`), tracks `unresolved` and `failed` trials separately, and explicitly states that one surviving parent component does not establish secondary fragment piece count.

## 3. Monte Carlo Envelopes & Antimeridian Splitting (`backend/app/reentry/footprint.py`)

- Separates `Supplied footprint` (manual ellipse — never treated as a physics calculation) from seeded Monte Carlo `Simulation` (`seed`, `n_trials`) and imported external ensembles.
- Classifies outcomes into `surviving_impact`, `burnup`, `failed`, and `unmodelled`.
- Gates `50%`, `90%`, `95%` sample containment contours at `effective_sample_size >= 24`; smaller counts degrade cleanly to `"Illustrative envelope"`. Reports exact measured in-sample fractions (conditional on survival, NOT calibrated casualty probabilities).
- Automatically splits multi-modal spatial corridors (`MultiPolygon`) and clips any ring spanning `±180°` along the antimeridian so longitudes stay strictly inside `[-180, 180]`.

## 4. Exact Equal-Area Intersection & Honest Coverage (`backend/app/reentry/geography.py`)

- Projects polygons (with exterior rings, interior holes, islands, and antimeridian splits) into tangent Spherical Lambert Azimuthal Equal-Area (`LAEA`) coordinates (`km`).
- Computes exact boolean union intersection (`UNION(footprint) ∩ UNION(layer_polygons)`) using an exact horizontal trapezoid sweep across all vertices and edge intersections — **eliminating double-counting on overlapping polygons**.
- Keeps bundled GeoNames point centers strictly separated under **`Nearby places`** (*point gazetteer only — not polygon boundary overlap*).
- Explicitly reports **`COVERAGE_UNAVAILABLE`** when closed administrative, residential, or offshore polygon layers are absent (`COVERAGE_UNAVAILABLE` is distinct from `NO_MAPPED_OVERLAP_FOUND` and never implies safety).
- Flags mobile offshore rigs older than `30 days` as **`STALE`**, separates `2023 Archive` markers, and places **Point Nemo** (`48°52.6'S, 123°23.6'W`) solely as a geographic ocean reference.

## 5. Observation Updates & Conflict Handling (`backend/app/reentry/observations.py`)

- Validates local JSON and GeoJSON `FeatureCollection` observation uploads for matching `event_id`, finite WGS84 coordinates, explicit UTC timestamps within window, valid units (`km`/`m`/`deg`), and duplicate detection (`obs_id` or same source/time/position), recording every rejection in an audit trail.
- Distinguishes `measured_position` from directional `bearing_sighting` and distinguishes `reported` (amber) vs `independently_confirmed` (emerald).
- When pairwise separations exceed `3.5σ`, flags **`conflict_detected`** and splits/expands the review polygon instead of averaging into a false tiny zone. Refuses updates (`"Additional observations required"`) when zero valid measurements are available.
