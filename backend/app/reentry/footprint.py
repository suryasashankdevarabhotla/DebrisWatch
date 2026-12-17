"""Seeded Monte Carlo re-entry impact footprint, multi-corridor envelopes, and antimeridian handling."""

from __future__ import annotations

from datetime import timedelta
import math
from typing import Any, Optional

import numpy as np

from .atmosphere import (
    MAX_ENTRY_SPEED_KM_S,
    MIN_ENTRY_SPEED_KM_S,
    OMEGA_EARTH_RAD_S,
    RE_WGS84_M,
    check_domain_support,
    evaluate_component_trial,
    evaluate_survival_summary,
    run_parent_breakup_descent,
    validate_manifest,
)
from .models import (
    REENTRY_MODEL_VERSION,
    ContainmentRegion,
    DescentPoint,
    EntryStateInput,
    FootprintSamplePoint,
    FootprintSummary,
    ReentrySimulationRequest,
    SuppliedEllipseInput,
    SurvivalSummary,
    normalize_lon_deg,
    parse_utc_iso,
)

R_AUTHALIC_KM = 6371.0072


def unwrap_lon_deg(lon_deg: float, ref_lon_deg: float) -> float:
    """Shift lon_deg by multiples of 360 to lie within [-180, 180] of ref_lon_deg."""
    return ref_lon_deg + (((lon_deg - ref_lon_deg) + 180.0) % 360.0) - 180.0


def circular_mean_lon_deg(lons_deg: np.ndarray) -> float:
    rads = np.radians(lons_deg)
    return float(math.degrees(math.atan2(float(np.mean(np.sin(rads))), float(np.mean(np.cos(rads))))))


def laea_forward(lat_deg: np.ndarray | float, lon_deg: np.ndarray | float, lat0_deg: float, lon0_deg: float):
    """Exact spherical Lambert Azimuthal Equal-Area projection in km centered at (lat0, lon0)."""
    phi = np.radians(lat_deg)
    lam = np.radians(lon_deg)
    phi0 = math.radians(lat0_deg)
    lam0 = math.radians(lon0_deg)
    d_lam = lam - lam0
    sin_p0, cos_p0 = math.sin(phi0), math.cos(phi0)
    sin_p, cos_p = np.sin(phi), np.cos(phi)
    cos_dl = np.cos(d_lam)
    denom = 1.0 + sin_p0 * sin_p + cos_p0 * cos_p * cos_dl
    denom = np.maximum(1e-12, denom)
    k = R_AUTHALIC_KM * np.sqrt(2.0 / denom)
    x = k * cos_p * np.sin(d_lam)
    y = k * (cos_p0 * sin_p - sin_p0 * cos_p * cos_dl)
    return x, y


def laea_inverse(x_km: float, y_km: float, lat0_deg: float, lon0_deg: float) -> tuple[float, float]:
    """Inverse spherical LAEA returning (lat_deg, unwrapped_lon_deg_near_lon0)."""
    rho = math.hypot(x_km, y_km)
    if rho < 1e-11:
        return lat0_deg, lon0_deg
    c = 2.0 * math.asin(min(1.0, rho / (2.0 * R_AUTHALIC_KM)))
    phi0 = math.radians(lat0_deg)
    lam0 = math.radians(lon0_deg)
    sin_c, cos_c = math.sin(c), math.cos(c)
    sin_p0, cos_p0 = math.sin(phi0), math.cos(phi0)
    phi = math.asin(max(-1.0, min(1.0, cos_c * sin_p0 + (y_km * sin_c * cos_p0) / rho)))
    lam = lam0 + math.atan2(x_km * sin_c, rho * cos_p0 * cos_c - y_km * sin_p0 * sin_c)
    return math.degrees(phi), math.degrees(lam)


def _polygon_area_km2_xy(ring_xy: np.ndarray) -> float:
    x = ring_xy[:, 0]
    y = ring_xy[:, 1]
    return 0.5 * abs(float(np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))))


