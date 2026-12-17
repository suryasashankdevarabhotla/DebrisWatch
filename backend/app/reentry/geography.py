"""Exact geodesic/LAEA polygon boolean intersection, coverage status, and gazetteer matching."""

from __future__ import annotations

from datetime import datetime, timezone
from functools import lru_cache
import json
import math
from pathlib import Path
from typing import Any, Optional

import numpy as np

from .footprint import R_AUTHALIC_KM, circular_mean_lon_deg, laea_forward, unwrap_lon_deg
from .models import (
    CoverageStatusItem,
    FootprintSummary,
    GeographyExposureReport,
    LayerOverlapRecord,
    NearbyPlaceItem,
    parse_utc_iso,
)

# Official oceanic pole of inaccessibility (geographic reference landmark only)
POINT_NEMO_LAT_DEG = -48.876667
POINT_NEMO_LON_DEG = -123.393333

# Mobile rig staleness cutoff when observation_utc is older than 30 days
MOBILE_RIG_STALE_DAYS = 30.0

_ATLAS_PLACES_PATH = (
    Path(__file__).resolve().parents[3] / "frontend" / "public" / "atlas" / "places.json"
)
_ATLAS_LEVEL_NAMES = [
    "Country",
    "State / region",
    "District",
    "City / town",
    "Locality",
    "Coordinates",
]


def haversine_km(lat1_deg: float, lon1_deg: float, lat2_deg: float, lon2_deg: float) -> float:
    p1, l1 = math.radians(lat1_deg), math.radians(lon1_deg)
    p2, l2 = math.radians(lat2_deg), math.radians(lon2_deg)
    dp = p2 - p1
    dl = l2 - l1
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * R_AUTHALIC_KM * math.asin(min(1.0, math.sqrt(max(0.0, a))))


# ---------------------------------------------------------------------------
# Exact Y-sweep trapezoidation boolean union & intersection on 2D polygons with holes
# ---------------------------------------------------------------------------

Segment2D = tuple[float, float, float, float]


def _ring_segments_xy(rings_xy: list[list[tuple[float, float]]]) -> list[Segment2D]:
    segs: list[Segment2D] = []
    for ring in rings_xy:
        if len(ring) < 3:
            continue
        pts = ring if ring[0] == ring[-1] else ring + [ring[0]]
        for i in range(len(pts) - 1):
            x1, y1 = pts[i]
            x2, y2 = pts[i + 1]
            if abs(y2 - y1) > 1e-11:
                segs.append((x1, y1, x2, y2))
    return segs


def _geojson_to_shape_segments(
    geom: dict[str, Any],
    lat0_deg: float,
    lon0_deg: float,
) -> list[list[Segment2D]]:
    """Convert GeoJSON Polygon/MultiPolygon (with holes/islands) into per-polygon segment lists in LAEA km."""
    gtype = geom.get("type")
    coords = geom.get("coordinates") or []
    poly_rings_list: list[list[list[list[float]]]] = []
    if gtype == "Polygon":
        poly_rings_list = [coords]
    elif gtype == "MultiPolygon":
        poly_rings_list = coords
    else:
        return []

    shapes: list[list[Segment2D]] = []
    for rings in poly_rings_list:
        rings_xy: list[list[tuple[float, float]]] = []
        for ring in rings:
            if not ring or len(ring) < 3:
                continue
            pts_xy: list[tuple[float, float]] = []
            for pt in ring:
                lon_u = unwrap_lon_deg(float(pt[0]), lon0_deg)
                x, y = laea_forward(float(pt[1]), lon_u, lat0_deg, lon0_deg)
                pts_xy.append((float(x), float(y)))
            rings_xy.append(pts_xy)
        segs = _ring_segments_xy(rings_xy)
        if segs:
            shapes.append(segs)
    return shapes


def _intervals_at_y(segs: list[Segment2D], y: float) -> list[tuple[float, float]]:
    """Even-odd winding rule returning sorted disjoint x-intervals inside shape at scanline y."""
    xs: list[float] = []
    for x1, y1, x2, y2 in segs:
        if (y1 <= y < y2) or (y2 <= y < y1):
            t = (y - y1) / (y2 - y1)
            xs.append(x1 + t * (x2 - x1))
    xs.sort()
    intervals: list[tuple[float, float]] = []
    for i in range(0, len(xs) - 1, 2):
        if xs[i + 1] > xs[i] + 1e-12:
            intervals.append((xs[i], xs[i + 1]))
    return intervals


