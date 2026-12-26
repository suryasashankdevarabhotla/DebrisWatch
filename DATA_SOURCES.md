# DebrisWatch — Data Sources, Timestamps & Attribution

DebrisWatch uses **free, publicly documented datasets**, locally bundled open-source assets, and explicitly labeled **fictional simulation exercises**. No restricted, proprietary, or secret credentials are included.

For complete license texts, see `docs/Apache-2.0.txt`, `docs/THREE-LICENSE.txt`, `docs/ULTRON-LICENSE.txt`, and `docs/ATTRIBUTION.md`.

---

## 1. Orbital Catalogs & Encounter Feeds

| Dataset / File | Source | Snapshot Timestamp | Records | Tier / Caveat |
| :--- | :--- | :--- | ---: | :--- |
| `frontend/public/data/world-catalog.json` | [CelesTrak Active GP](https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=tle) | `2026-12-11T05:01:48Z` | `15,774` | Cached snapshot (refreshed online when backend reaches CelesTrak); SGP4 predictions only |
| `frontend/public/data/world-events.json` | [CelesTrak SOCRATES](https://celestrak.org/SOCRATES/sort-minRange.csv) | `2026-12-11T05:02:31Z` | `8,983` | Cached published screening feed; **`Pc unavailable`** without covariance |
| `backend/data/public_tle_snapshot.tle` | [CelesTrak GP Public Catalog](https://celestrak.org) (`stations`, `weather`, `resource`, debris & R/B reference groups) | `2026-12-06T06:07:30Z` | `32` | Curated reference TLE snapshot; validated Modulo-10 checksums |
| `frontend/src/engine/categoryData.json` | [Jonathan McDowell GCAT `psatcat.tsv`](https://planet4589.org/space/gcat/tsv/cat/psatcat.tsv) + [CelesTrak SATCAT](https://celestrak.org/pub/satcat.csv) | `2026-12-11` / `2026-12-12` | `16` groups (`38` inactive payloads) | CC BY (GCAT); category assignments are DebrisWatch interpretations |
| `frontend/public/data/mission-types.json` | Jonathan McDowell GCAT `psatcat.tsv` | `2026-12-11` | Role metadata | CC BY; omitted fields stay `Unknown` / `Unavailable` |

---

## 2. Simulated & Practice Bundles (Not Real Telemetry)

| Bundle | Purpose |
| :--- | :--- |
| `frontend/public/data/offline-bundle.v1.json` (`12.55 MB`) | Precomputed fictional Replay 1–3 conjunction scenarios and Nominal / Stale / Incomplete / Noisy variants |
| `frontend/public/data/master-bundle.v1.json` (`31.5 KB`) | Precomputed Demos 1–8, CDM exercise, ocean landmarks, and historical visual replay curves |
| `frontend/public/data/reentry-practice.v1.json` (`130 KB`) | Fictional Kakinada, antimeridian, no-survivors, and refusal re-entry practice exercises |
| `docs/examples/*` | Fictional residential overlay and observation GeoJSON/JSON fixtures |

---

## 3. Base Imagery, Geography & Place Indexes

| Asset | Source & License | Usage |
| :--- | :--- | :--- |
| `/cesium/Assets/Textures/NaturalEarthII` | Natural Earth II (Tom Patterson, Public Domain), bundled via CesiumJS | Offline 3D Earth shaded relief & bathymetry |
| `frontend/public/earth.jpg` (`1.39 MB`) | NASA Earth Observatory Blue Marble (Public Domain, via `three-globe`) | Local Earth texture asset |
| `frontend/public/atlas/` (`line*.json`, `index-*.bin`, `near-*.bin`, `places.json`) | [Natural Earth](https://www.naturalearthdata.com/) (Public Domain), [GeoNames](https://www.geonames.org/) (CC BY 4.0, `779,456` populated places), [LGD / DataMeet / ramSeraph India Districts](https://github.com/ramSeraph/indian_admin_boundaries/releases/tag/districts) (11 Dec 2023, CC0 1.0) | Offline borders, Indian districts, and local place search |
| Online Street Tiles *(not bundled)* | [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL) | Requested on demand in `Streets` / `Auto` mode below ~610 km; follows [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/) |
| Earth Observation STAC *(not bundled)* | [Element84 Earth Search STAC](https://earth-search.aws.element84.com/v1/search) (Sentinel-2 L2A / Sentinel-1 / Landsat adapters) | On-demand metadata/preview search; degrades cleanly offline |

---

## 4. Machine Vision & Open-Source Libraries

| Component | Version / License | Attribution |
| :--- | :--- | :--- |
| `frontend/public/bruno/hand_landmarker.task` (`7.46 MB`) | Apache-2.0 (`@mediapipe/tasks-vision` `0.10.35`) | Google MediaPipe Hand Landmarker (`float16/1`), SHA-256 `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |
| `handTracker.ts` adaptation | MIT (`docs/ULTRON-LICENSE.txt`) | Adapted from [Sagar Tamang's ULTRON Orb UI](https://github.com/SAGAR-TAMANG/ultron-by-sagar-builds) (blob `73e44063c54b35a75a82a29c218429e65e73bed5`) |
| `Three.js` | `0.188.0` / MIT (`docs/THREE-LICENSE.txt`) | BRUNO wireframe orb visualization |
| `CesiumJS` | `1.148.1` / Apache-2.0 | 3D Earth-scale WebGL globe |
| `React` / `React DOM` | `19.3.1` / MIT | UI framework |
| `satellite.js` | `^7.2.0` / MIT | Browser Web Worker SGP4 propagation |
| `Vite` / `Vitest` / `TypeScript` | `6.4.1` / `3.2.7` / `5.9.3` (MIT / Apache-2.0) | Build, unit testing & typing |
| `FastAPI` / `Uvicorn` / `Pydantic` | `0.141.1` / `0.53.0` / `2.13.5` (MIT / BSD-3) | Backend `/api/v1` API |
| `sgp4` / `NumPy` / `SciPy` | `2.27` / `2.5.3` / `1.18.1` (MIT / BSD-3) | Orbital mechanics & numerical solvers |
| `pytest` / `httpx` | `9.1.1` / `0.28.1` (MIT / BSD-3) | Automated backend testing |

---

## 5. Re-entry Literature References

Atmospheric re-entry scope and limitation framing reference publicly documented methodologies from **NASA ORSAT** ([orbitaldebris.jsc.nasa.gov](https://orbitaldebris.jsc.nasa.gov/reentry/orsat.html)), **ESA Re-entry Safety** ([technology.esa.int](https://technology.esa.int/page/re-entry-safety)), and **U.S. Standard Atmosphere, 1976** (public domain). DebrisWatch is an independent educational prototype and is neither certified by nor equivalent to NASA ORSAT/DAS or ESA DRAMA/SCARAB.
