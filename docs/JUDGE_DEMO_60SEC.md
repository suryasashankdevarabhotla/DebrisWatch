# DebrisWatch · 60-Second Judge Demonstration Script

**Theme:** AICUXORA 2027 · Space Technology · Statement 1 (Civilian Orbital Safety)  
**Opening Screen:** Whole 3D Earth (`http://127.0.0.1:4173/`)

---

### 0:00 – 0:15 · Whole Earth to One Satellite (Search & Hover/Tap Cards)
- **On screen:** DebrisWatch opens on the sunlit+night whole Earth with all **32/32 public CelesTrak GP objects** plotted via an off-thread Web Worker (`satellite.js`), showing source (`CelesTrak GP Public Catalog Snapshot`), snapshot timestamp (`2026-12-06 06:07Z`), and honest snapshot age (even when connected to FastAPI).
- **Action:** Point to the dismissible tip (*"Drag to rotate Earth. Hover or tap a satellite to inspect it."*) and the upper-left glass search dock. Type **`25544`**, press `Enter` or select **`ISS (ZARYA)`**.
- **Narration:** *"First, what's orbiting Earth right now? Typing NORAD 25544 flies smoothly to the ISS, highlights its orbital track computed off-thread, and pins its smoked-glass card with altitude, ECI inertial orbital speed, and alert status—expand Orbit details to inspect International Designator 1998-067A and Keplerian parameters, then hit Previous view or Show whole Earth."*

### 0:15 – 0:35 · Close Approach Investigation & Evidence (Published + Multi-Pass)
- **Action:** Hover another satellite briefly to show the non-flickering hovercard, then expand the left **Alerts & Telemetry** drawer (`24h · ≤1 km · ≥1 km/s` display filter vs `Catalog ≤150 km`), select two separate close approaches by the **`FENGYUN 1C DEB` / `IRIDIUM 33 DEB`** pair (`12:33:44Z` vs `01:52:38Z` — distinct event IDs, distinct TCAs in UTC + local timezone, and distinct charts), and briefly expand **Test Telemetry Simulator** to inject an out-of-range reading (auto-labeled *Cause under investigation*).
- **Narration:** *"Second, which objects pass close, and why were they flagged? Every alert carries a unique pair-plus-time event ID, one-sentence filter rationale, UTC and local time with live countdown, and strict 'Pc unavailable' for TLE-only predictions. Operator health alerts automatically flag limit violations, deduplicate repeats, and expire cleanly."*

### 0:35 – 0:60 · Critical Fictional Conjunction & Simulated Avoidance
- **Action:** Click **`Try a simulated encounter`** (loads **Replay 2 · Critical Conjunction**), select **`DEBRIS-ALPHA`** (`0.096 km`, `Simulated Pc: 1.35e-03`), switch to **`Encounter`** close-up, click **`Jump to closest approach`** (countdown hits `00:00:00`, scrub forward to see **`Time since closest approach`**), compare **`No Action`** vs **`Option A (+0.36 m/s T prograde phasing)`** vs **`Option C` (rejected on secondary catalog re-screening)**, and select **`DEBRIS-BETA`** briefly to verify per-encounter maneuver binding (never showing Alpha's burn), finishing on **`Estimate a hypothetical loss`** (`₹10,000 × 20% + 3h × ₹100/h = ₹2,300`).
- **Narration:** *"Finally, in our fictional Replay 2 scenario, jumping to TCA zeros the countdown and shows the 3σ uncertainty ellipsoid. Simulated burns re-screen every catalog object: Option A clears the conjunction at 7.17 km (+7.07 km over 0.096 km No Action) for 0.36 m/s delta-v while Option C is rejected due to a secondary pass. Under Stale or Incomplete tracking, DebrisWatch updates priority and switches or holds maneuvers honestly—and everything keeps running completely offline once 'Offline demo ready' lights up."*