def _merge_intervals(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    if not intervals:
        return []
    ordered = sorted(intervals, key=lambda iv: (iv[0], iv[1]))
    merged: list[tuple[float, float]] = [ordered[0]]
    for a, b in ordered[1:]:
        la, lb = merged[-1]
        if a <= lb + 1e-12:
            merged[-1] = (la, max(lb, b))
        else:
            merged.append((a, b))
    return merged


def _intersect_intervals(a_list: list[tuple[float, float]], b_list: list[tuple[float, float]]) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    i = j = 0
    while i < len(a_list) and j < len(b_list):
        lo = max(a_list[i][0], b_list[j][0])
        hi = min(a_list[i][1], b_list[j][1])
        if hi > lo + 1e-12:
            out.append((lo, hi))
        if a_list[i][1] < b_list[j][1]:
            i += 1
        else:
            j += 1
    return out


def _seg_intersection_y(s1: Segment2D, s2: Segment2D) -> Optional[float]:
    x1, y1, x2, y2 = s1
    x3, y3, x4, y4 = s2
    if max(min(y1, y2), min(y3, y4)) > min(max(y1, y2), max(y3, y4)) + 1e-12:
        return None
    if max(min(x1, x2), min(x3, x4)) > min(max(x1, x2), max(x3, x4)) + 1e-12:
        return None
    denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(denom) < 1e-12:
        return None
    t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom
    u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom
    if 0.0 <= t <= 1.0 and 0.0 <= u <= 1.0:
        return y1 + t * (y2 - y1)
    return None


def exact_intersection_area_km2(
    footprint_shapes: list[list[Segment2D]],
    target_shapes: list[list[Segment2D]],
) -> float:
    """Compute exact boolean area of UNION(footprint_shapes) INTERSECT UNION(target_shapes) in km2.

    Uses exact horizontal trapezoid sweep across vertices and pairwise edge intersections:
    zero grid discretization, zero double-counting of overlapping polygons, exact holes & islands.
    """
    if not footprint_shapes or not target_shapes:
        return 0.0

    # Quick bbox reject
    def bbox(shapes: list[list[Segment2D]]):
        xs = [x for segs in shapes for s in segs for x in (s[0], s[2])]
        ys = [y for segs in shapes for s in segs for y in (s[1], s[3])]
        return min(xs), min(ys), max(xs), max(ys)

    fb = bbox(footprint_shapes)
    tb = bbox(target_shapes)
    if fb[2] <= tb[0] or tb[2] <= fb[0] or fb[3] <= tb[1] or tb[3] <= fb[1]:
        return 0.0

    all_f_segs = [s for sh in footprint_shapes for s in sh]
    all_t_segs = [s for sh in target_shapes for s in sh]
    all_segs = all_f_segs + all_t_segs

    y_vals: list[float] = []
    for s in all_segs:
        y_vals.append(s[1])
        y_vals.append(s[3])

    # Segment-segment intersection y events ensure piecewise-linear exactness per slab
    n_segs = len(all_segs)
    for i in range(n_segs):
        si = all_segs[i]
        for j in range(i + 1, n_segs):
            iy = _seg_intersection_y(si, all_segs[j])
            if iy is not None:
                y_vals.append(iy)

    y_vals.sort()
    dedup_y: list[float] = []
    for y in y_vals:
        if not dedup_y or y - dedup_y[-1] > 1e-9:
            dedup_y.append(y)

    y_min = max(fb[1], tb[1])
    y_max = min(fb[3], tb[3])
    total_area = 0.0
    for k in range(len(dedup_y) - 1):
        y0, y1 = dedup_y[k], dedup_y[k + 1]
        if y1 <= y_min or y0 >= y_max:
            continue
        dy = y1 - y0
        if dy <= 1e-11:
            continue
        ymid = 0.5 * (y0 + y1)
        f_ints = _merge_intervals([iv for sh in footprint_shapes for iv in _intervals_at_y(sh, ymid)])
        if not f_ints:
            continue
        t_ints = _merge_intervals([iv for sh in target_shapes for iv in _intervals_at_y(sh, ymid)])
        if not t_ints:
            continue
        common = _intersect_intervals(f_ints, t_ints)
        width = sum(hi - lo for lo, hi in common)
        total_area += dy * width
    return total_area


def exact_union_area_km2(shapes: list[list[Segment2D]]) -> float:
    """Exact boolean union area of a set of polygons in LAEA km2."""
    return exact_intersection_area_km2(shapes, shapes)


def point_in_geojson(lat_deg: float, lon_deg: float, geom: dict[str, Any]) -> bool:
    """Ray-casting point-in-polygon supporting Polygon/MultiPolygon with holes and antimeridian splits."""
    gtype = geom.get("type")
    coords = geom.get("coordinates") or []
    polys = [coords] if gtype == "Polygon" else coords if gtype == "MultiPolygon" else []
    for poly in polys:
        inside_outer = _point_in_ring(lat_deg, lon_deg, poly[0]) if poly else False
        if not inside_outer:
            continue
        in_hole = any(_point_in_ring(lat_deg, lon_deg, hole) for hole in poly[1:])
        if not in_hole:
            return True
    return False


def _point_in_ring(lat_deg: float, lon_deg: float, ring: list[list[float]]) -> bool:
    if len(ring) < 3:
        return False
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat_deg) != (yj > lat_deg)) and (
            lon_deg < (xj - xi) * (lat_deg - yi) / (yj - yi + 1e-15) + xi
        ):
            inside = not inside
        j = i
    return inside


