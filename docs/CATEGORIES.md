# Satellite categories

Open **••• → Satellite categories**. Choose a name to view only that group. Reopen the menu and check other groups to compare their satellites. Choose **Done** to close the menu. **Show all** clears the filter. The globe starts with all groups enabled each time you open it.

The count covers plotted objects on all sides of Earth. Rotate the globe to see the opposite side. Satellite search respects the filter and offers **Search all**. Hover or tap a point for its category and mission. The yellow ring marks the current selection and the yellow line represents the predicted path. Neither changes the mission colour. Filtering never silences emergency alerts.

## Reading the colours

Each satellite gets one display group. The bundled data has 15,774 records from the active catalogue and 38 additional non-operational payloads. The live active catalogue can change. Display counts are computed from available positions. This guide lists the included snapshot counts.

| Group | Colour | Records |
|---|---|---:|
| Defence | Coral red #FF5369 | 789 |
| Agriculture | Leaf green #6EF456 | 7 |
| Mapping & geodesy | Orange #FF9C37 | 14 |
| Non-operational | Silver grey #A6ADBD | 38 |
| Communications | Cyan #58D4FA | 13,070 |
| Navigation | Gold #FFDC59 | 152 |
| Weather | Indigo #9388FF | 134 |
| Optical imaging | Turquoise #14DCAC | 634 |
| Radar imaging | Pink #FC72CE | 153 |
| Earth science | Blue #288DFF | 70 |
| Space & life science | Violet #CE8CFF | 85 |
| Astronomy | Peach #FFB9A5 | 57 |
| Human spaceflight | White #FFFFFF | 12 |
| Technology & calibration | Lime #B9DF69 | 448 |
| Signal observation | Copper #D28757 | 98 |
| Other / unknown | Slate #8299BD | 51 |

## Method and coverage

- **Non-operational** uses selected payloads with a minus sign in the [CelesTrak SATCAT operational status field](https://celestrak.org/satcat/status.php), no recorded decay date, and matching international and NORAD identifiers in [public GP elements](https://celestrak.org/NORAD/documentation/gp-data-formats.php). The 12 December 2026 sample covers 38 Landsat, NOAA, SPOT, Meteosat and Envisat records with orbital epochs on 11 December 2026. This is a fixed sample with increasing position uncertainty over time. Active entries take precedence on a duplicate ID. Missing telemetry, low battery, stale orbits, rocket bodies and fragments do not qualify.
- **Agriculture** highlights selected [Sentinel-2](https://www.esa.int/articles/about-us/directorates/earth-observation-programmes/copernicus/sentinel-2/plant-health), [Landsat](https://www.usgs.gov/landsat-missions) and [Resourcesat](https://www.isro.gov.in/media_isro/pdf/Publications/Diverse_Space_Applications.pdf) satellites used for crop and land monitoring. Mapping includes selected [Cartosat](https://www.isro.gov.in/ISRO_EN/CARTOSAT_2_PSLVC37.html) satellites and geodesy missions. A group indicates one use of the satellite. Other applications are possible.
- **Defence** uses the single operator class D in Jonathan McDowell’s [GCAT payload catalogue](https://planet4589.org/space/gcat/tsv/cat/psatcat.tsv), version dated 11 December 2026, joined by object number and international designator. This is a public operator classification. No private activities or current tasks are inferred. Mixed operator classes are grouped by their application or primary mission. Named agriculture and mapping applications take precedence.
- Remaining groups use the first [GCAT mission code](https://planet4589.org/space/gcat/web/cat/pcols.html). Uncertain or missing roles without a known category appear under Other / unknown. New active records can remain unclassified until metadata is updated.
- The matching logic and colour palette are in frontend/src/engine/categories.ts. The derived operator-class list, inactive sample and former mission codes are in categoryData.json. See ATTRIBUTION.md for credits.