def split_ring_at_antimeridian(unwrapped_ring: list[list[float]]) -> list[list[list[float]]]:
    """Split a closed [lon, lat] ring crossing +-180 deg into valid WGS84 [-180, 180] rings."""
    if len(unwrapped_ring) < 4:
        return [unwrapped_ring]
    lons = [pt[0] for pt in unwrapped_ring]
    if min(lons) >= -180.0 and max(lons) <= 180.0:
        return [unwrapped_ring]

    # Cut against x in [-180, 180] after shifting by -360, 0, +360
    def clip_x_band(poly: list[list[float]], xmin: float, xmax: float) -> list[list[float]]:
        def clip_halfplane(pts: list[list[float]], is_min: bool, bound: float) -> list[list[float]]:
            if not pts:
                return []
            out: list[list[float]] = []
            for i in range(len(pts)):
                a = pts[i]
                b = pts[(i + 1) % len(pts)]
                a_in = a[0] >= bound if is_min else a[0] <= bound
                b_in = b[0] >= bound if is_min else b[0] <= bound
                if a_in and b_in:
                    out.append(b)
                elif a_in and not b_in:
                    t = (bound - a[0]) / (b[0] - a[0]) if abs(b[0] - a[0]) > 1e-12 else 0.0
                    out.append([bound, a[1] + t * (b[1] - a[1])])
                elif not a_in and b_in:
                    t = (bound - a[0]) / (b[0] - a[0]) if abs(b[0] - a[0]) > 1e-12 else 0.0
                    out.append([bound, a[1] + t * (b[1] - a[1])])
                    out.append(b)
            return out

        open_pts = poly[:-1]
        c1 = clip_halfplane(open_pts, True, xmin)
        c2 = clip_halfplane(c1, False, xmax)
        if len(c2) < 3:
            return []
        c2.append(c2[0])
        return [[round(max(-180.0, min(180.0, p[0])), 6), round(p[1], 6)] for p in c2]

    parts: list[list[list[float]]] = []
    for shift in (-360.0, 0.0, 360.0):
        shifted = [[pt[0] + shift, pt[1]] for pt in unwrapped_ring]
        clipped = clip_x_band(shifted, -180.0, 180.0)
        if len(clipped) >= 4:
            # Verify positive non-degenerate span
            xs = [p[0] for p in clipped]
            ys = [p[1] for p in clipped]
            if (max(xs) - min(xs)) > 1e-6 and (max(ys) - min(ys)) > 1e-6:
                parts.append(clipped)
    return parts or [[[round(normalize_lon_deg(p[0]), 6), round(p[1], 6)] for p in unwrapped_ring]]


def build_geojson_from_unwrapped_rings(rings_lonlat: list[list[list[float]]]) -> tuple[dict[str, Any], bool]:
    """Build valid RFC 7946 Polygon/MultiPolygon splitting across +-180 if needed."""
    crosses = False
    all_polys: list[list[list[list[float]]]] = []
    for ring in rings_lonlat:
        lons = [pt[0] for pt in ring]
        if min(lons) < -180.0 or max(lons) > 180.0:
            crosses = True
            for split_r in split_ring_at_antimeridian(ring):
                all_polys.append([split_r])
        else:
            all_polys.append([[[round(pt[0], 6), round(pt[1], 6)] for pt in ring]])

    if len(all_polys) == 1:
        return {"type": "Polygon", "coordinates": all_polys[0]}, crosses
    return {"type": "MultiPolygon", "coordinates": all_polys}, crosses


def make_supplied_ellipse_geometry(sup: SuppliedEllipseInput) -> tuple[dict[str, Any], bool, float]:
    """Generate ellipsoid-accurate LAEA ellipse GeoJSON for a manually supplied footprint."""
    az_rad = math.radians(sup.azimuth_deg)
    sin_a, cos_a = math.sin(az_rad), math.cos(az_rad)
    angles = np.linspace(0.0, 2.0 * math.pi, 73)
    unwrapped_ring: list[list[float]] = []
    xy_pts: list[tuple[float, float]] = []
    for th in angles:
        u = sup.semi_major_km * math.cos(th)
        v = sup.semi_minor_km * math.sin(th)
        north_km = u * cos_a - v * sin_a
        east_km = u * sin_a + v * cos_a
        xy_pts.append((east_km, north_km))
        lat_p, lon_p = laea_inverse(east_km, north_km, sup.center_lat_deg, sup.center_lon_deg)
        unwrapped_ring.append([lon_p, lat_p])
    unwrapped_ring[-1] = unwrapped_ring[0]
    area_km2 = math.pi * sup.semi_major_km * sup.semi_minor_km
    geom, crosses = build_geojson_from_unwrapped_rings([unwrapped_ring])
    return geom, crosses, area_km2