@lru_cache(maxsize=1)
def load_gazetteer_places() -> list[tuple[str, str, float, float, int]]:
    """Load real bundled GeoNames/Natural Earth populated points from frontend/public/atlas/places.json."""
    if not _ATLAS_PLACES_PATH.exists():
        return []
    raw = json.loads(_ATLAS_PLACES_PATH.read_text(encoding="utf-8"))
    out: list[tuple[str, str, float, float, int]] = []
    for row in raw:
        if isinstance(row, list) and len(row) >= 5:
            out.append((str(row[0]), str(row[1]), float(row[2]), float(row[3]), int(row[4])))
    return out


# ---------------------------------------------------------------------------
# Labeled Fictional Offline Coastal Practice Overlay (EXERCISE USE ONLY)
# ---------------------------------------------------------------------------

def build_fictional_coastal_exercise_geojson() -> dict[str, Any]:
    """Build explicitly labeled fictional polygon overlay near Kakinada (17.0N, 82.25E) for education.

    Includes: country/state/district/municipality boundary, two OVERLAPPING synthetic residential blocks
    (for verifying zero double-counting), an enclave lake hole + island, bay water, a dated 2026 synthetic
    offshore rig, a STALE 2025 mobile rig, and a separated 2023 historical archive asset marker.
    Never represented as real official census or rig telemetry.
    """
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-country-in",
                    "name": "India (Coastal Exercise Sector)",
                    "layer_kind": "country",
                    "dataset_source": "Fictional Exercise Polygon Fixture (derived around LGD reference corridor)",
                    "dataset_date_utc": "2026-12-01T00:00:00Z",
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[81.70, 16.55], [82.65, 16.55], [82.65, 17.55], [81.70, 17.55], [81.70, 16.55]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-dist-kak",
                    "name": "Kakinada Coastal Sector (Fictional Boundary)",
                    "layer_kind": "district",
                    "dataset_source": "Fictional Exercise Polygon Fixture",
                    "dataset_date_utc": "2026-12-01T00:00:00Z",
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        [[82.05, 16.82], [82.34, 16.82], [82.34, 17.16], [82.05, 17.16], [82.05, 16.82]],
                        # Interior coastal backwater hole
                        [[82.24, 16.92], [82.29, 16.92], [82.29, 16.96], [82.24, 16.96], [82.24, 16.92]],
                    ],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-muni-kak",
                    "name": "Kakinada Port Municipality (Fictional Boundary)",
                    "layer_kind": "municipality",
                    "dataset_source": "Fictional Exercise Polygon Fixture",
                    "dataset_date_utc": "2026-12-01T00:00:00Z",
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[82.16, 16.90], [82.27, 16.90], [82.27, 17.04], [82.16, 17.04], [82.16, 16.90]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-res-north",
                    "name": "Residential Parcel A (Fictional)",
                    "layer_kind": "residential",
                    "dataset_source": "Fictional Exercise Polygon Fixture",
                    "dataset_date_utc": "2026-12-01T00:00:00Z",
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[82.18, 16.94], [82.24, 16.94], [82.24, 17.00], [82.18, 17.00], [82.18, 16.94]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-res-overlap",
                    "name": "Residential Parcel B Overlapping A (Fictional)",
                    "layer_kind": "residential",
                    "dataset_source": "Fictional Exercise Polygon Fixture",
                    "dataset_date_utc": "2026-12-01T00:00:00Z",
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[82.21, 16.94], [82.27, 16.94], [82.27, 17.00], [82.21, 17.00], [82.21, 16.94]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-water-bay",
                    "name": "Kakinada Bay Offshore Sector (Water)",
                    "layer_kind": "water",
                    "dataset_source": "Fictional Exercise Polygon Fixture",
                    "dataset_date_utc": "2026-12-01T00:00:00Z",
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[82.28, 16.80], [82.65, 16.80], [82.65, 17.20], [82.28, 17.20], [82.28, 16.80]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-rig-fresh",
                    "name": "SIM-RIG-ALPHA (Dated Synthetic Asset)",
                    "layer_kind": "offshore_asset",
                    "dataset_source": "Fictional Exercise Maritime Fixture",
                    "dataset_date_utc": "2026-12-10T00:00:00Z",
                    "observation_utc": "2026-12-10T00:00:00Z",
                    "mobile": True,
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[82.42, 17.14], [82.48, 17.14], [82.48, 17.20], [82.42, 17.20], [82.42, 17.14]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-rig-stale",
                    "name": "SIM-MOBILE-RIG-STALE (2025 Unverified Position)",
                    "layer_kind": "offshore_asset",
                    "dataset_source": "Fictional Stale Rig Test Fixture",
                    "dataset_date_utc": "2025-02-01T00:00:00Z",
                    "observation_utc": "2025-02-01T00:00:00Z",
                    "mobile": True,
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[82.52, 17.22], [82.58, 17.22], [82.58, 17.28], [82.52, 17.28], [82.52, 17.22]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "feature_id": "fix-arch-2023",
                    "name": "Archived Bay Sector Marker (2023 Snapshot)",
                    "layer_kind": "archive_2023",
                    "dataset_source": "2023 Archive Reference Fixture",
                    "dataset_date_utc": "2023-12-11T00:00:00Z",
                    "observation_utc": "2023-12-11T00:00:00Z",
                    "is_fictional": True,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[82.38, 17.18], [82.44, 17.18], [82.44, 17.24], [82.38, 17.24], [82.38, 17.18]]],
                },
            },
        ],
    }


