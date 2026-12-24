# Start Here — DebrisWatch

> **BRUNO edition · 24 December 2026**  
> Extract the full archive into a new folder. Open that folder in Antigravity. On Windows, run **Start_BRUNO.cmd** for first-time setup and launch. See [BRUNO_GUIDE.md](BRUNO_GUIDE.md) for prerequisites, gestures, microphone permissions, test results and limitations. The older performance reports describe earlier builds.


**DebrisWatch** is a civilian orbital safety, collision avoidance, and atmospheric re-entry intelligence platform (AICUXORA 2027 · Space Technology · Statement 1). It centers everything on a single full-screen interactive **3D CesiumJS Earth** showing **what is known, what is simulated, and how much uncertainty remains**, with all workflows organized neatly inside the upper-right **`•••`** menu.

> **Civilian Safety & Simulation Notice:** All avoidance burns, telemetry faults, launch corridors, and re-entry ground footprints are strictly educational simulations or dated public archives. DebrisWatch never commands spacecraft, never predicts exact unverified impact pins from TLEs alone, and is **not validated by or equivalent to NASA ORSAT/DAS or ESA DRAMA/SCARAB**.

---

## Quick Windows Launch

Open two PowerShell terminals in the repository root:

**1. Start FastAPI Simulation Backend (`http://127.0.0.1:8000`):**
```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

**2. Start Vite Production PWA Preview (`http://127.0.0.1:4173/`):**
```powershell
Set-Location frontend
node node_modules\vite\bin\vite.js preview --host 127.0.0.1 --port 4173 --strictPort
```

Open **http://127.0.0.1:4173/** in Microsoft Edge or Google Chrome (or `http://127.0.0.1:4173/?mode=2d` for the 2D Canvas fallback).

---

## Complete 24-Item Upper-Right `•••` Menu Map

| # | Menu Path | Capabilities |
| :--- | :--- | :--- |
| **01** | `••• → 1. Monitoring → 01. Satellite Search` | Search 15,774 objects by partial name or NORAD ID (`/`); fly & pin Mission Card |
| **02** | `••• → 1. Monitoring → 02. Satellite Categories` | Toggle 16 colour-coded categories & debris/rocket body types with counts |
| **03** | `••• → 1. Monitoring → 03. Map & Places` | Auto / Globe / Streets modes down to 150 m; Natural Earth + GeoNames + LGD 2023 borders |
| **04** | `••• → 1. Monitoring → 04. Ocean Markers` | Cyan **Point Nemo** reference landmark, Mumbai/Bay of Bengal/North Sea shortcuts & 2023 offshore archive |
| **05** | `••• → 2. Collision → 05. Alerts & Satellite Health` | SOCRATES encounters + operator health + INR loss calculator |
| **06** | `••• → 2. Collision → 06. Global Collision Screening` | Full-catalogue spatial-voxel screening (`15m..24h`), progress/cancel, coverage stats, `Pc unavailable` |
| **07** | `••• → 2. Collision → 07. Collision Analysis & Simulation` | Encounter Lab (`Replay 1–3`, public catalog, 2D Canvas fallback) |
| **08** | `••• → 2. Collision → 08. Position & Velocity Uncertainty` | 6×6 CW STM propagation, CCSDS CDM/OEM/OPM validation, 3D `1σ/2σ/3σ` RTN ellipsoids |
| **09** | `••• → 2. Collision → 09. Autonomous Avoidance Simulation` | Multi-color comparison (`Yellow` No Action, `Green` Rec, `Red` Rejected, `Cyan` Alt) + catalog re-screen |
| **10** | `••• → 3. Launches → 10. Rocket Launch Monitoring` | Manifest (`Tracking unavailable` when scheduled), CSV/JSON trajectory screen, `+0/+35/+90s` timing sim |
| **11** | `••• → 3. Launches → 11. Historical Space Events` | Independent **10 Feb 2009 Iridium 33 × Cosmos 2251** & **21 Feb 2024 ERS-2** replays |
| **12–16** | `••• → 3. Launches → 12. Atmospheric Re-entry → Ground` | RK4 survival (`Survival estimate unavailable` when missing), ±180° contours + heatmap, LAEA exposure, Observations |
| **17** | `••• → 3. Launches → 17. Emergency Recovery Simulation` | Triggers live **DEMO 8** battery thermal XAI IncidentPanel (`RED` 5-tier severity + Load-Shed comparison) |
| **18** | `••• → 4. Tools → 18. Custom TLE Upload` | Strict Mod-10 TLE validation & custom equal-UTC screening (`Pc unavailable`) |
| **19** | `••• → 4. Tools → 19. Display & Performance Settings` | Marker size, 30-min trajectory, **`Low / Balanced / High / Ultra`** presets, Re-entry heatmap toggle |
| **20** | `••• → 4. Tools → 20. Reports & Analytics` | Native **PDF 1.4**, **CSV**, **JSON**, and **GeoJSON** export with model assumptions & limits |
| **21–24** | `••• → 4. Tools → 21–24` | Data Sources & Limitations, Full Screen, Install & Offline PWA Status, Show Whole Earth |
| **Demo Hub** | `••• → Hackathon Demos (DEMO 1–8)` | One-click launcher for all 8 offline-capable judge demonstrations |

---

## Verification Tests & Bundle Generation

```powershell
# Backend test suite (60 tests)
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# Regenerate offline bundles
.\.venv\Scripts\python.exe scripts\generate_offline_bundle.py
.\.venv\Scripts\python.exe scripts\generate_master_bundle.py
.\.venv\Scripts\python.exe scripts\generate_reentry_practice.py

# Frontend tests (32 tests) & PWA build
Set-Location frontend
npm.cmd test
npm.cmd run build
```
