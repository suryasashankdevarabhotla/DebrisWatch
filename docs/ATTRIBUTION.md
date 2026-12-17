# Data, Imagery, and Library Attribution

DebrisWatch is built exclusively for **civilian orbital safety education and collision-avoidance simulation**. All avoidance maneuvers are simulated; DebrisWatch never connects to or commands any real spacecraft.

## Public Data & Imagery

| Asset | Source & Attribution | License / Terms | Usage in DebrisWatch |
| :--- | :--- | :--- | :--- |
| **Public Orbital Catalog Snapshot** | CelesTrak GP Public Catalog (`https://celestrak.org`), snapshot fetched `2026-12-06T06:07:30Z` | Publicly distributed GP element sets with attribution | `backend/data/public_tle_snapshot.tle` (32 free-flying & reference LEO payloads, rocket bodies, and debris from stations, weather, resource, Cosmos 2251, Fengyun 1C, Iridium 33, Cosmos 1408, and SL-16 R/B groups) |
| **Earth Base Imagery (3D & 2D)** | Natural Earth II shaded relief & bathymetry (Tom Patterson, `naturalearthdata.com`), bundled via CesiumJS; Blue Marble (`/earth.jpg`), NASA Earth Observatory (via three-globe) | Public Domain | Locally bundled under `/cesium/Assets/Textures/NaturalEarthII` (`tilemapresource.xml` + levels 0–2) and `/earth.jpg`; zero live map servers or tokens required |
| **Full Active Catalog & SOCRATES Feed** | CelesTrak Active GP OMM JSON (`15,774` records) & SOCRATES screening CSV (`2026-12-11 UTC`) | Publicly distributed orbital screening feeds with attribution | `frontend/public/data/world-catalog.json` & `world-events.json`, dynamically refreshed when online with snapshot fallback |
| **Mission Role Classifications** | Jonathan McDowell's [General Catalog of Artificial Space Objects (GCAT)](https://planet4589.org/space/gcat/) (`psatcat.tsv`, snapshot `2026-12-11`) | CC BY | `frontend/public/data/mission-types.json` general role descriptions on world hover/pinned cards |

## Open-Source Libraries & Guidance

| Library / Tool | Version | License | Role |
| :--- | :--- | :--- | :--- |
| **React** & **React DOM** | `19.3.1` | MIT | Declarative UI shell, accessibility semantics, state orchestration |
| **TypeScript** | `5.9.3` | Apache-2.0 | End-to-end typed API and offline bundle contracts |
| **satellite.js** | `7.2.0` | MIT | Off-thread SGP4 orbital propagation in the browser Web Worker (`src/workers/orbitWorker.ts`) |
| **Vite** & **vite-plugin-static-copy** | `6.4.1` / `2.3.2` | MIT | Production build, code splitting, and local Cesium asset packaging |
| **CesiumJS** | `1.148.1` | Apache-2.0 | 3D Earth-scale globe, solar lighting, orbit trails, and Encounter close-up view |
| **Vitest** & **playwright-core** | `3.2.7` / `1.65.2` | MIT / Apache-2.0 | Unit tests and automated Chrome E2E / offline / FPS verification |
| **FastAPI** & **Uvicorn** | `0.141.1` / `0.53.0` | MIT / BSD-3-Clause | Typed, versioned `/api/v1` simulation API |
| **Pydantic** | `2.13.5` | MIT | Schema validation and offline snapshot bundle serialization |
| **python-sgp4** (`sgp4`) | `2.27` | MIT | Standard NORAD SGP4/SDP4 orbital propagation for public TLEs |
| **NumPy** & **SciPy** | `2.5.3` / `1.18.1` | BSD-3-Clause | `DOP853` numerical $J_2$+drag propagator, Brent TCA solver, 2D B-plane `erf` quadrature |
| **pytest** & **httpx** | `9.1.1` / `0.28.1` | MIT / BSD-3-Clause | Scientific verification and FastAPI integration test suite |
| **Modern Web Guidance** | Latest | Apache-2.0 | Informed native `<dialog>`, accessible tables, `:focus-visible`, dark `color-scheme`, reduced-motion, and Service Worker caching patterns |

## Category data

Defence operator flags and former mission roles adapted from Jonathan McDowell, [GCAT Payload Catalog](https://planet4589.org/space/gcat/tsv/cat/psatcat.tsv), CC BY, 11 December 2026. Category labels and application groupings are DebrisWatch interpretations. Inactive sample derived from [CelesTrak SATCAT](https://celestrak.org/pub/satcat.csv) and [CelesTrak GP](https://celestrak.org/NORAD/documentation/gp-data-formats.php), accessed 12 December 2026. See [Categories](CATEGORIES.md) for sources, scope and selection rules.

## Map and places

- [Natural Earth](https://www.naturalearthdata.com/), public domain. Country names and land boundaries at 1:50m, states and provinces, lines and populated places at 1:10m. Adapted from [Natural Earth vector](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson). Selected fields, simplified lines and rounded coordinates.
- LGD and Bharatmaps, Government of India, via DataMeet and [ramSeraph, Indian administrative boundaries](https://github.com/ramSeraph/indian_admin_boundaries/releases/tag/districts). LGD_Districts release of 11 December 2023, CC0 1.0 per distributor. District outlines were simplified and combined for state outlines. Names and label points were derived from that snapshot.
- [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), [cities500 and IN extracts](https://download.geonames.org/export/dump/) accessed 12 December 2026. Filtered populated places, removed duplicates by ID, selected transliterations, rounded coordinates, compressed for name and spatial lookup. Population is used for display priority. Sources do not endorse this application.
- Street imagery © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), database under the Open Database License. The interactive street layer loads on demand and remains outside the project archive. Follow the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

## Re-entry & Ground Exposure Modeling

- Re-entry aerothermal scope and physical limitation framing informed by public documentation from **NASA Orbital Debris Program Office (ORSAT)** ([https://orbitaldebris.jsc.nasa.gov/reentry/orsat.html](https://orbitaldebris.jsc.nasa.gov/reentry/orsat.html)) and **ESA Re-entry Safety / Clean Space** ([https://technology.esa.int/page/re-entry-safety](https://technology.esa.int/page/re-entry-safety), [https://www.esa.int/et/articles/esa-reentry-expertise](https://www.esa.int/et/articles/esa-reentry-expertise)). DebrisWatch is an independent educational prototype and is neither certified by nor equivalent to ORSAT or ESA DRAMA/SCARAB.
- Standard atmosphere parameters adapted from **U.S. Standard Atmosphere, 1976** (public domain). Point gazetteer fallback references **GeoNames** (CC BY 4.0) / **Natural Earth** points bundled locally in `frontend/public/atlas/places.json`. Synthetic coastal exercise polygons, offshore rig test fixtures, and observation packs are clearly marked as **Fictional Simulation Exercises**.