def evaluate_geography_exposure(
    footprint: FootprintSummary,
    custom_geojson: Optional[dict[str, Any]] = None,
    include_fictional_fixture: bool = False,
    eval_utc_str: Optional[str] = None,
) -> GeographyExposureReport:
    """Intersect active footprint with available polygons and separate point gazetteer matches."""
    eval_dt = parse_utc_iso(eval_utc_str) if eval_utc_str else datetime(2026, 12, 14, 0, 0, 0, tzinfo=timezone.utc)
    eval_iso = eval_dt.isoformat().replace("+00:00", "Z")

    if not footprint.contours:
        return GeographyExposureReport(
            eval_utc=eval_iso,
            projection="WGS84 / Local Tangent Lambert Azimuthal Equal-Area (LAEA)",
            overall_status="NOT_COMPUTED",
            status_explanation="No ground footprint contour is available to intersect (complete demise or insufficient data).",
            residential_status="COVERAGE_UNAVAILABLE",
            coverage_statuses=[
                CoverageStatusItem(
                    layer_kind="gazetteer_places",
                    status="AVAILABLE",
                    source="GeoNames / Natural Earth bundled gazetteer",
                    dataset_date_utc="2026-12-12T00:00:00Z",
                    note="Point centers available when a ground envelope is present.",
                ),
            ],
        )

    # Use outermost envelope for conservative ground exposure assessment
    outer_contour = footprint.contours[-1]
    foot_geom = outer_contour.geojson_geometry

    # Determine LAEA tangent origin around footprint center
    lat_rng = footprint.plausible_lat_range_deg or [0.0, 0.0]
    lon_rng = footprint.plausible_lon_range_deg or [0.0, 0.0]
    lat0 = 0.5 * (lat_rng[0] + lat_rng[1])
    lon0 = circular_mean_lon_deg(np.array([lon_rng[0], lon_rng[1]], dtype=np.float64))
    foot_shapes = _geojson_to_shape_segments(foot_geom, lat0, lon0)
    footprint_area_laea = exact_union_area_km2(foot_shapes)
    point_nemo_dist = round(haversine_km(lat0, lon0, POINT_NEMO_LAT_DEG, POINT_NEMO_LON_DEG), 2)

    # 1. Nearby places from bundled GeoNames / Natural Earth point gazetteer (NEVER claimed as polygon boundaries)
    nearby: list[NearbyPlaceItem] = []
    for pname, pctx, plon, plat, plevel in load_gazetteer_places():
        d_km = haversine_km(lat0, lon0, plat, plon)
        if point_in_geojson(plat, plon, foot_geom) or d_km <= 85.0:
            nearby.append(
                NearbyPlaceItem(
                    name=pname,
                    context=pctx,
                    level_label=_ATLAS_LEVEL_NAMES[plevel] if 0 <= plevel < len(_ATLAS_LEVEL_NAMES) else "Place",
                    lat_deg=round(plat, 5),
                    lon_deg=round(plon, 5),
                    distance_to_center_km=round(d_km, 2),
                )
            )
    nearby.sort(key=lambda item: item.distance_to_center_km)
    nearby = nearby[:20]

    # 2. Gather polygon layers if explicitly provided or fictional exercise fixture selected
    layer_collection: Optional[dict[str, Any]] = custom_geojson
    if layer_collection is None and include_fictional_fixture:
        layer_collection = build_fictional_coastal_exercise_geojson()

    layers_present: set[str] = set()
    by_kind_shapes: dict[str, list[list[Segment2D]]] = {}
    countries: list[LayerOverlapRecord] = []
    subdivisions: list[LayerOverlapRecord] = []
    offshore: list[LayerOverlapRecord] = []
    arch_2023: list[LayerOverlapRecord] = []
    double_count_sum_by_kind: dict[str, float] = {}

    if layer_collection and isinstance(layer_collection.get("features"), list):
        for idx, feat in enumerate(layer_collection["features"]):
            props = feat.get("properties") or {}
            geom = feat.get("geometry")
            if not isinstance(geom, dict):
                continue
            kind = str(props.get("layer_kind", "country"))
            layers_present.add(kind)
            shapes = _geojson_to_shape_segments(geom, lat0, lon0)
            if not shapes:
                continue
            by_kind_shapes.setdefault(kind, []).extend(shapes)
            area_i = exact_intersection_area_km2(foot_shapes, shapes)
            double_count_sum_by_kind[kind] = double_count_sum_by_kind.get(kind, 0.0) + area_i
            if area_i <= 1e-6:
                continue

            obs_utc_raw = props.get("observation_utc")
            is_stale = False
            staleness_note = None
            if obs_utc_raw and props.get("mobile", True):
                try:
                    obs_dt = parse_utc_iso(str(obs_utc_raw))
                    age_days = (eval_dt - obs_dt).total_seconds() / 86400.0
                    if age_days > MOBILE_RIG_STALE_DAYS:
                        is_stale = True
                        staleness_note = (
                            f"STALE mobile asset location ({age_days:.0f} days old vs {MOBILE_RIG_STALE_DAYS:.0f}-day limit); rig may have relocated."
                        )
                except ValueError:
                    is_stale = True
                    staleness_note = "Invalid observation timestamp; asset location reliability unknown."

            rec = LayerOverlapRecord(
                feature_id=str(props.get("feature_id", f"feat-{idx}")),
                name=str(props.get("name", f"Unnamed {kind}")),
                layer_kind=kind,  # type: ignore[arg-type]
                dataset_source=str(props.get("dataset_source", "Supplied GeoJSON Overlay")),
                dataset_date_utc=str(props.get("dataset_date_utc", eval_iso)),
                is_fictional_fixture=bool(props.get("is_fictional", False)),
                is_stale=is_stale,
                staleness_note=staleness_note,
                observation_utc=str(obs_utc_raw) if obs_utc_raw else None,
                geodesic_area_km2=round(area_i, 4),
            )
            if kind == "country":
                countries.append(rec)
            elif kind in ("state", "district", "municipality"):
                subdivisions.append(rec)
            elif kind == "offshore_asset":
                offshore.append(rec)
            elif kind == "archive_2023":
                arch_2023.append(rec)

    # Deduplicated boolean union areas per layer category (never double-counted!)
    res_union_km2: Optional[float] = None
    res_status: Any = "COVERAGE_UNAVAILABLE"
    if "residential" in layers_present:
        res_union_km2 = round(exact_intersection_area_km2(foot_shapes, by_kind_shapes.get("residential", [])), 4)
        res_status = "MAPPED_OVERLAP" if res_union_km2 > 0.0 else "NO_MAPPED_OVERLAP_FOUND"

    land_km2: Optional[float] = None
    if "land" in layers_present or "country" in layers_present:
        land_shapes = by_kind_shapes.get("land", []) or by_kind_shapes.get("country", [])
        land_km2 = round(exact_intersection_area_km2(foot_shapes, land_shapes), 4)

    water_km2: Optional[float] = None
    if "water" in layers_present:
        water_km2 = round(exact_intersection_area_km2(foot_shapes, by_kind_shapes.get("water", [])), 4)

    cov_items: list[CoverageStatusItem] = [
        CoverageStatusItem(
            layer_kind="gazetteer_places",
            status="AVAILABLE",
            source="GeoNames / Natural Earth bundled places.json (12,958 centers)",
            dataset_date_utc="2026-12-12T00:00:00Z",
            note="Point coordinates only — listed separately under Nearby places.",
        ),
        CoverageStatusItem(
            layer_kind="boundary_visual_strokes",
            status="AVAILABLE",
            source="Natural Earth & India LGD 2023 visual boundary lines (line0..2.json)",
            dataset_date_utc="2023-12-11T00:00:00Z",
            note="Visual border strokes without polygon attributes; insufficient alone for polygon area intersections.",
        ),
    ]
    for lk in ("country", "state", "district", "municipality", "residential", "land", "water", "offshore_asset", "archive_2023"):
        if lk in layers_present:
            is_fix = include_fictional_fixture and custom_geojson is None
            cov_items.append(
                CoverageStatusItem(
                    layer_kind=lk,
                    status="FIXTURE_SIMULATION" if is_fix else "AVAILABLE",
                    source="Fictional Exercise Polygon Fixture" if is_fix else "Imported GeoJSON Polygon Overlay",
                    dataset_date_utc="2023-12-11T00:00:00Z" if lk == "archive_2023" else "2026-12-01T00:00:00Z",
                    note="Polygon boolean union/intersection active (no double counting).",
                )
            )
        else:
            cov_items.append(
                CoverageStatusItem(
                    layer_kind=lk,
                    status="COVERAGE_UNAVAILABLE",
                    source="Not bundled",
                    note=f"No {lk} polygon layer loaded. Coverage unavailable does NOT prove absence of population or assets.",
                )
            )

    has_any_polygon_layer = len(layers_present) > 0
    total_hits = len(countries) + len(subdivisions) + len(offshore) + len(arch_2023) + (1 if (res_union_km2 or 0) > 0 else 0)
    if not has_any_polygon_layer:
        overall = "COVERAGE_UNAVAILABLE"
        expl = (
            "Closed administrative, residential, and offshore-asset polygons are not bundled for this region "
            "(Coverage unavailable). Point gazetteer matches are shown separately under Nearby places. "
            "Incomplete coverage must never be interpreted as proof of zero ground risk."
        )
    elif total_hits > 0 or (land_km2 or 0) > 0 or (water_km2 or 0) > 0:
        overall = "MAPPED_OVERLAP"
        expl = (
            "Intersected footprint in equal-area LAEA projection with boolean polygon union to prevent "
            "double-counting overlapping parcels."
        )
    else:
        overall = "NO_MAPPED_OVERLAP_FOUND"
        expl = (
            "No mapped overlap found within the loaded polygon coverage layers (coverage remains finite/incomplete outside loaded features)."
        )

    return GeographyExposureReport(
        eval_utc=eval_iso,
        projection=f"Spherical LAEA centered at ({lat0:.3f}°, {lon0:.3f}°) [R={R_AUTHALIC_KM:.2f} km]",
        overall_status=overall,
        status_explanation=expl,
        countries=countries,
        subdivisions_and_cities=subdivisions,
        residential_overlap_km2=res_union_km2,
        residential_status=res_status,
        land_overlap_km2=land_km2,
        water_overlap_km2=water_km2,
        offshore_assets=offshore,
        archive_2023_markers=arch_2023,
        point_nemo_reference_km=point_nemo_dist,
        nearby_places=nearby,
        coverage_statuses=cov_items,
        geometry_metrics={
            "outer_footprint_laea_km2": round(footprint_area_laea, 4),
            "residential_unioned_vs_raw_sum_km2": {
                "unioned_km2": res_union_km2,
                "raw_feature_sum_km2": round(double_count_sum_by_kind.get("residential", 0.0), 4)
                if "residential" in double_count_sum_by_kind
                else None,
            },
        },
    )
