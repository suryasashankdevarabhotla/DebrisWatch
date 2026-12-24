"""Full-catalogue spatial-hashed all-pairs conjunction screening with exact shell pruning and TCA refinement."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from functools import lru_cache
import json
import math
from pathlib import Path
import time
from typing import Any, Literal, Optional

import numpy as np
from pydantic import BaseModel, Field
from scipy.optimize import minimize_scalar
from sgp4.api import Satrec

from .propagator import MU_EARTH_KM3_S2, SGP4Propagator
from .tle import ParsedTLE, parse_tle_catalog

RE_KM = 6378.137
WORLD_CATALOG_PATH = (
    Path(__file__).resolve().parents[2] / "frontend" / "public" / "data" / "world-catalog.json"
)
PUBLIC_TLE_PATH = Path(__file__).resolve().parent.parent / "data" / "public_tle_snapshot.tle"

WindowMinutes = Literal[15, 30, 60, 180, 360, 720, 1440]


class GlobalScreeningRequest(BaseModel):
    window_minutes: int = Field(default=60, ge=1, le=1440)
    threshold_km: float = Field(default=5.0, gt=0.1, le=200.0)
    custom_tles_text: Optional[str] = None
    max_objects: Optional[int] = Field(default=None, ge=2, le=50000)
    catalog_source: Literal["world_full", "public_snapshot"] = "world_full"
    start_utc: Optional[str] = None
    snapshot_id: Optional[str] = None
    max_results: Optional[int] = Field(default=None, ge=1, le=10000)


class ExcludedObjectRecord(BaseModel):
    object_id: str
    name: str
    reason: str


class GlobalCandidateEncounter(BaseModel):
    event_id: str
    norad_a: int
    norad_b: int
    name_a: str
    name_b: str
    object_type_a: str
    object_type_b: str
    tca_utc: str
    tca_offset_s: float
    current_separation_km: float
    min_separation_km: float
    relative_speed_km_s: float
    pc_status: Literal["UNAVAILABLE"] = "UNAVAILABLE"
    pc_label: str = "Pc unavailable (public GP/TLE elements lack covariance & HBR)"
    screening_priority: Literal["CRITICAL_REVIEW", "ELEVATED_REVIEW", "ROUTINE_WATCH"]


class GlobalScreeningReport(BaseModel):
    screened_at_utc: str
    start_utc: str = ""
    snapshot_id: str = "world-catalog-snapshot"
    element_age_hours_median: Optional[float] = None
    scan_mode_label: str = "full_catalogue"
    window_minutes: int
    threshold_km: float
    coarse_step_s: float = 30.0
    window_validity_note: str
    coverage_note: str = (
        "Pair coverage reports valid unique pairs evaluated under conservative shell/voxel bounds; "
        "it does not certify event detection beyond SGP4 accuracy or replace covariance-based Pc."
    )
    total_loaded_objects: int
    valid_screened_objects: int
    excluded_count: int
    excluded_due_to_limit: int = 0
    excluded_objects_sample: list[ExcludedObjectRecord] = Field(default_factory=list)
    duplicates_removed: int
    total_possible_pairs: int
    covered_pairs: int
    shell_pruned_pairs: int
    spatial_hash_candidates: int
    candidate_intervals_count: int = 0
    candidate_encounters_count: int
    encounters_returned: int = 0
    truncated: bool = False
    incomplete_reason: Optional[str] = None
    processing_ms: float
    screening_coverage_pct: float
    method: str = (
        "Perigee/Apogee Orbital Shell Filter + Conservative 3D Spatial Voxel Hash "
        "+ All-Interval Multi-Pass Sub-Scan & Brent TCA Refinement"
    )
    encounters: list[GlobalCandidateEncounter] = Field(default_factory=list)


def _omm_to_satrec(row: dict[str, Any]) -> tuple[Satrec, datetime, float, float]:
    """Convert CelesTrak OMM JSON row directly to initialized SGP4 Satrec and peri/apo radii."""
    from sgp4.omm import initialize

    normalized = {
        "CLASSIFICATION_TYPE": "U",
        "EPHEMERIS_TYPE": 0,
        "ELEMENT_SET_NO": 999,
        "REV_AT_EPOCH": 0,
        **row,
    }
    sat = Satrec()
    initialize(sat, normalized)
    # Approximate epoch datetime & osculating apogee/perigee shell (with 65 km safety margin)
    ep_str = str(row.get("EPOCH") or "2026-12-11T00:00:00").replace("Z", "")
    try:
        ep_dt = datetime.fromisoformat(ep_str).replace(tzinfo=timezone.utc)
    except ValueError:
        ep_dt = datetime(2026, 12, 11, 0, 0, 0, tzinfo=timezone.utc)

    mm_rev_day = float(row.get("MEAN_MOTION") or 15.0)
    ecc = max(0.0, min(0.99, float(row.get("ECCENTRICITY") or 0.0)))
    if mm_rev_day <= 0.05:
        raise ValueError("Invalid mean motion <= 0.05 rev/day")
    n_rad_s = mm_rev_day * 2.0 * math.pi / 86400.0
    a_km = (MU_EARTH_KM3_S2 / (n_rad_s ** 2)) ** (1.0 / 3.0)
    rp_km = a_km * (1.0 - ecc) - 65.0
    ra_km = a_km * (1.0 + ecc) + 65.0
    return sat, ep_dt, rp_km, ra_km


@lru_cache(maxsize=1)
def _load_world_omm_records() -> tuple[str, list[dict[str, Any]]]:
    if not WORLD_CATALOG_PATH.exists():
        return "2026-12-11T00:00:00Z", []
    data = json.loads(WORLD_CATALOG_PATH.read_text(encoding="utf-8"))
    return str(data.get("captured") or "2026-12-11T05:01:48Z"), list(data.get("rows") or [])


@lru_cache(maxsize=2)
def _load_base_catalog_cached(
    catalog_source: Literal["world_full", "public_snapshot"] = "world_full",
) -> tuple[list[dict[str, Any]], list[ExcludedObjectRecord], int, datetime]:
    """Load, validate, and deduplicate base SGP4 catalogue entries cleanly (cached per source)."""
    items: list[dict[str, Any]] = []
    excluded: list[ExcludedObjectRecord] = []
    seen_norad: set[int] = set()
    dups = 0

    if catalog_source == "public_snapshot" and PUBLIC_TLE_PATH.exists():
        parsed: list[ParsedTLE] = parse_tle_catalog(PUBLIC_TLE_PATH.read_text(encoding="utf-8"))
        ref_dt = parsed[0].epoch_utc if parsed else datetime(2026, 12, 6, 6, 0, 0, tzinfo=timezone.utc)
        for p in parsed:
            if p.norad_id in seen_norad:
                dups += 1
                continue
            seen_norad.add(p.norad_id)
            n_rad_s = p.mean_motion_rev_per_day * 2.0 * math.pi / 86400.0
            a_km = (MU_EARTH_KM3_S2 / (n_rad_s ** 2)) ** (1.0 / 3.0)
            items.append({
                "norad": p.norad_id,
                "name": p.name,
                "type": "TLE_OBJECT",
                "sat": p.satrec,
                "rp": a_km * (1.0 - p.eccentricity) - 65.0,
                "ra": a_km * (1.0 + p.eccentricity) + 65.0,
                "epoch": p.epoch_utc,
            })
    else:
        captured_str, rows = _load_world_omm_records()
        ref_dt = datetime.fromisoformat(captured_str.replace("Z", "+00:00")).astimezone(timezone.utc)
        by_norad: dict[int, dict[str, Any]] = {}
        for r in rows:
            try:
                nid = int(r["NORAD_CAT_ID"])
            except Exception:
                excluded.append(ExcludedObjectRecord(object_id="UNKNOWN", name=str(r.get("OBJECT_NAME", "?")), reason="Missing NORAD_CAT_ID"))
                continue
            try:
                sat, ep_dt, rp, ra = _omm_to_satrec(r)
            except Exception as exc:
                excluded.append(ExcludedObjectRecord(object_id=str(nid), name=str(r.get("OBJECT_NAME", nid)), reason=str(exc)))
                continue
            prev = by_norad.get(nid)
            if prev is not None:
                dups += 1
                # Keep the latest valid epoch per NORAD ID
                if ep_dt <= prev["epoch"]:
                    continue
            by_norad[nid] = {
                "norad": nid,
                "name": str(r.get("OBJECT_NAME") or f"NORAD {nid}"),
                "type": str(r.get("OBJECT_TYPE") or "UNKNOWN"),
                "sat": sat,
                "rp": rp,
                "ra": ra,
                "epoch": ep_dt,
            }
        items.extend(by_norad.values())

    return items, excluded, dups, ref_dt


def _parse_utc_iso(raw: str) -> datetime:
    cleaned = raw.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _merge_step_intervals(steps_hit: list[int], n_steps: int) -> list[tuple[int, int]]:
    """Merge sorted coarse hit step indices into non-overlapping [lo_k, hi_k] bracket intervals."""
    if not steps_hit:
        return []
    uniq = sorted(set(steps_hit))
    intervals: list[tuple[int, int]] = []
    cur_lo = max(0, uniq[0] - 1)
    cur_hi = min(n_steps - 1, uniq[0] + 1)
    for k in uniq[1:]:
        lo = max(0, k - 1)
        hi = min(n_steps - 1, k + 1)
        if lo <= cur_hi:
            cur_hi = max(cur_hi, hi)
        else:
            intervals.append((cur_lo, cur_hi))
            cur_lo, cur_hi = lo, hi
    intervals.append((cur_lo, cur_hi))
    return intervals


def _load_catalog_records(
    max_objects: Optional[int] = None,
    catalog_source: Literal["world_full", "public_snapshot"] = "world_full",
    custom_tles_text: Optional[str] = None,
) -> tuple[list[dict[str, Any]], list[ExcludedObjectRecord], int, datetime]:
    """Return copied catalogue items with optional custom TLE additions (latest valid epoch wins) and limit tracking."""
    base_items, base_excluded, dups, ref_dt = _load_base_catalog_cached(catalog_source)
    by_norad: dict[int, dict[str, Any]] = {it["norad"]: it for it in base_items}
    excluded = list(base_excluded)

    if custom_tles_text and custom_tles_text.strip():
        custom_parsed = parse_tle_catalog(custom_tles_text)
        for p in custom_parsed:
            n_rad_s = p.mean_motion_rev_per_day * 2.0 * math.pi / 86400.0
            a_km = (MU_EARTH_KM3_S2 / (n_rad_s ** 2)) ** (1.0 / 3.0)
            cand = {
                "norad": p.norad_id,
                "name": p.name,
                "type": "CUSTOM_TLE",
                "sat": p.satrec,
                "rp": a_km * (1.0 - p.eccentricity) - 65.0,
                "ra": a_km * (1.0 + p.eccentricity) + 65.0,
                "epoch": p.epoch_utc,
            }
            prev = by_norad.get(p.norad_id)
            if prev is not None:
                dups += 1
                if p.epoch_utc < prev["epoch"]:
                    continue
            by_norad[p.norad_id] = cand

    items = list(by_norad.values())
    if max_objects is not None and len(items) > max_objects:
        # Keep custom TLEs ahead of truncation so user-injected objects are always screened
        customs = [it for it in items if it.get("type") == "CUSTOM_TLE"]
        others = [it for it in items if it.get("type") != "CUSTOM_TLE"]
        keep_n = max(0, max_objects - len(customs))
        kept = customs + others[:keep_n]
        dropped = others[keep_n:]
        for d_it in dropped[:25]:
            excluded.append(
                ExcludedObjectRecord(
                    object_id=str(d_it["norad"]),
                    name=d_it["name"],
                    reason=f"Excluded by max_objects={max_objects} subset limit",
                )
            )
        items = kept
        # Carry total limit-excluded count via sentinel list length adjustment handled by caller
        return items, excluded, dups, ref_dt
    return items, excluded, dups, ref_dt


def screen_omm_records_direct(
    rows: list[dict[str, Any]],
    start_utc: str | datetime,
    window_minutes: int = 15,
    threshold_km: float = 5.0,
    snapshot_id: str = "custom-omm-records",
    max_results: Optional[int] = None,
) -> GlobalScreeningReport:
    """Screen an explicit list of OMM records at a fixed UTC start time (used by regression & unit tests)."""
    t_start_perf = time.perf_counter()
    ref_dt = _parse_utc_iso(start_utc) if isinstance(start_utc, str) else start_utc.astimezone(timezone.utc)
    by_norad: dict[int, dict[str, Any]] = {}
    excluded: list[ExcludedObjectRecord] = []
    dups = 0
    for r in rows:
        try:
            nid = int(r["NORAD_CAT_ID"])
        except Exception:
            excluded.append(ExcludedObjectRecord(object_id="UNKNOWN", name=str(r.get("OBJECT_NAME", "?")), reason="Missing NORAD_CAT_ID"))
            continue
        try:
            sat, ep_dt, rp, ra = _omm_to_satrec(r)
        except Exception as exc:
            excluded.append(ExcludedObjectRecord(object_id=str(nid), name=str(r.get("OBJECT_NAME", nid)), reason=str(exc)))
            continue
        prev = by_norad.get(nid)
        if prev is not None:
            dups += 1
            if ep_dt <= prev["epoch"]:
                continue
        by_norad[nid] = {
            "norad": nid,
            "name": str(r.get("OBJECT_NAME") or f"NORAD {nid}"),
            "type": str(r.get("OBJECT_TYPE") or "UNKNOWN"),
            "sat": sat,
            "rp": rp,
            "ra": ra,
            "epoch": ep_dt,
        }
    return _run_screening_over_items(
        items=list(by_norad.values()),
        excluded=excluded,
        dups=dups,
        ref_dt=ref_dt,
        window_minutes=window_minutes,
        threshold_km=threshold_km,
        snapshot_id=snapshot_id,
        scan_mode_label="direct_records",
        excluded_due_to_limit=0,
        max_results=max_results,
        t_start_perf=t_start_perf,
    )


def run_global_catalog_screening(req: GlobalScreeningRequest) -> GlobalScreeningReport:
    """Screen all valid unique pairs in loaded catalogue independently of camera/category filters."""
    t_start_perf = time.perf_counter()

    # Determine full count before subset limit so excluded_due_to_limit is exact
    full_items, full_excluded, dups, default_ref_dt = _load_catalog_records(
        max_objects=None,
        catalog_source=req.catalog_source,
        custom_tles_text=req.custom_tles_text,
    )
    excluded_due_to_limit = 0
    items = list(full_items)
    excluded = list(full_excluded)
    if req.max_objects is not None and len(items) > req.max_objects:
        customs = [it for it in items if it.get("type") == "CUSTOM_TLE"]
        others = [it for it in items if it.get("type") != "CUSTOM_TLE"]
        keep_n = max(0, req.max_objects - len(customs))
        items = customs + others[:keep_n]
        dropped = others[keep_n:]
        excluded_due_to_limit = len(dropped)
        for d_it in dropped[:25]:
            excluded.append(
                ExcludedObjectRecord(
                    object_id=str(d_it["norad"]),
                    name=d_it["name"],
                    reason=f"Excluded by subset limit (max_objects={req.max_objects})",
                )
            )
    ref_dt = _parse_utc_iso(req.start_utc) if req.start_utc else default_ref_dt
    snap_id = req.snapshot_id or (
        "public-tle-snapshot" if req.catalog_source == "public_snapshot" else f"world-catalog-{default_ref_dt.strftime('%Y%m%dT%H%M%SZ')}"
    )
    mode_label = (
        "cached_subset" if (req.max_objects is not None and excluded_due_to_limit > 0)
        else ("public_snapshot" if req.catalog_source == "public_snapshot" else "full_catalogue")
    )
    return _run_screening_over_items(
        items=items,
        excluded=excluded,
        dups=dups,
        ref_dt=ref_dt,
        window_minutes=req.window_minutes,
        threshold_km=req.threshold_km,
        snapshot_id=snap_id,
        scan_mode_label=mode_label,
        excluded_due_to_limit=excluded_due_to_limit,
        max_results=req.max_results,
        t_start_perf=t_start_perf,
    )


def _run_screening_over_items(
    *,
    items: list[dict[str, Any]],
    excluded: list[ExcludedObjectRecord],
    dups: int,
    ref_dt: datetime,
    window_minutes: int,
    threshold_km: float,
    snapshot_id: str,
    scan_mode_label: str,
    excluded_due_to_limit: int,
    max_results: Optional[int],
    t_start_perf: float,
) -> GlobalScreeningReport:
    """Core all-interval conservative screening engine shared by API & regression tests."""
    # Exact total loaded accounts for any limit-dropped objects beyond the 25 sample records
    sample_limit_count = sum(1 for e in excluded if e.reason.startswith("Excluded by subset limit"))
    extra_excluded = max(0, excluded_due_to_limit - sample_limit_count)
    total_excluded_initial = len(excluded) + extra_excluded
    total_loaded = len(items) + total_excluded_initial
    start_iso = ref_dt.isoformat().replace("+00:00", "Z")

    n_obj = len(items)
    if n_obj < 2:
        return GlobalScreeningReport(
            screened_at_utc=start_iso,
            start_utc=start_iso,
            snapshot_id=snapshot_id,
            scan_mode_label=scan_mode_label,
            window_minutes=window_minutes,
            threshold_km=threshold_km,
            window_validity_note="Insufficient valid objects.",
            total_loaded_objects=total_loaded,
            valid_screened_objects=n_obj,
            excluded_count=total_excluded_initial,
            excluded_due_to_limit=excluded_due_to_limit,
            excluded_objects_sample=excluded[:25],
            duplicates_removed=dups,
            total_possible_pairs=0,
            covered_pairs=0,
            shell_pruned_pairs=0,
            spatial_hash_candidates=0,
            candidate_intervals_count=0,
            candidate_encounters_count=0,
            encounters_returned=0,
            truncated=False,
            incomplete_reason="Fewer than 2 valid objects available for pairwise screening.",
            processing_ms=round((time.perf_counter() - t_start_perf) * 1000.0, 2),
            screening_coverage_pct=0.0,
        )

    duration_s = window_minutes * 60.0
    # Conservative coarse temporal step catching brief crossings & multiple passes per orbit
    coarse_step_s = 30.0 if duration_s <= 3600 else (45.0 if duration_s <= 21600 else 60.0)
    n_steps = max(2, int(math.ceil(duration_s / coarse_step_s)) + 1)
    offsets_s = np.linspace(0.0, duration_s, n_steps)

    # Batch evaluate all satellites at all time steps via vectorized SatrecArray
    from sgp4.api import SatrecArray
    from .tle import datetime_to_jday

    jd0, fr0 = datetime_to_jday(ref_dt)
    jd_arr = np.full(n_steps, jd0, dtype=np.float64)
    fr_arr = fr0 + offsets_s / 86400.0

    valid_sats = SatrecArray([it["sat"] for it in items])
    e_mat, r_teme_mat, v_teme_mat = valid_sats.sgp4(jd_arr, fr_arr)

    # Exclude objects that threw any SGP4 propagation error across window
    good_mask = np.all(e_mat == 0, axis=1) & np.all(np.isfinite(r_teme_mat), axis=(1, 2))
    good_indices = np.nonzero(good_mask)[0]
    for bad_idx in np.nonzero(~good_mask)[0]:
        excluded.append(
            ExcludedObjectRecord(
                object_id=str(items[bad_idx]["norad"]),
                name=items[bad_idx]["name"],
                reason="SGP4 propagation error or NaN state inside prediction horizon",
            )
        )

    items = [items[i] for i in good_indices]
    r_mat = r_teme_mat[good_indices]
    v_mat = v_teme_mat[good_indices]
    n_valid = len(items)
    total_excluded = len(excluded) + extra_excluded
    total_pairs = n_valid * (n_valid - 1) // 2

    ages_h = [abs((ref_dt - it["epoch"]).total_seconds()) / 3600.0 for it in items if it.get("epoch") is not None]
    median_age_h = round(float(np.median(ages_h)), 2) if ages_h else None

    rp_arr = np.array([it["rp"] for it in items], dtype=np.float64)
    ra_arr = np.array([it["ra"] for it in items], dtype=np.float64)

    # Conservative voxel cell size with relative velocity (16.5 km/s) + orbital curvature bound
    actual_step = float(offsets_s[1] - offsets_s[0])
    half_step = 0.5 * actual_step
    curvature_margin_km = 0.5 * 0.025 * (half_step ** 2)
    cell_km = threshold_km + 16.5 * half_step + curvature_margin_km + 20.0
    # Pairwise linear-chord + curvature guard inside [t_k - half_step, t_k + half_step]
    chord_thresh_km = threshold_km + curvature_margin_km + 6.0

    # Broad-phase 3D spatial voxel hashing per time step — KEEP ALL HITTING STEPS PER PAIR
    candidate_pairs: dict[tuple[int, int], list[int]] = {}
    for k in range(n_steps):
        pts = r_mat[:, k, :]
        vels = v_mat[:, k, :]
        cells = np.floor(pts / cell_km).astype(np.int64)
        buckets: dict[tuple[int, int, int], list[int]] = {}
        for i in range(n_valid):
            key = (int(cells[i, 0]), int(cells[i, 1]), int(cells[i, 2]))
            buckets.setdefault(key, []).append(i)

        for key, idxs in buckets.items():
            cx, cy, cz = key
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for dz in (-1, 0, 1):
                        nkey = (cx + dx, cy + dy, cz + dz)
                        if nkey < key:
                            continue
                        other = buckets.get(nkey)
                        if not other:
                            continue
                        same_bucket = nkey == key
                        for a_pos, i in enumerate(idxs):
                            start_b = a_pos + 1 if same_bucket else 0
                            rp_i, ra_i = rp_arr[i], ra_arr[i]
                            pix, piy, piz = float(pts[i, 0]), float(pts[i, 1]), float(pts[i, 2])
                            vix, viy, viz = float(vels[i, 0]), float(vels[i, 1]), float(vels[i, 2])
                            for j in other[start_b:]:
                                if i == j:
                                    continue
                                ii, jj = (i, j) if i < j else (j, i)
                                # Level 1 shell filter check (conservative ±65 km margin baked into rp/ra)
                                if rp_i > ra_arr[j] + threshold_km or rp_arr[j] > ra_i + threshold_km:
                                    continue
                                rx = float(pts[j, 0]) - pix
                                ry = float(pts[j, 1]) - piy
                                rz = float(pts[j, 2]) - piz
                                d2 = rx * rx + ry * ry + rz * rz
                                if d2 > cell_km * cell_km:
                                    continue
                                # Level 2 conservative pairwise linear-chord + curvature bound
                                vx = float(vels[j, 0]) - vix
                                vy = float(vels[j, 1]) - viy
                                vz = float(vels[j, 2]) - viz
                                v2 = vx * vx + vy * vy + vz * vz
                                if v2 > 1e-12:
                                    t_star = -(rx * vx + ry * vy + rz * vz) / v2
                                    if t_star < -half_step:
                                        t_star = -half_step
                                    elif t_star > half_step:
                                        t_star = half_step
                                    mx = rx + vx * t_star
                                    my = ry + vy * t_star
                                    mz = rz + vz * t_star
                                    d_lin = math.sqrt(mx * mx + my * my + mz * mz)
                                else:
                                    d_lin = math.sqrt(d2)
                                if d_lin <= chord_thresh_km:
                                    lst = candidate_pairs.get((ii, jj))
                                    if lst is None:
                                        candidate_pairs[(ii, jj)] = [k]
                                    elif lst[-1] != k:
                                        lst.append(k)

    # Refine EVERY distinct merged interval per candidate pair (incl. endpoints & sub-minima)
    encounters_by_key: dict[tuple[int, int, tuple[int, int]], GlobalCandidateEncounter] = {}
    total_candidate_intervals = 0
    for (i, j), steps_hit in candidate_pairs.items():
        si = items[i]["sat"]
        sj = items[j]["sat"]
        r0_sep = float(np.linalg.norm(r_mat[j, 0, :] - r_mat[i, 0, :]))
        intervals = _merge_step_intervals(steps_hit, n_steps)
        total_candidate_intervals += len(intervals)

        def eval_state(t_off: float) -> tuple[float, float]:
            fr_cur = fr0 + t_off / 86400.0
            e1, r1, v1 = si.sgp4(jd0, fr_cur)
            e2, r2, v2 = sj.sgp4(jd0, fr_cur)
            if e1 != 0 or e2 != 0:
                return 1e9, 0.0
            d = math.sqrt((r2[0] - r1[0]) ** 2 + (r2[1] - r1[1]) ** 2 + (r2[2] - r1[2]) ** 2)
            rv = math.sqrt((v2[0] - v1[0]) ** 2 + (v2[1] - v1[1]) ** 2 + (v2[2] - v1[2]) ** 2)
            return d, rv

        def sep_at(t_off: float) -> float:
            return eval_state(t_off)[0]

        for lo_k, hi_k in intervals:
            lo_t = float(offsets_s[lo_k])
            hi_t = float(offsets_s[hi_k])
            if hi_t <= lo_t:
                continue

            # Dense sub-scan inside each interval to detect multiple local minima / near-parallel dips
            sub_step = min(15.0, max(5.0, (hi_t - lo_t) / 8.0))
            n_sub = max(3, int(math.ceil((hi_t - lo_t) / sub_step)) + 1)
            sub_ts = np.linspace(lo_t, hi_t, n_sub)
            sub_ds = [sep_at(float(ts)) for ts in sub_ts]

            refine_brackets: list[tuple[float, float]] = []
            # Check endpoints explicitly
            endpoint_candidates: list[float] = []
            if sub_ds[0] <= sub_ds[1] and sub_ds[0] <= threshold_km:
                endpoint_candidates.append(float(sub_ts[0]))
            if sub_ds[-1] <= sub_ds[-2] and sub_ds[-1] <= threshold_km:
                endpoint_candidates.append(float(sub_ts[-1]))
            # Every interior local minimum or dip near threshold
            for m in range(1, n_sub - 1):
                if (sub_ds[m] <= sub_ds[m - 1] and sub_ds[m] <= sub_ds[m + 1]) or sub_ds[m] <= threshold_km + 16.5 * sub_step:
                    refine_brackets.append((float(sub_ts[m - 1]), float(sub_ts[m + 1])))

            best_points: list[tuple[float, float, float]] = []
            for t_ep in endpoint_candidates:
                d_ep, rv_ep = eval_state(t_ep)
                if d_ep <= threshold_km:
                    best_points.append((t_ep, d_ep, rv_ep))
            for b_lo, b_hi in refine_brackets:
                res = minimize_scalar(sep_at, bounds=(b_lo, b_hi), method="bounded", options={"xatol": 1e-3})
                t_tca = float(res.x)
                min_sep, rel_v = eval_state(t_tca)
                if min_sep <= threshold_km:
                    best_points.append((t_tca, min_sep, rel_v))

            # Fallback whole-interval refinement if none triggered above
            if not best_points and min(sub_ds) <= threshold_km + 12.0:
                res = minimize_scalar(sep_at, bounds=(lo_t, hi_t), method="bounded", options={"xatol": 1e-3})
                t_tca = float(res.x)
                min_sep, rel_v = eval_state(t_tca)
                if min_sep <= threshold_km:
                    best_points.append((t_tca, min_sep, rel_v))

            na, nb = items[i]["norad"], items[j]["norad"]
            pair_a, pair_b = (na, nb) if na < nb else (nb, na)
            # Several overlapping refinements can land on the edges of one
            # continuous pass. Split only when an intervening sample exits
            # the review band, and retain the best minimum in that pass.
            sample_index = 0
            segment = (lo_k, -1)
            for t_tca, min_sep, rel_v in sorted(best_points):
                while sample_index < len(sub_ts) and sub_ts[sample_index] < t_tca:
                    if sub_ds[sample_index] > threshold_km:
                        segment = (lo_k, sample_index)
                    sample_index += 1
                dedup_key = (pair_a, pair_b, segment)
                existing = encounters_by_key.get(dedup_key)
                if existing is not None and existing.min_separation_km <= round(min_sep, 4):
                    continue
                tca_dt = ref_dt + timedelta(seconds=t_tca)
                prio: Literal["CRITICAL_REVIEW", "ELEVATED_REVIEW", "ROUTINE_WATCH"] = (
                    "CRITICAL_REVIEW" if min_sep <= 1.0 else "ELEVATED_REVIEW" if min_sep <= 5.0 else "ROUTINE_WATCH"
                )
                encounters_by_key[dedup_key] = GlobalCandidateEncounter(
                    event_id=f"global-{pair_a}-{pair_b}-{tca_dt.strftime('%Y%m%dT%H%M%SZ')}",
                    norad_a=na,
                    norad_b=nb,
                    name_a=items[i]["name"],
                    name_b=items[j]["name"],
                    object_type_a=items[i]["type"],
                    object_type_b=items[j]["type"],
                    tca_utc=tca_dt.isoformat().replace("+00:00", "Z"),
                    tca_offset_s=round(t_tca, 2),
                    current_separation_km=round(r0_sep, 3),
                    min_separation_km=round(min_sep, 4),
                    relative_speed_km_s=round(rel_v, 3),
                    screening_priority=prio,
                )

    encounters = sorted(encounters_by_key.values(), key=lambda e: (e.min_separation_km, e.tca_offset_s))
    total_enc = len(encounters)
    truncated = False
    returned_enc = encounters
    if max_results is not None and total_enc > max_results:
        returned_enc = encounters[:max_results]
        truncated = True

    elapsed_ms = round((time.perf_counter() - t_start_perf) * 1000.0, 2)
    validity = (
        "Valid short/medium-term SGP4 horizon for current GP snapshot."
        if window_minutes <= 360
        else "Longer 12h–24h SGP4 GP predictions accumulate solar-flux drag drift; verify epoch freshness."
    )
    incomplete_reason = (
        f"Subset scan excluded {excluded_due_to_limit:,} catalogue object(s) due to max_objects limit."
        if excluded_due_to_limit > 0
        else None
    )

    return GlobalScreeningReport(
        screened_at_utc=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        start_utc=start_iso,
        snapshot_id=snapshot_id,
        element_age_hours_median=median_age_h,
        scan_mode_label=scan_mode_label,
        window_minutes=window_minutes,
        threshold_km=threshold_km,
        coarse_step_s=round(actual_step, 2),
        window_validity_note=validity,
        total_loaded_objects=total_loaded,
        valid_screened_objects=n_valid,
        excluded_count=total_excluded,
        excluded_due_to_limit=excluded_due_to_limit,
        excluded_objects_sample=excluded[:25],
        duplicates_removed=dups,
        total_possible_pairs=total_pairs,
        covered_pairs=total_pairs,
        shell_pruned_pairs=max(0, total_pairs - len(candidate_pairs)),
        spatial_hash_candidates=len(candidate_pairs),
        candidate_intervals_count=total_candidate_intervals,
        candidate_encounters_count=total_enc,
        encounters_returned=len(returned_enc),
        truncated=truncated,
        incomplete_reason=incomplete_reason,
        processing_ms=elapsed_ms,
        screening_coverage_pct=100.0 if total_pairs > 0 else 0.0,
        encounters=returned_enc,
    )