def split_clusters_if_multimodal(points_xy_km: np.ndarray) -> list[np.ndarray]:
    """Split point indices into separate corridors when natural large spatial gaps appear."""
    n = len(points_xy_km)
    if n < 6:
        return [np.arange(n)]

    # Project onto dominant principal axis to find clean multi-corridor gaps
    mean = np.mean(points_xy_km, axis=0)
    centered = points_xy_km - mean
    cov = np.cov(centered.T) if n > 1 else np.eye(2)
    eigvals, eigvecs = np.linalg.eigh(cov)
    major = eigvecs[:, int(np.argmax(eigvals))]
    proj = centered @ major
    order = np.argsort(proj)
    diffs = np.diff(proj[order])
    if len(diffs) == 0:
        return [np.arange(n)]

    median_step = max(1.0, float(np.median(diffs)))
    iqr = float(np.percentile(proj, 75) - np.percentile(proj, 25))
    max_idx = int(np.argmax(diffs))
    largest_gap = float(diffs[max_idx])
    left_count = max_idx + 1
    right_count = n - left_count

    # Split if a genuine gap > max(45 km, 6 * median_step, 0.45 * iqr) separates meaningful clusters
    if largest_gap > max(45.0, 6.0 * median_step, 0.45 * iqr) and min(left_count, right_count) >= max(3, int(0.08 * n)):
        return [order[:left_count], order[left_count:]]
    return [np.arange(n)]


def _cluster_containment_ring(
    cluster_xy: np.ndarray,
    quantile_fraction: float,
    lat0_deg: float,
    lon0_deg: float,
) -> tuple[list[list[float]], float, float, float, int]:
    """Compute an oriented containment ellipse sized to empirically enclose the requested fraction."""
    m = len(cluster_xy)
    if m == 1:
        x0, y0 = float(cluster_xy[0, 0]), float(cluster_xy[0, 1])
        r = 6.0
        ring = [list(laea_inverse(x0 + r * math.cos(t), y0 + r * math.sin(t), lat0_deg, lon0_deg))[::-1] for t in np.linspace(0, 2 * math.pi, 49)]
        ring[-1] = ring[0]
        return ring, math.pi * r * r, 2 * r, 2 * r, 1

    center = np.mean(cluster_xy, axis=0)
    dx = cluster_xy - center
    cov = np.cov(dx.T) + np.eye(2) * 1e-4
    eigvals, eigvecs = np.linalg.eigh(cov)
    eigvals = np.maximum(eigvals, 1.0)
    inv_cov = eigvecs @ np.diag(1.0 / eigvals) @ eigvecs.T
    d2 = np.einsum("ij,jk,ik->i", dx, inv_cov, dx)
    # Scale squared Mahalanobis radius so at least ceil(quantile * m) samples sit strictly inside
    target_idx = min(m - 1, max(0, math.ceil(quantile_fraction * m) - 1))
    d2_sorted = np.sort(d2)
    scale2 = max(1e-2, float(d2_sorted[target_idx]) * 1.001)
    # Count exact empirical samples inside d2 <= scale2
    inside = int(np.sum(d2 <= scale2))

    # Semi-axes along eigenvectors
    idx_desc = np.argsort(eigvals)[::-1]
    v_major = eigvecs[:, idx_desc[0]]
    v_minor = eigvecs[:, idx_desc[1]]
    a_km = max(3.5, math.sqrt(float(eigvals[idx_desc[0]]) * scale2))
    b_km = max(2.5, math.sqrt(float(eigvals[idx_desc[1]]) * scale2))

    angles = np.linspace(0.0, 2.0 * math.pi, 65)
    ring_ll: list[list[float]] = []
    for th in angles:
        pt = center + a_km * math.cos(th) * v_major + b_km * math.sin(th) * v_minor
        lat_p, lon_p = laea_inverse(float(pt[0]), float(pt[1]), lat0_deg, lon0_deg)
        ring_ll.append([lon_p, lat_p])
    ring_ll[-1] = ring_ll[0]
    area_km2 = math.pi * a_km * b_km
    return ring_ll, area_km2, 2.0 * a_km, 2.0 * b_km, inside


