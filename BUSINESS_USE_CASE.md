# DebrisWatch — Business Use Cases & Impact

## 1. The Opportunity

Low Earth Orbit (LEO) hosts thousands of active satellites powering communications, Earth observation, agriculture, navigation, weather forecasting, and scientific research alongside legacy rocket bodies and debris fragments. Small satellite operators, universities, space-tech startups, and civic emergency planners often lack accessible, transparent visual tools to interpret conjunction warnings, tracking uncertainty, and re-entry exposure without expensive commercial SSA suites.

---

## 2. Target Stakeholders

| Stakeholder | Problem Today | How DebrisWatch Helps |
| :--- | :--- | :--- |
| **University & CubeSat Teams** | Limited budget for commercial conjunction tools; steep learning curve for CCSDS/SGP4/covariance math | Free, offline-capable 3D visualizer with strict TLE validation, global screening, `6×6` covariance demos, and honest `Pc unavailable` labeling |
| **Civilian Space Safety Educators & Students** | Textbook diagrams hide 3D geometry, timing vs. orbit crossing, and degraded-tracking risks | Interactive Replay 1–3, historical Iridium/ERS-2 replays, BRUNO natural-language & hand-gesture globe exploration, and EN/HI/TE voice |
| **Small Satellite Fleet Analysts (Simulation & Training)** | Training analysts to distinguish high-confidence risk from stale/incomplete tracking | Degraded-tracking variants (Nominal / Stale / Incomplete / Noisy), secondary conjunction re-screening, and 5-tier telemetry XAI drills |
| **Coastal & Civic Preparedness Teams (Educational)** | Difficulty understanding why TLEs alone cannot pinpoint exact street-level re-entry impacts | Educational re-entry corridor visualization showing survival mass bounds, `COVERAGE_UNAVAILABLE` honesty, and observation conflict audits |
| **Public Outreach & Planetariums** | Raw orbital catalogs are inaccessible to non-specialists | Clean dark-glass 3D Earth, 16 color-coded mission categories, natural hand gestures, and plain-English explanations |

---

## 3. Differentiators & Value Proposition

1. **Zero-Cost, Zero-Lock-In Deployment**: Runs locally on commodity Windows laptops or as an installable Android PWA without paid APIs, map tokens, Cesium Ion keys, or databases.
2. **Epistemic Honesty by Design**: Unlike black-box dashboards that show alarming fake probabilities or treat stale orbits as live telemetry, DebrisWatch separates **live, refreshed, cached, predicted, and simulated** data everywhere.
3. **Offline Resilience for Field & Classroom Demos**: Precomputed versioned bundles (`436` precached Service Worker entries) keep the entire core demonstration operational with zero internet connectivity.
4. **Accessible Multimodal Interaction**: Mouse, touch, keyboard shortcuts, voice (English / Hindi / Telugu), and optional local webcam hand gestures let diverse audiences explore orbital safety intuitively.
5. **Reversible Modular Architecture**: Environment flags allow institutions to enable or disable AI, Master screening, or Re-entry modules cleanly to match governance and privacy policies.

---

## 4. Non-Goals & Responsibility Boundary

DebrisWatch is intentionally **not** a certified flight-dynamics operations tool, spacecraft commanding interface, launch-clearance authority, or real-time collision warranty service. Any future operational adoption would require accredited operator ephemerides, certified covariance pipelines, formal regulatory validation, and independent safety reviews.
