# Start Here — DebrisWatch

**DebrisWatch** is a civilian orbital safety simulator (AICUXORA Space Technology) focused on showing **what is known, what is simulated, and how much uncertainty remains** — across a full-screen 3D CesiumJS Earth without permanent sidebars.

> **Civilian Safety & Simulation Notice:** All avoidance maneuvers, health demos, and re-entry/ground-exposure exercises are strictly simulated or read-only reference snapshots. DebrisWatch never commands spacecraft, never issues public emergency warnings, and is **not validated by or equivalent to NASA ORSAT / DAS or ESA DRAMA / SCARAB**.

---

## Quick Windows Launch

Open two PowerShell terminals in the project root:

**1. Start FastAPI Simulation Backend (`http://127.0.0.1:8000`):**
```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

**2. Start Vite Production PWA Preview (`http://127.0.0.1:4173/`):**
```powershell
Set-Location frontend
node node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4173 --strictPort
```

Open **http://127.0.0.1:4173/** in Chrome or Edge.

---

## Main Features & Menu Paths (`•••` Upper-Right Menu)

| Feature | Exact Menu Path | Notes |
| :--- | :--- | :--- |
| **3D Satellite Catalogue (15,812 objects)** | Globe default + `••• → Satellite categories` / `Satellite search` (`/`) | 16 colour-coded categories, hover & tap-to-pin Mission Cards, yellow 30-min trajectory |
| **Interactive Earth Map & Streets** | `••• → Map & places` | Auto / Globe / Streets modes, zoom down to `150 m`, GeoNames + India LGD 2023 borders/names |
| **Alerts & Satellite Health** | `••• → Alerts & satellite health` | Auto IncidentPanel, `Test dashboard alert`, `Test early warning`, INR hypothetical calculator |
| **Encounter Lab & 2D Fallback** | `••• → Collision analysis & simulation` | Nominal/Stale/Incomplete/Noisy replays, Burn comparison, `2D Canvas fallback replay` (`/?mode=2d`) |
| **Re-entry & Ground Exposure** | **`••• → Flight & re-entry → Ground`** | `Supplied` · `Simulation` · `Observations` modes, survival ablation, `50/90/95%` contours, exposure & JSON/GeoJSON export |

---

## Judge Walkthrough: Re-entry & Ground Exposure

1. Click upper-right **`•••` → `Flight & re-entry` → `Ground`**.
2. **Case 1 (Full Workflow — Coastal Exercise)**:
   - Click **`Coastal exercise (SIM-SAT-4 · Kakinada)`**.
   - Inspect Component Survival (`Ti-6Al-4V` tank & `SS-316` wheel survive; `Al-6061` bus/solar panels demise cleanly with `Δm = 0 kg` mass conservation).
   - Toggle **`50%`**, **`90%`**, **`95%`** sample-containment contours, scrub the **Descent UTC** slider to view the 3D atmospheric path (`BREAKUP 78.0 km`) distinct from the WGS84 ellipsoid footprint, and inspect the **Exposure Sheet** (`Residential overlap km²` deduplicated union < raw feature sum, fresh vs `STALE RIG` warning, separated `2023 Archive`, and separate **`Nearby places`** GeoNames list).
3. **Case 2 (Refusal When Inputs Insufficient)**:
   - Click **`Insufficient data (Refusal case)`**: confirms **`Survival estimate unavailable`**, lists missing inputs explicitly, and refuses to guess survival fractions or impact footprints.
4. **Case 3 (Antimeridian ±180° & Ocean Reference)**:
   - Click **`Antimeridian Pacific (±180° · Ocean)`**: verifies clean `MultiPolygon` splitting across `±180°` without globe wraparound and **Point Nemo** marked solely as a geographic reference.
5. **Case 4 (Observations Import & Conflict Expansion)**:
   - Switch to **`Observations`** tab → click **`Practice: Compatible`** (shrinks area & records excluded duplicate/wrong-event entries in audit trail) → then **`Practice: Conflict`** (detects `>3.5σ` conflict and expands/splits rather than collapsing).
   - Export reproducible results via **`Export JSON`** or **`Export GeoJSON`**.
6. Click **`Clear & Return`** (or **`Show whole Earth`**) to verify all temporary polygons, descent paths, and markers tear down cleanly.

---

## Reversible Feature Switch

To disable all Re-entry & Ground Exposure routes and UI cleanly without affecting any other module:
- Backend: set `$env:DEBRISWATCH_ENABLE_REENTRY = "0"`
- Frontend build: set `$env:VITE_ENABLE_REENTRY = "false"` (or runtime `localStorage.setItem("debriswatch:disable_reentry", "1")`)

---

## Running Verification Tests

```powershell
# Backend scientific, geometry & API tests (52 tests)
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# Regenerate offline practice snapshot
.\.venv\Scripts\python.exe scripts\generate_reentry_practice.py

# Frontend tests & production PWA build (30 tests + dist/sw.js)
Set-Location frontend
npm.cmd test
npm.cmd run build
```
