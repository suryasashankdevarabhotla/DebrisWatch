# DebrisWatch FastAPI & Offline Data Contract (`schema_version = "1.1.0"`)

FastAPI base URL (local dev/preview): `http://127.0.0.1:8000` (proxied seamlessly at `/api/*` via Vite on `http://127.0.0.1:4173/`).

---

## Core Conjunction & Replay Endpoints (`backend/app/main.py`)
| Method & Path | Purpose | Offline Fallback |
| :--- | :--- | :--- |
| `GET /api/v1/health` | Service health + prewarmed scenario list | SW cached shell |
| `GET /api/v1/scenarios` | List all saved one-click replays | `offline-bundle.v1.json` |
| `GET /api/v1/scenarios/{scenario_id}?variant=nominal\|stale\|incomplete\|noisy` | Full `ScenarioSimulationResult` with alerts, `avoidance_by_alert`, trajectories & robustness comparison | `offline-bundle.v1.json` |
| `POST /api/v1/screen/custom` | Parse custom TLEs (Modulo-10 validated), return HTTP `422` on malformed input, screen equal-UTC SGP4 (`Pc unavailable`) | Online required for custom upload |
| `POST /api/v1/health-feed/evaluate` | Evaluate operator telemetry list with expiration & deduplication | Local TS mirror (`engine/health.ts`) |

---

## Public Globe & Live Catalog Endpoints (`backend/app/world.py`)
| Method & Path | Purpose | Offline Fallback |
| :--- | :--- | :--- |
| `GET /api/v1/world/catalog` | Full CelesTrak OMM GP JSON (`15,774` rows + dated `captured` timestamp) | `/data/world-catalog.json` |
| `GET /api/v1/world/events` | Published CelesTrak SOCRATES encounters (`<=1 km`, `>=1 km/s`) | `/data/world-events.json` |
| `GET /api/v1/world/health-reports` | Reads `DEBRISWATCH_HEALTH_FILE` JSON when configured; otherwise reports disconnected | Disconnected explicit status |

---

## Master Integration Endpoints (`backend/app/master_router.py`, Switch: `DEBRISWATCH_ENABLE_MASTER=1`)
| Method & Path | Request Model | Response Model |
| :--- | :--- | :--- |
| `POST /api/v1/uncertainty/propagate` | `UncertaintyPropagateRequest` (ECI state, 6×6 RTN/ECI cov, horizon, age, seed) | `UncertaintyStateSummary` (`1σ/2σ/3σ` m/km, vel m/s, `cross_corr_r_vt`, MC validation, growth curve) |
| `POST /api/v1/uncertainty/import-ccsds` | `{ "raw_text": "..." }` | `CCSDSParseResponse` (validates CDM/OEM/OPM KVN & operator JSON covariances) |
| `POST /api/v1/screening/global` | `GlobalScreeningRequest` (`window_minutes` 15..1440, `threshold_km`, `max_objects`) | `GlobalScreeningReport` (`valid_screened_objects`, `covered_pairs`, `processing_ms`, `Pc unavailable`) |
| `POST /api/v1/intelligence/telemetry-assess` | `TelemetryAnomalyRequest` (11 subsystems, value, bounds, history, `telemetry_connected`) | `TelemetryAnomalyResponse` (5-tier severity, IF score, recovery options, 8-field `XAIExplanation`) |
| `GET /api/v1/flight/presets` | — | Curated launch manifest (scheduled missions marked `Tracking unavailable`, no fake live telemetry) |
| `POST /api/v1/flight/screen-trajectory` | `AscentScreenRequest` (epoch, `timing_offset_s`, CSV/JSON `raw_text`, `threshold_km`) | `AscentScreenResponse` (min miss distance, closest NORAD object, educational clearance notice) |
| `GET /api/v1/history/iridium-cosmos` | — | 10 Feb 2009 historical orbital collision curves (~789 km Siberia, no fake ground impact) |
| `GET /api/v1/history/ers2` | — | 21 Feb 2024 historical North Pacific ERS-2 track (`recovery_coordinates_confirmed: false`) |
| `GET /api/v1/ocean-marks` | — | Cyan Point Nemo reference (`-48.8767, -123.3933`), Mumbai/Bay of Bengal/North Sea shortcuts, separated 2023 Archive |
| `GET /api/v1/demos/bundle` | — | Complete Demo 1–8 bundle mirrored offline in `/data/master-bundle.v1.json` |

---

## Re-entry & Ground Exposure Endpoints (`backend/app/reentry/router.py`, Switch: `DEBRISWATCH_ENABLE_REENTRY=1`)
| Method & Path | Purpose | Offline Fallback |
| :--- | :--- | :--- |
| `GET /api/v1/reentry/presets` | Coastal Kakinada, Antimeridian Ocean, No-Survivors & Refusal cases | `/data/reentry-practice.v1.json` |
| `POST /api/v1/reentry/analyze` | Survival ablation + seeded MC footprint + LAEA exposure union (`ReentrySimulationRequest`) | Online API or custom preset fallback |
| `POST /api/v1/reentry/observations/evaluate` | Validates local JSON/GeoJSON sightings, audits conflicts/exclusions & updates review area | Local precomputed practice updates |

---

## DebrisWatch AI Endpoints (`backend/app/ai/router.py`, Switch: `DEBRISWATCH_ENABLE_AI=1`)
| Method & Path | Purpose | Offline Fallback |
| :--- | :--- | :--- |
| `GET /api/v1/ai/status` | Safe non-secret provider connectivity status (`local_assistant` / `ai_connected`) | `Offline Mode · Local Rules` |
| `POST /api/v1/ai/chat` | Structured tool-calling chat with provenance tags, rich blocks & globe commands | Browser local rule engine |
| `POST /api/v1/ai/chat/stream` | Server-Sent Events streaming (`event: chunk`, `event: complete`) | Browser local rule engine |
| `POST /api/v1/ai/execute-tool` | Allowlisted backend tool invocation (rejects arbitrary commands) | — |
| `POST /api/v1/ai/imagery/search` | Public Element84 Earth Search STAC (Sentinel-2 L2A) metadata + local reference layers | Local Natural Earth II metadata |
| `POST /api/v1/ai/imagery/analyse` | Safe PNG/JPEG/WebP/GIF validation, pixel-ratio inspection & optional vision LLM | Local header validation |
| `POST /api/v1/ai/investigate-emergency` | Full 15-point emergency evidence & recovery comparison (`collision_critical` / `battery_thermal`) | Local offline fixture |
