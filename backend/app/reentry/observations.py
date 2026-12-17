"""Validated observation import, audit log, conflict detection, and recovery search area update."""

from __future__ import annotations

import math
from typing import Any, Optional

import numpy as np

from .footprint import (
    build_geojson_from_unwrapped_rings,
    circular_mean_lon_deg,
    laea_forward,
    laea_inverse,
    unwrap_lon_deg,
)
from .geography import _geojson_to_shape_segments, exact_union_area_km2
from .models import (
    ExcludedObservationAudit,
    ObservationDisplayMarker,
    ObservationUpdateReport,
    parse_utc_iso,
)


def _normalize_obs_items(raw_list: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Flatten GeoJSON Features or raw JSON observation dicts uniformly."""
    out: list[dict[str, Any]] = []
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        if item.get("type") == "Feature" and isinstance(item.get("geometry"), dict):
            geom = item["geometry"]
            props = dict(item.get("properties") or {})
            coords = geom.get("coordinates") if geom.get("type") == "Point" else None
            if isinstance(coords, list) and len(coords) >= 2:
                props.setdefault("lon_deg", coords[0])
                props.setdefault("lat_deg", coords[1])
            out.append(props)
        else:
            out.append(item)
    return out


def evaluate_observation_update(
    event_id: str,
    prior_footprint: Optional[dict[str, Any]],
    raw_observations: list[dict[str, Any]],
    observation_window_hours: float = 6.0,
) -> ObservationUpdateReport:
    """Validate imported JSON/GeoJSON observations and compute revised review search area."""
    method_desc = (
        "LAEA 2D Gaussian precision fusion over compatible measured positions & sighting corridors "
        "against prior model envelope; conflicting (>3-sigma) reports prevent collapsing and produce "
        "a split/expanded union corridor instead of an arbitrary fixed radius."
    )

    # Extract prior geometry & center if available
    prior_geom: Optional[dict[str, Any]] = None
    prior_area_km2 = 0.0
    prior_time_dt = None
    lat0, lon0 = 17.0, 82.25
    prior_sigma_km = 25.0

    if prior_footprint:
        contours = prior_footprint.get("contours") or []
        if contours:
            outer = contours[-1]
            prior_geom = outer.get("geojson_geometry")
            prior_area_km2 = float(outer.get("area_km2") or 0.0)
            a_km = float(outer.get("along_track_km") or 40.0) * 0.5
            b_km = float(outer.get("cross_track_km") or 20.0) * 0.5
            prior_sigma_km = max(3.0, math.sqrt(max(1.0, a_km * b_km)) / 2.448)
        lat_rng = prior_footprint.get("plausible_lat_range_deg")
        lon_rng = prior_footprint.get("plausible_lon_range_deg")
        if isinstance(lat_rng, list) and len(lat_rng) == 2 and isinstance(lon_rng, list) and len(lon_rng) == 2:
            lat0 = 0.5 * (float(lat_rng[0]) + float(lat_rng[1]))
            lon0 = circular_mean_lon_deg(np.array([float(lon_rng[0]), float(lon_rng[1])], dtype=np.float64))
        t_start = prior_footprint.get("time_window_start_utc")
        if t_start:
            try:
                prior_time_dt = parse_utc_iso(str(t_start))
            except ValueError:
                prior_time_dt = None

    items = _normalize_obs_items(raw_observations)
    excluded: list[ExcludedObservationAudit] = []
    accepted: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_fingerprints: set[tuple[str, str, float, float]] = set()

    for idx, rec in enumerate(items):
        oid = str(rec.get("obs_id") or f"obs-{idx + 1}")
        src = str(rec.get("source") or "").strip()
        ts_raw = rec.get("timestamp_utc")
        obs_event = str(rec.get("event_id") or "").strip()

        if obs_event != event_id:
            excluded.append(
                ExcludedObservationAudit(
                    obs_id=oid,
                    code="WRONG_EVENT_ID",
                    reason=f"Observation belongs to event '{obs_event or 'missing'}', expected '{event_id}'.",
                    source=src or None,
                    timestamp_utc=str(ts_raw) if ts_raw else None,
                )
            )
            continue

        if not src:
            excluded.append(
                ExcludedObservationAudit(
                    obs_id=oid,
                    code="MISSING_SOURCE",
                    reason="Observation lacks a reporting source.",
                    timestamp_utc=str(ts_raw) if ts_raw else None,
                )
            )
            continue

        try:
            obs_dt = parse_utc_iso(str(ts_raw))
        except Exception:
            excluded.append(
                ExcludedObservationAudit(
                    obs_id=oid,
                    code="INVALID_TIMESTAMP",
                    reason=f"Missing or non-UTC timestamp '{ts_raw}'.",
                    source=src,
                    timestamp_utc=str(ts_raw) if ts_raw else None,
                )
            )
            continue

        if prior_time_dt is not None:
            dt_hours = abs((obs_dt - prior_time_dt).total_seconds()) / 3600.0
            if dt_hours > observation_window_hours:
                excluded.append(
                    ExcludedObservationAudit(
                        obs_id=oid,
                        code="TIMESTAMP_OUT_OF_WINDOW",
                        reason=f"Timestamp {dt_hours:.1f}h from event exceeds {observation_window_hours:.1f}h tolerance window.",
                        source=src,
                        timestamp_utc=str(ts_raw),
                    )
                )
                continue

        # Coordinates validation
        try:
            lat = float(rec["lat_deg"])
            lon = float(rec["lon_deg"])
            if not (math.isfinite(lat) and math.isfinite(lon) and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
                raise ValueError("out of WGS84 bounds")
        except Exception:
            excluded.append(
                ExcludedObservationAudit(
                    obs_id=oid,
                    code="INVALID_COORDINATES",
                    reason="Impossible or non-finite WGS84 coordinates (must be finite lat [-90,90], lon [-180,180]).",
                    source=src,
                    timestamp_utc=obs_dt.isoformat().replace("+00:00", "Z"),
                )
            )
            continue

        obs_type = str(rec.get("obs_type") or "")
        if obs_type not in ("measured_position", "bearing_sighting"):
            excluded.append(
                ExcludedObservationAudit(
                    obs_id=oid,
                    code="INVALID_OBS_TYPE",
                    reason=f"Unsupported obs_type '{obs_type}'; must distinguish 'measured_position' or 'bearing_sighting'.",
                    source=src,
                    timestamp_utc=obs_dt.isoformat().replace("+00:00", "Z"),
                )
            )
            continue

        # Units & accuracy check
        acc_unit = str(rec.get("accuracy_unit") or "km").lower()
        if obs_type == "measured_position":
            raw_acc = rec.get("accuracy_km")
            if acc_unit not in ("km", "m") or raw_acc is None or not math.isfinite(float(raw_acc)) or float(raw_acc) <= 0.0:
                excluded.append(
                    ExcludedObservationAudit(
                        obs_id=oid,
                        code="INVALID_ACCURACY_OR_UNITS",
                        reason=f"Measured position requires positive accuracy in 'km' or 'm' (got {raw_acc} {acc_unit}).",
                        source=src,
                        timestamp_utc=obs_dt.isoformat().replace("+00:00", "Z"),
                    )
                )
                continue
            acc_km = float(raw_acc) / 1000.0 if acc_unit == "m" else float(raw_acc)
        else:
            b_deg = rec.get("bearing_deg")
            b_acc = rec.get("bearing_accuracy_deg")
            if (
                b_deg is None
                or not math.isfinite(float(b_deg))
                or not (0.0 <= float(b_deg) <= 360.0)
                or b_acc is None
                or float(b_acc) <= 0.0
                or float(b_acc) > 45.0
                or acc_unit not in ("deg", "km")
            ):
                excluded.append(
                    ExcludedObservationAudit(
                        obs_id=oid,
                        code="INVALID_BEARING_OR_UNITS",
                        reason="Bearing sighting requires valid azimuth [0, 360] deg and angular uncertainty <= 45 deg.",
                        source=src,
                        timestamp_utc=obs_dt.isoformat().replace("+00:00", "Z"),
                    )
                )
                continue
            acc_km = None

        # Duplicate check by obs_id OR exact source+timestamp+position
        ts_norm = obs_dt.isoformat().replace("+00:00", "Z")
        fp = (src.lower(), ts_norm, round(lat, 5), round(lon, 5))
        if oid in seen_ids or fp in seen_fingerprints:
            excluded.append(
                ExcludedObservationAudit(
                    obs_id=oid,
                    code="DUPLICATE_OBSERVATION",
                    reason="Duplicate report matches previously ingested ID or (source, timestamp, coordinates).",
                    source=src,
                    timestamp_utc=ts_norm,
                )
            )
            continue

        seen_ids.add(oid)
        seen_fingerprints.add(fp)
        status = str(rec.get("status") or "reported")
        if status not in ("reported", "independently_confirmed"):
            status = "reported"

        accepted.append(
            {
                "obs_id": oid,
                "obs_type": obs_type,
                "status": status,
                "lat_deg": lat,
                "lon_deg": lon,
                "timestamp_utc": ts_norm,
                "source": src,
                "accuracy_km": acc_km,
                "bearing_deg": float(rec["bearing_deg"]) if rec.get("bearing_deg") is not None else None,
                "bearing_accuracy_deg": float(rec["bearing_accuracy_deg"]) if rec.get("bearing_accuracy_deg") is not None else None,
                "max_range_km": float(rec.get("max_range_km") or 220.0),
            }
        )

    markers = [
        ObservationDisplayMarker(
            obs_id=a["obs_id"],
            obs_type=a["obs_type"],
            status=a["status"],
            lat_deg=round(a["lat_deg"], 5),
            lon_deg=round(a["lon_deg"], 5),
            timestamp_utc=a["timestamp_utc"],
            source=a["source"],
            accuracy_km=round(a["accuracy_km"], 3) if a["accuracy_km"] is not None else None,
            bearing_deg=round(a["bearing_deg"], 2) if a["bearing_deg"] is not None else None,
            verification_label=(
                "Independently confirmed sighting/measurement (single recovery does not locate all other fragments)"
                if a["status"] == "independently_confirmed"
                else "Unconfirmed reported observation"
            ),
            color_role="emerald_confirmed" if a["status"] == "independently_confirmed" else "amber_reported",
        )
        for a in accepted
    ]

    # Case 1: Insufficient observations -> preserve prior footprint unchanged
    if len(accepted) == 0 or (len(accepted) == 1 and accepted[0]["obs_type"] == "bearing_sighting" and prior_geom is None):
        return ObservationUpdateReport(
            event_id=event_id,
            status="ADDITIONAL_OBSERVATIONS_REQUIRED",
            headline="Additional observations required",
            method_description=method_desc,
            conflict_detected=False,
            original_area_km2=round(prior_area_km2, 3),
            revised_area_km2=round(prior_area_km2, 3),
            area_change_pct=0.0,
            remaining_uncertainty_km=round(prior_sigma_km, 2) if prior_geom else None,
            observations_used_count=0,
            excluded_count=len(excluded),
            accepted_markers=markers,
            excluded_reports=excluded,
            revised_geojson_geometry=prior_geom,
            prior_geojson_geometry=prior_geom,
        )

    # Project accepted observations into LAEA tangent frame
    if prior_geom is None:
        lat0 = float(np.mean([a["lat_deg"] for a in accepted]))
        lon0 = circular_mean_lon_deg(np.array([a["lon_deg"] for a in accepted], dtype=np.float64))

    measured = [a for a in accepted if a["obs_type"] == "measured_position"]
    bearings = [a for a in accepted if a["obs_type"] == "bearing_sighting"]

    meas_xy: list[tuple[float, float, float, dict[str, Any]]] = []
    for a in measured:
        lon_u = unwrap_lon_deg(a["lon_deg"], lon0)
        x, y = laea_forward(a["lat_deg"], lon_u, lat0, lon0)
        meas_xy.append((float(x), float(y), max(0.5, float(a["accuracy_km"])), a))

    # Build bearing wedge / fan polygons when bearing sightings exist
    wedge_rings_ll: list[list[list[float]]] = []
    for b in bearings:
        lon_u = unwrap_lon_deg(b["lon_deg"], lon0)
        bx, by = laea_forward(b["lat_deg"], lon_u, lat0, lon0)
        az = math.radians(float(b["bearing_deg"]))
        daz = math.radians(float(b["bearing_accuracy_deg"]))
        rmax = min(600.0, max(20.0, float(b["max_range_km"])))
        ring_angles = np.linspace(az - daz, az + daz, 13)
        wedge_ll: list[list[float]] = []
        lat_obs, lon_obs = laea_inverse(float(bx), float(by), lat0, lon0)
        wedge_ll.append([lon_obs, lat_obs])
        for th in ring_angles:
            wx = float(bx) + rmax * math.sin(th)
            wy = float(by) + rmax * math.cos(th)
            la, lo = laea_inverse(wx, wy, lat0, lon0)
            wedge_ll.append([lo, la])
        wedge_ll.append([lon_obs, lat_obs])
        wedge_rings_ll.append(wedge_ll)

    # Conflict check: normalized pair separation between measurements or distance from prior envelope > 3 sigma
    conflict = False
    conflict_notes: list[str] = []
    for i in range(len(meas_xy)):
        xi, yi, si, ai = meas_xy[i]
        for j in range(i + 1, len(meas_xy)):
            xj, yj, sj, aj = meas_xy[j]
            dist = math.hypot(xi - xj, yi - yj)
            comb_sig = math.hypot(si, sj)
            z_sep = dist / max(0.5, comb_sig)
            if z_sep > 3.5:
                conflict = True
                conflict_notes.append(
                    f"Measured reports {ai['obs_id']} and {aj['obs_id']} conflict by {dist:.1f} km ({z_sep:.1f}σ)."
                )
        if prior_geom is not None:
            d_prior = math.hypot(xi, yi)
            z_p = d_prior / math.hypot(si, prior_sigma_km)
            if z_p > 3.5:
                conflict = True
                conflict_notes.append(
                    f"Report {ai['obs_id']} sits {d_prior:.1f} km ({z_p:.1f}σ) outside prior model core."
                )

    # Construct revised review polygons
    if conflict or (not meas_xy and wedge_rings_ll):
        # Conflict or bearing-only -> build split / expanded multi-lobe union preserving all plausible regions
        rings_ll: list[list[list[float]]] = []
        for xi, yi, si, _ in meas_xy:
            # 95% 2D Gaussian radius (sqrt(5.991) ~ 2.448) plus safety floor
            r95 = max(4.0, 2.448 * si)
            ring = []
            for th in np.linspace(0.0, 2.0 * math.pi, 49):
                la, lo = laea_inverse(xi + r95 * math.cos(th), yi + r95 * math.sin(th), lat0, lon0)
                ring.append([lo, la])
            ring[-1] = ring[0]
            rings_ll.append(ring)
        rings_ll.extend(wedge_rings_ll)
        # Retain prior ellipse when prior existed cleanly and observations conflict with it
        if conflict and prior_geom is not None:
            g_polys = (
                [prior_geom["coordinates"]]
                if prior_geom.get("type") == "Polygon"
                else prior_geom.get("coordinates", [])
            )
            for p_rings in g_polys:
                if p_rings:
                    rings_ll.append(p_rings[0])

        revised_geom, _ = build_geojson_from_unwrapped_rings(rings_ll)
        shapes = _geojson_to_shape_segments(revised_geom, lat0, lon0)
        rev_area = exact_union_area_km2(shapes)
        pct_change = ((rev_area - prior_area_km2) / prior_area_km2 * 100.0) if prior_area_km2 > 0 else 0.0
        rem_unc = max([si for _, _, si, _ in meas_xy] + [prior_sigma_km if prior_geom else 15.0])
        return ObservationUpdateReport(
            event_id=event_id,
            status="EXPANDED_OR_SPLIT_CONFLICT" if conflict else "UPDATED_SHIFTED",
            headline=(
                "Conflicting observations — review area expanded/split across modes"
                if conflict
                else "Review area derived from validated directional sightings"
            ),
            method_description=method_desc,
            conflict_detected=conflict,
            conflict_explanation=" ".join(conflict_notes) if conflict_notes else None,
            original_area_km2=round(prior_area_km2, 3),
            revised_area_km2=round(rev_area, 3),
            area_change_pct=round(pct_change, 2),
            remaining_uncertainty_km=round(rem_unc, 2),
            observations_used_count=len(accepted),
            excluded_count=len(excluded),
            accepted_markers=markers,
            excluded_reports=excluded,
            revised_geojson_geometry=revised_geom,
            prior_geojson_geometry=prior_geom,
        )

    # Compatible measured positions (+ optional prior precision)
    # Inverse-variance Bayesian weighting in tangent plane: tau_tot = tau_prior + sum(tau_i)
    tau_sum = (1.0 / (prior_sigma_km ** 2)) if prior_geom is not None else 0.0
    wx_sum = 0.0  # prior tangent center is (0, 0)
    wy_sum = 0.0
    for xi, yi, si, a in meas_xy:
        conf_weight = 1.25 if a["status"] == "independently_confirmed" else 1.0
        tau_i = conf_weight / (si ** 2)
        tau_sum += tau_i
        wx_sum += tau_i * xi
        wy_sum += tau_i * yi

    cx = wx_sum / max(1e-12, tau_sum)
    cy = wy_sum / max(1e-12, tau_sum)
    # Conservative residual sigma floor (atmospheric wind & unmodeled fragments prevent collapsing below 2.2 km)
    sigma_post = max(2.2, math.sqrt(1.0 / max(1e-12, tau_sum)))
    r95_post = 2.448 * sigma_post

    # Mild anisotropy scaled between 1.0 and 1.2 along observation scatter axis
    post_ring: list[list[float]] = []
    for th in np.linspace(0.0, 2.0 * math.pi, 65):
        la, lo = laea_inverse(cx + r95_post * 1.15 * math.cos(th), cy + r95_post * math.sin(th), lat0, lon0)
        post_ring.append([lo, la])
    post_ring[-1] = post_ring[0]

    rings_final = [post_ring] + wedge_rings_ll
    revised_geom, _ = build_geojson_from_unwrapped_rings(rings_final)
    rev_area = exact_union_area_km2(_geojson_to_shape_segments(revised_geom, lat0, lon0))
    pct_change = ((rev_area - prior_area_km2) / prior_area_km2 * 100.0) if prior_area_km2 > 0 else 0.0
    shifted = math.hypot(cx, cy) > (0.5 * prior_sigma_km) and prior_geom is not None

    return ObservationUpdateReport(
        event_id=event_id,
        status="UPDATED_SHIFTED" if (shifted and rev_area >= prior_area_km2) else "UPDATED_NARROWED",
        headline=(
            f"Revised recovery review area shrunk to {rev_area:.1f} km² ({len(accepted)} compatible report(s))"
            if rev_area < prior_area_km2 or prior_area_km2 == 0.0
            else f"Revised review area adjusted to {rev_area:.1f} km²"
        ),
        method_description=method_desc,
        conflict_detected=False,
        original_area_km2=round(prior_area_km2, 3),
        revised_area_km2=round(rev_area, 3),
        area_change_pct=round(pct_change, 2),
        remaining_uncertainty_km=round(r95_post, 2),
        observations_used_count=len(accepted),
        excluded_count=len(excluded),
        accepted_markers=markers,
        excluded_reports=excluded,
        revised_geojson_geometry=revised_geom,
        prior_geojson_geometry=prior_geom,
    )