def compute_reentry_footprint_and_survival(
    req: ReentrySimulationRequest,
) -> tuple[SurvivalSummary, FootprintSummary]:
    """Execute validated re-entry Monte Carlo, survival analysis, or supplied-ellipse packaging."""
    # Mode 1: Supplied manual ellipse (never treated as physics prediction)
    if req.mode == "supplied_footprint":
        if req.supplied_footprint is None:
            return (
                SurvivalSummary(
                    status="NOT_APPLICABLE",
                    headline="Survival estimate unavailable",
                    is_simulation=True,
                    note="Supplied manual footprint does not specify a spacecraft component manifest.",
                    total_manifest_mass_kg=0.0,
                ),
                FootprintSummary(
                    status="UNAVAILABLE",
                    headline="Supplied footprint unavailable",
                    mode="supplied_footprint",
                    envelope_label="Supplied footprint",
                    is_simulation=True,
                    seed=req.seed,
                    model_version=REENTRY_MODEL_VERSION,
                    unsupported_reason="Missing supplied_footprint payload.",
                ),
            )
        sup = req.supplied_footprint
        geom, crosses, area_km2 = make_supplied_ellipse_geometry(sup)
        contour = ContainmentRegion(
            level_label="Supplied footprint",
            requested_pct=None,
            measured_sample_fraction=None,
            sample_count_inside=0,
            total_surviving_samples=0,
            area_km2=round(area_km2, 3),
            along_track_km=round(2.0 * sup.semi_major_km, 3),
            cross_track_km=round(2.0 * sup.semi_minor_km, 3),
            corridor_count=1,
            crosses_antimeridian=crosses,
            is_illustrative_only=True,
            reference_definition=(
                "Manual geometric ellipse supplied by operator or exercise. "
                "NOT a calculated re-entry prediction or calibrated probability."
            ),
            geojson_geometry=geom,
        )
        # Check optional survival manifest only if supplied explicitly
        if req.components:
            missing, mass_tot, _ = validate_manifest(req.components)
            surv = SurvivalSummary(
                status="SURVIVAL_ESTIMATE_UNAVAILABLE" if missing else "NOT_APPLICABLE",
                headline="Survival estimate unavailable" if missing else "Manifest supplied (unsimulated in manual-ellipse mode)",
                is_simulation=sup.is_simulation,
                note="Manual footprint mode displays supplied geometry without running atmospheric entry propagation.",
                missing_inputs=missing,
                total_manifest_mass_kg=round(mass_tot, 4),
            )
        else:
            surv = SurvivalSummary(
                status="NOT_APPLICABLE",
                headline="Survival estimate unavailable",
                is_simulation=sup.is_simulation,
                note="Supplied footprint mode carries geometric bounds only (no component demise calculation).",
                missing_inputs=["Switch to Simulation mode and supply component manifest for survival modeling."],
                total_manifest_mass_kg=0.0,
            )
        return (
            surv,
            FootprintSummary(
                status="SUPPLIED_ENVELOPE_ONLY",
                headline=sup.label,
                mode="supplied_footprint",
                envelope_label="Supplied footprint",
                is_simulation=sup.is_simulation,
                seed=req.seed,
                model_version=REENTRY_MODEL_VERSION,
                time_window_start_utc=sup.epoch_utc,
                time_window_end_utc=sup.epoch_utc,
                crosses_antimeridian=crosses,
                split_corridor_count=1,
                plausible_lat_range_deg=[
                    round(max(-90.0, sup.center_lat_deg - sup.semi_major_km / 111.0), 4),
                    round(min(90.0, sup.center_lat_deg + sup.semi_major_km / 111.0), 4),
                ],
                plausible_lon_range_deg=[
                    round(normalize_lon_deg(sup.center_lon_deg - sup.semi_major_km / (111.0 * max(0.15, math.cos(math.radians(sup.center_lat_deg))))), 4),
                    round(normalize_lon_deg(sup.center_lon_deg + sup.semi_major_km / (111.0 * max(0.15, math.cos(math.radians(sup.center_lat_deg))))), 4),
                ],
                contours=[contour],
                assumptions=[
                    f"Supplied ellipse: {sup.semi_major_km:.1f} km × {sup.semi_minor_km:.1f} km @ {sup.azimuth_deg:.1f}° ({sup.source})",
                ],
                limitations=[
                    "Manual geometric envelope only — NEVER treated as a calculated physics prediction.",
                ],
            ),
        )

    # Mode 2: Imported independently generated ensemble
    if req.imported_samples is not None:
        samples_in = req.imported_samples
        surviving = [s for s in samples_in if s.outcome == "surviving_impact"]
        burnups = sum(1 for s in samples_in if s.outcome == "burnup")
        fails = sum(1 for s in samples_in if s.outcome == "failed")
        unmod = sum(1 for s in samples_in if s.outcome == "unmodelled")
        contours, crosses, split_n, lat_rng, lon_rng, pts_out = _build_contours_from_impact_samples(
            [(s.sample_id, i, s.lat_deg, s.lon_deg, s.timestamp_utc, s.surviving_mass_kg) for i, s in enumerate(surviving)]
        )
        missing_all, tot_m, _ = validate_manifest(req.components)
        surv = SurvivalSummary(
            status="SURVIVAL_ESTIMATE_UNAVAILABLE" if missing_all else "ESTIMATED",
            headline="Survival estimate unavailable" if missing_all else f"Imported ensemble: {len(surviving)} surviving trial(s)",
            is_simulation=True,
            note="Derived from independently imported WGS84/UTC sample ensemble.",
            missing_inputs=missing_all,
            total_manifest_mass_kg=round(tot_m, 4),
            failed_trials=fails,
        )
        times = sorted(parse_utc_iso(s.timestamp_utc) for s in surviving) if surviving else []
        return (
            surv,
            FootprintSummary(
                status="COMPUTED",
                headline=f"Imported ensemble ({len(surviving)} surviving impacts)",
                mode="simulation",
                envelope_label="Imported sample containment" if contours and not contours[0].is_illustrative_only else "Illustrative envelope",
                is_simulation=True,
                seed=req.seed,
                model_version=REENTRY_MODEL_VERSION,
                time_window_start_utc=times[0].isoformat().replace("+00:00", "Z") if times else None,
                time_window_end_utc=times[-1].isoformat().replace("+00:00", "Z") if times else None,
                total_trials=len(samples_in),
                surviving_impact_trials=len(surviving),
                burnup_trials=burnups,
                failed_trials=fails,
                unmodelled_trials=unmod,
                effective_sample_size=len(surviving),
                crosses_antimeridian=crosses,
                split_corridor_count=split_n,
                plausible_lat_range_deg=lat_rng,
                plausible_lon_range_deg=lon_rng,
                contours=contours,
                exercise_samples=pts_out,
                assumptions=[f"Imported independently generated ensemble ({len(samples_in)} total records)."],
                limitations=["Sample containment contours depend on validity and independence of the imported ensemble."],
            ),
        )

    # Mode 3: Full Physics Seeded Monte Carlo Simulation
    if req.entry_state is None:
        return (
            SurvivalSummary(
                status="SURVIVAL_ESTIMATE_UNAVAILABLE",
                headline="Survival estimate unavailable",
                is_simulation=True,
                note="Missing entry_state interface coordinates, epoch_utc, and uncertainty inputs.",
                missing_inputs=["entry_state (epoch_utc, WGS84 lat/lon, altitude_km, speed_km_s, uncertainty)"],
                total_manifest_mass_kg=0.0,
            ),
            FootprintSummary(
                status="UNAVAILABLE",
                headline="Entry state required",
                mode="simulation",
                envelope_label="Illustrative envelope",
                is_simulation=True,
                seed=req.seed,
                model_version=REENTRY_MODEL_VERSION,
                unsupported_reason="Missing entry_state interface inputs.",
            ),
        )

    domain_err = check_domain_support(req.entry_state)
    if domain_err is not None:
        _, tot_m, _ = validate_manifest(req.components)
        return (
            SurvivalSummary(
                status="SURVIVAL_ESTIMATE_UNAVAILABLE",
                headline="Survival estimate unavailable",
                is_simulation=True,
                note=domain_err,
                total_manifest_mass_kg=round(tot_m, 4),
            ),
            FootprintSummary(
                status="UNSUPPORTED_DOMAIN",
                headline="Outside supported atmospheric re-entry domain",
                mode="simulation",
                envelope_label="Illustrative envelope",
                is_simulation=True,
                seed=req.seed,
                model_version=REENTRY_MODEL_VERSION,
                unsupported_reason=domain_err,
            ),
        )

    missing_all, total_manifest_mass, per_comp_missing = validate_manifest(req.components)
    # If ZERO usable components exist at all, still check nominal descent for clarity and refuse survival
    descent_pts, nom_breakup = run_parent_breakup_descent(
        req.entry_state,
        breakup_alt_km=req.breakup_altitude_km,
    )
    if not req.components or len(per_comp_missing) == len(req.components):
        return (
            evaluate_survival_summary(
                req.components, {}, 0, req.breakup_altitude_km, req.atmospheric_model
            ),
            FootprintSummary(
                status="UNAVAILABLE",
                headline="Footprint unavailable — missing spacecraft component manifest",
                mode="simulation",
                envelope_label="Illustrative envelope",
                is_simulation=True,
                seed=req.seed,
                model_version=REENTRY_MODEL_VERSION,
                unsupported_reason="Cannot compute surviving fragment ground footprint without validated component masses, shapes, and thermal properties.",
                descent_path=descent_pts,
                limitations=[
                    "Survival estimate unavailable: " + ", ".join(missing_all),
                    "Public orbital elements alone cannot estimate ground impact location or surviving fragments.",
                ],
            ),
        )

    # Seeded deterministic RNG
    rng = np.random.default_rng(req.seed)
    entry = req.entry_state
    epoch_dt = parse_utc_iso(entry.epoch_utc)

    # Resolve entry dispersion sigmas (along-track deg proxy, cross-track deg, speed km/s)
    along_sigma_km = float(entry.pos_sigma_along_km if entry.pos_sigma_along_km is not None else 18.0)
    cross_sigma_km = float(entry.pos_sigma_cross_km if entry.pos_sigma_cross_km is not None else 6.0)
    vel_sigma_km_s = float((entry.vel_sigma_m_s or 12.0) / 1000.0)
    if entry.covariance_eci_km2 is not None:
        cov_arr = np.asarray(entry.covariance_eci_km2, dtype=np.float64)
        eigs = np.linalg.eigvalsh(cov_arr[:3, :3])
        along_sigma_km = max(1.0, float(math.sqrt(max(eigs))))
        cross_sigma_km = max(0.5, float(math.sqrt(max(1e-6, float(np.median(eigs))))))

    az0 = math.radians(entry.azimuth_deg)
    perp_az = az0 + 0.5 * math.pi
    per_comp_trials: dict[str, list[Any]] = {c.component_id: [] for c in req.components}
    impact_samples_raw: list[tuple[str, int, float, float, str, float]] = []
    burnup_trials = 0
    failed_trials = 0
    unmodelled_trials = 0
    surviving_impact_trials = 0

    for t_idx in range(req.n_trials):
        d_along = float(rng.normal(0.0, along_sigma_km))
        d_cross = float(rng.normal(0.0, cross_sigma_km))
        d_north_km = d_along * math.cos(az0) + d_cross * math.cos(perp_az)
        d_east_km = d_along * math.sin(az0) + d_cross * math.sin(perp_az)
        lat_t, lon_t = laea_inverse(d_east_km, d_north_km, entry.lat_deg, entry.lon_deg)
        lat_t = max(-89.8, min(89.8, lat_t))
        lon_t = normalize_lon_deg(lon_t)

        fpa_t = max(-44.0, min(2.0, entry.flight_path_angle_deg + float(rng.normal(0.0, 0.08))))
        spd_t = max(MIN_ENTRY_SPEED_KM_S, min(MAX_ENTRY_SPEED_KM_S, entry.speed_km_s + float(rng.normal(0.0, vel_sigma_km_s))))
        rho_mult = max(0.45, min(1.85, 1.0 + float(rng.normal(0.0, req.atmospheric_density_sigma_pct / 100.0))))
        heat_mult = max(0.65, min(1.45, 1.0 + float(rng.normal(0.0, 0.10))))
        bu_alt = max(45.0, min(110.0, req.breakup_altitude_km + float(rng.normal(0.0, req.breakup_sigma_km))))
        w_e = float(rng.normal(0.0, req.wind_sigma_m_s))
        w_n = float(rng.normal(0.0, req.wind_sigma_m_s))

        trial_entry = EntryStateInput(
            epoch_utc=entry.epoch_utc,
            lat_deg=lat_t,
            lon_deg=lon_t,
            altitude_km=entry.altitude_km,
            speed_km_s=spd_t,
            flight_path_angle_deg=fpa_t,
            azimuth_deg=entry.azimuth_deg,
        )
        _, breakup_state = run_parent_breakup_descent(
            trial_entry,
            breakup_alt_km=bu_alt,
            rho_mult=rho_mult,
            wind_e=w_e,
            wind_n=w_n,
        )
        if breakup_state is None:
            failed_trials += 1
            continue

        bu_t, bu_lat, bu_lon, bu_alt_actual, bu_spd, bu_fpa = breakup_state
        trial_has_survivor = False
        trial_has_failure = False
        trial_has_unmodelled = False
        trial_surv_points: list[tuple[float, float, float, float]] = []

        for comp in req.components:
            # Independent post-breakup wind & separation impulse scatter per component
            comp_we = w_e + float(rng.normal(0.0, req.wind_sigma_m_s * 0.45))
            comp_wn = w_n + float(rng.normal(0.0, req.wind_sigma_m_s * 0.45))
            comp_fpa = bu_fpa + float(rng.normal(0.0, 0.35))
            comp_az = entry.azimuth_deg + float(rng.normal(0.0, 0.45))
            outcome = evaluate_component_trial(
                comp=comp,
                breakup_lat_deg=bu_lat,
                breakup_lon_deg=bu_lon,
                breakup_alt_km=bu_alt_actual,
                breakup_speed_m_s=bu_spd,
                breakup_fpa_deg=comp_fpa,
                breakup_az_deg=comp_az,
                epoch_utc=(epoch_dt + timedelta(seconds=bu_t)).isoformat().replace("+00:00", "Z"),
                rho_mult=rho_mult,
                heat_mult=heat_mult,
                wind_east_m_s=comp_we,
                wind_north_m_s=comp_wn,
            )
            per_comp_trials[comp.component_id].append(outcome)
            if outcome.failed:
                trial_has_failure = True
            elif outcome.unresolved_mass_kg > 0.0:
                trial_has_unmodelled = True
            elif outcome.survived and outcome.lat_deg is not None and outcome.lon_deg is not None and outcome.impact_t_s is not None:
                trial_has_survivor = True
                trial_surv_points.append(
                    (outcome.lat_deg, outcome.lon_deg, bu_t + outcome.impact_t_s, outcome.surviving_mass_kg)
                )

        if trial_has_failure and not trial_has_survivor:
            failed_trials += 1
        elif trial_has_survivor:
            surviving_impact_trials += 1
            for k_idx, (ilat, ilon, it_s, imass) in enumerate(trial_surv_points):
                i_utc = (epoch_dt + timedelta(seconds=it_s)).isoformat().replace("+00:00", "Z")
                impact_samples_raw.append(
                    (f"trial-{t_idx + 1}-frag-{k_idx + 1}", t_idx, ilat, ilon, i_utc, imass)
                )
        elif trial_has_unmodelled:
            unmodelled_trials += 1
        else:
            burnup_trials += 1

    surv_summary = evaluate_survival_summary(
        components=req.components,
        per_comp_trials=per_comp_trials,
        failed_trials=failed_trials,
        breakup_alt_km=req.breakup_altitude_km,
        atmos_model=req.atmospheric_model,
    )

    contours, crosses, split_n, lat_rng, lon_rng, pts_out = _build_contours_from_impact_samples(impact_samples_raw)
    times_iso = sorted(s[4] for s in impact_samples_raw)

    # Extend nominal descent curve cleanly for visual 3D track reference
    if impact_samples_raw and nom_breakup is not None:
        med_t = float(np.median([parse_utc_iso(s[4]).timestamp() for s in impact_samples_raw])) - epoch_dt.timestamp()
        med_lat = float(np.median([s[2] for s in impact_samples_raw]))
        med_lon = normalize_lon_deg(circular_mean_lon_deg(np.array([s[3] for s in impact_samples_raw])))
        _, bu_lat, bu_lon, bu_alt, bu_spd, _ = nom_breakup
        bu_t = nom_breakup[0]
        for frac in (0.33, 0.67, 1.0):
            t_cur = bu_t + frac * max(10.0, med_t - bu_t)
            lon_u = unwrap_lon_deg(med_lon, bu_lon)
            cur_lon = normalize_lon_deg(bu_lon + frac * (lon_u - bu_lon))
            cur_lat = bu_lat + frac * (med_lat - bu_lat)
            descent_pts.append(
                DescentPoint(
                    t_offset_s=round(t_cur, 2),
                    utc=(epoch_dt + timedelta(seconds=t_cur)).isoformat().replace("+00:00", "Z"),
                    lat_deg=round(cur_lat, 5),
                    lon_deg=round(cur_lon, 5),
                    altitude_km=round(max(0.0, bu_alt * (1.0 - frac)), 3),
                    speed_km_s=round(max(0.08, (bu_spd / 1000.0) * (1.0 - 0.85 * frac)), 4),
                    phase="DESCENT",
                )
            )

    if len(impact_samples_raw) == 0:
        headline = f"Complete atmospheric demise ({burnup_trials}/{req.n_trials} burn-up trials, 0 ground impact contours)"
    elif contours and contours[0].is_illustrative_only:
        headline = f"Illustrative ground envelope ({len(impact_samples_raw)} simulated fragment impacts across {split_n} corridor(s))"
    else:
        headline = f"Modelled ground dispersion ({surviving_impact_trials}/{req.n_trials} trials with survivors, {split_n} corridor(s))"

    foot_summary = FootprintSummary(
        status="COMPUTED",
        headline=headline,
        mode="simulation",
        envelope_label="Simulated sample containment" if (contours and not contours[0].is_illustrative_only) else "Illustrative envelope",
        is_simulation=True,
        seed=req.seed,
        model_version=REENTRY_MODEL_VERSION,
        time_window_start_utc=times_iso[0] if times_iso else entry.epoch_utc,
        time_window_end_utc=times_iso[-1] if times_iso else entry.epoch_utc,
        total_trials=req.n_trials,
        surviving_impact_trials=surviving_impact_trials,
        burnup_trials=burnup_trials,
        failed_trials=failed_trials,
        unmodelled_trials=unmodelled_trials,
        effective_sample_size=len(impact_samples_raw),
        crosses_antimeridian=crosses,
        split_corridor_count=split_n,
        plausible_lat_range_deg=lat_rng,
        plausible_lon_range_deg=lon_rng,
        descent_path=descent_pts,
        contours=contours,
        exercise_samples=pts_out,
        assumptions=[
            f"Seeded Monte Carlo (seed={req.seed}, trials={req.n_trials}) over WGS84 3-DOF dynamics + {req.atmospheric_model}.",
            f"Atmospheric density ±{req.atmospheric_density_sigma_pct:.0f}%, winds ±{req.wind_sigma_m_s:.0f} m/s, breakup {req.breakup_altitude_km:.1f}±{req.breakup_sigma_km:.1f} km.",
            "Percentages indicate in-sample surviving fragment dispersion conditional on survival — NOT real-world casualty probabilities.",
        ],
        limitations=[
            "Does not claim validation by NASA ORSAT/DAS or ESA DRAMA/SCARAB.",
            "Secondary fragment explosions, lift-to-drag skip dispersions, and local jet-stream profiles are approximated.",
        ],
    )
    return surv_summary, foot_summary


def _build_contours_from_impact_samples(
    samples_raw: list[tuple[str, int, float, float, str, float]],
) -> tuple[list[ContainmentRegion], bool, int, Optional[list[float]], Optional[list[float]], list[FootprintSamplePoint]]:
    n = len(samples_raw)
    if n == 0:
        return [], False, 0, None, None, []

    lats = np.array([s[2] for s in samples_raw], dtype=np.float64)
    lons_raw = np.array([s[3] for s in samples_raw], dtype=np.float64)
    lon0 = circular_mean_lon_deg(lons_raw)
    lat0 = float(np.mean(lats))
    lons_unw = np.array([unwrap_lon_deg(float(x), lon0) for x in lons_raw], dtype=np.float64)
    xs, ys = laea_forward(lats, lons_unw, lat0, lon0)
    xy = np.column_stack([xs, ys])

    clusters = split_clusters_if_multimodal(xy)
    sample_corridor_map: dict[int, int] = {}
    for cid, idxs in enumerate(clusters):
        for idx in idxs:
            sample_corridor_map[int(idx)] = cid

    pts_out = [
        FootprintSamplePoint(
            sample_id=s[0],
            trial_index=s[1],
            corridor_id=sample_corridor_map.get(i, 0),
            lat_deg=round(s[2], 5),
            lon_deg=round(s[3], 5),
            timestamp_utc=s[4],
            surviving_mass_kg=round(s[5], 3),
        )
        for i, s in enumerate(samples_raw)
    ]

    lat_rng = [round(float(np.min(lats)), 4), round(float(np.max(lats)), 4)]
    lon_rng = [round(normalize_lon_deg(float(np.min(lons_unw))), 4), round(normalize_lon_deg(float(np.max(lons_unw))), 4)]
    crosses_any = bool(np.min(lons_unw) < -180.0 or np.max(lons_unw) > 180.0)

    # Gate containment % contours cleanly on sample size (N >= 24; else illustrative only)
    contours: list[ContainmentRegion] = []
    if n < 24:
        specs: list[tuple[Any, Optional[int], float, bool]] = [("Illustrative envelope", None, 0.90, True)]
    else:
        specs = [
            ("50%", 50, 0.50, False),
            ("90%", 90, 0.90, False),
            ("95%", 95, 0.95, False),
        ]

    for label, req_pct, q_frac, is_illus in specs:
        rings: list[list[list[float]]] = []
        total_area = 0.0
        total_along = 0.0
        max_cross = 0.0
        total_inside = 0
        for idxs in clusters:
            ring_ll, a_km2, major_km, minor_km, inside = _cluster_containment_ring(
                xy[idxs], q_frac, lat0, lon0
            )
            rings.append(ring_ll)
            total_area += a_km2
            total_along += major_km
            max_cross = max(max_cross, minor_km)
            total_inside += inside

        geom, geom_crosses = build_geojson_from_unwrapped_rings(rings)
        crosses_any = crosses_any or geom_crosses
        contours.append(
            ContainmentRegion(
                level_label=label,
                requested_pct=req_pct,
                measured_sample_fraction=round(total_inside / n, 4),
                sample_count_inside=total_inside,
                total_surviving_samples=n,
                area_km2=round(total_area, 3),
                along_track_km=round(total_along, 3),
                cross_track_km=round(max_cross, 3),
                corridor_count=len(clusters),
                crosses_antimeridian=geom_crosses,
                is_illustrative_only=is_illus,
                reference_definition=(
                    f"Simulated {label} sample containment across {n} surviving impact sample(s) "
                    f"in {len(clusters)} corridor(s). Measured in-sample inclusion: {total_inside}/{n} ({100.0 * total_inside / n:.1f}%). "
                    "Conditional on surviving components; NOT a calibrated real-world probability."
                    if not is_illus
                    else f"Illustrative dispersion envelope only (effective sample size {n} < 24 threshold for percentage containment)."
                ),
                geojson_geometry=geom,
            )
        )

    return contours, crosses_any, len(clusters), lat_rng, lon_rng, pts_out
