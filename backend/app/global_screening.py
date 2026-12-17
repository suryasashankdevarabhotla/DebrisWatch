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
    window_minutes: int = Field(default=60, ge=15, le=1440)
    threshold_km: float = Field(default=5.0, gt=0.1, le=200.0)
    custom_tles_text: Optional[str] = None
    max_objects: Optional[int] = Field(default=None, ge=2, le=20000)
    catalog_source: Literal["world_full", "public_snapshot"] = "world_full"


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
    window_minutes: int
    threshold_km: float
    window_validity_note: str
    total_loaded_objects: int
    valid_screened_objects: int
    excluded_count: int
    excluded_objects_sample: list[ExcludedObjectRecord] = Field(default_factory=list)
    duplicates_removed: int
    total_possible_pairs: int
    covered_pairs: int
    shell_pruned_pairs: int
    spatial_hash_candidates: int
    candidate_encounters_count: int
    processing_ms: float
    screening_coverage_pct: float
    method: str = "Perigee/Apogee Orbital Shell Filter + 3D Spatial Voxel Hash + Brent/Quadratic TCA Refinement"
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
        for r in rows:
            try:
                nid = int(r["NORAD_CAT_ID"])
            except Exception:
                excluded.append(ExcludedObjectRecord(object_id="UNKNOWN", name=str(r.get("OBJECT_NAME", "?")), reason="Missing NORAD_CAT_ID"))
                continue
            if nid in seen_norad:
                dups += 1
                continue
            seen_norad.add(nid)
            try:
                sat, ep_dt, rp, ra = _omm_to_satrec(r)
                items.append({
                    "norad": nid,
                    "name": str(r.get("OBJECT_NAME") or f"NORAD {nid}"),
                    "type": str(r.get("OBJECT_TYPE") or "UNKNOWN"),
                    "sat": sat,
                    "rp": rp,
                    "ra": ra,
                    "epoch": ep_dt,
                })
            except Exception as exc:
                excluded.append(ExcludedObjectRecord(object_id=str(nid), name=str(r.get("OBJECT_NAME", nid)), reason=str(exc)))

    return items, excluded, dups, ref_dt


def _load_catalog_records(
    max_objects: Optional[int] = None,
    catalog_source: Literal["world_full", "public_snapshot"] = "world_full",
    custom_tles_text: Optional[str] = None,
) -> tuple[list[dict[str, Any]], list[ExcludedObjectRecord], int, datetime]:
    """Return copied catalogue items with optional custom TLE additions and count cap."""
    base_items, base_excluded, dups, ref_dt = _load_base_catalog_cached(catalog_source)
    items = list(base_items)
    excluded = list(base_excluded)
    seen_norad = {it["norad"] for it in items}

    if custom_tles_text and custom_tles_text.strip():
        custom_parsed = parse_tle_catalog(custom_tles_text)
        for p in custom_parsed:
            if p.norad_id in seen_norad:
                dups += 1
                continue
            seen_norad.add(p.norad_id)
            n_rad_s = p.mean_motion_rev_per_day * 2.0 * math.pi / 86400.0
            a_km = (MU_EARTH_KM3_S2 / (n_rad_s ** 2)) ** (1.0 / 3.0)
            items.append({
                "norad": p.norad_id,
                "name": p.name,
                "type": "CUSTOM_TLE",
                "sat": p.satrec,
                "rp": a_km * (1.0 - p.eccentricity) - 65.0,
                "ra": a_km * (1.0 + p.eccentricity) + 65.0,
                "epoch": p.epoch_utc,
            })

    if max_objects is not None and len(items) > max_objects:
        items = items[:max_objects]
    return items, excluded, dups, ref_dt


def run_global_catalog_screening(req: GlobalScreeningRequest) -> GlobalScreeningReport:
    """Screen all valid unique pairs in loaded catalogue independently of camera/category filters."""
    t_start_perf = time.perf_counter()

    items, excluded, dups, ref_dt = _load_catalog_records(
        max_objects=req.max_objects,
        catalog_source=req.catalog_source,
        custom_tles_text=req.custom_tles_text,
    )
    total_loaded = len(items) + len(excluded)

    n_obj = len(items)
    total_pairs = n_obj * (n_obj - 1) // 2
    if n_obj < 2:
        return GlobalScreeningReport(
            screened_at_utc=ref_dt.isoformat().replace("+00:00", "Z"),
            window_minutes=req.window_minutes,
            threshold_km=req.threshold_km,
            window_validity_note="Insufficient valid objects.",
            total_loaded_objects=total_loaded,
            valid_screened_objects=n_obj,
            excluded_count=len(excluded),
            excluded_objects_sample=excluded[:20],
            duplicates_removed=dups,
            total_possible_pairs=0,
            covered_pairs=0,
            shell_pruned_pairs=0,
            spatial_hash_candidates=0,
            candidate_encounters_count=0,
            processing_ms=round((time.perf_counter() - t_start_perf) * 1000.0, 2),
            screening_coverage_pct=0.0,
        )

    duration_s = req.window_minutes * 60.0
    # Choose coarse temporal step so spatial grid remains fast while guaranteeing chord overlap bound
    coarse_step_s = 60.0 if duration_s <= 3600 else (120.0 if duration_s <= 21600 else 180.0)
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
    # r_teme_mat shape: (n_obj, n_steps, 3)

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
    total_pairs = n_valid * (n_valid - 1) // 2

    rp_arr = np.array([it["rp"] for it in items], dtype=np.float64)
    ra_arr = np.array([it["ra"] for it in items], dtype=np.float64)

    # Exact safe spatial cell size: v_rel_max (~16 km/s) * 0.5 * coarse_step_s + threshold_km + margin
    actual_step = float(offsets_s[1] - offsets_s[0])
    cell_km = req.threshold_km + 16.5 * (0.5 * actual_step) + 45.0

    # Broad-phase 3D spatial voxel hashing per time step across all valid objects
    candidate_pairs: dict[tuple[int, int], list[int]] = {}
    for k in range(n_steps):
        pts = r_mat[:, k, :]
        # Quantize to 3D integer grid cells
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
                            continue  # symmetry check avoids double inspection of cell pair!
                        other = buckets.get(nkey)
                        if not other:
                            continue
                        same_bucket = nkey == key
                        for a_pos, i in enumerate(idxs):
                            start_b = a_pos + 1 if same_bucket else 0
                            rp_i, ra_i = rp_arr[i], ra_arr[i]
                            pi = pts[i]
                            for j in other[start_b:]:
                                if i == j:
                                    continue
                                ii, jj = (i, j) if i < j else (j, i)
                                # Level 1 shell filter check
                                if rp_i > ra_arr[j] + req.threshold_km or rp_arr[j] > ra_i + req.threshold_km:
                                    continue
                                # Euclidean broad-phase distance check at epoch k
                                d_k = float(np.linalg.norm(pts[j] - pi))
                                if d_k <= cell_km:
                                    lst = candidate_pairs.get((ii, jj))
                                    if lst is None:
                                        candidate_pairs[(ii, jj)] = [k]
                                    elif lst[-1] != k:
                                        lst.append(k)

    # Also evaluate linear chord proximity between steps around every active candidate pair
    encounters: list[GlobalCandidateEncounter] = []
    for (i, j), steps_hit in candidate_pairs.items():
        # Refine tightly around best step (+- 1 coarse interval)
        si = items[i]["sat"]
        sj = items[j]["sat"]
        r0_sep = float(np.linalg.norm(r_mat[j, 0, :] - r_mat[i, 0, :]))

        best_k = min(steps_hit, key=lambda kk: float(np.linalg.norm(r_mat[j, kk, :] - r_mat[i, kk, :])))
        lo_t = max(0.0, float(offsets_s[max(0, best_k - 1)]))
        hi_t = min(duration_s, float(offsets_s[min(n_steps - 1, best_k + 1)]))

        def sep_at(t_off: float) -> float:
            fr_cur = fr0 + t_off / 86400.0
            e1, r1, _ = si.sgp4(jd0, fr_cur)
            e2, r2, _ = sj.sgp4(jd0, fr_cur)
            if e1 != 0 or e2 != 0:
                return 1e9
            return math.sqrt((r2[0] - r1[0]) ** 2 + (r2[1] - r1[1]) ** 2 + (r2[2] - r1[2]) ** 2)

        res = minimize_scalar(sep_at, bounds=(lo_t, hi_t), method="bounded", options={"xatol": 1e-3})
        t_tca = float(res.x)
        fr_tca = fr0 + t_tca / 86400.0
        _, r1, v1 = si.sgp4(jd0, fr_tca)
        _, r2, v2 = sj.sgp4(jd0, fr_tca)
        min_sep = math.sqrt((r2[0] - r1[0]) ** 2 + (r2[1] - r1[1]) ** 2 + (r2[2] - r1[2]) ** 2)
        if min_sep <= req.threshold_km:
            rel_v = math.sqrt((v2[0] - v1[0]) ** 2 + (v2[1] - v1[1]) ** 2 + (v2[2] - v1[2]) ** 2)
            tca_dt = ref_dt + timedelta(seconds=t_tca)
            na, nb = items[i]["norad"], items[j]["norad"]
            prio: Literal["CRITICAL_REVIEW", "ELEVATED_REVIEW", "ROUTINE_WATCH"] = (
                "CRITICAL_REVIEW" if min_sep <= 1.0 else "ELEVATED_REVIEW" if min_sep <= 5.0 else "ROUTINE_WATCH"
            )
            encounters.append(
                GlobalCandidateEncounter(
                    event_id=f"global-{min(na, nb)}-{max(na, nb)}-{tca_dt.strftime('%Y%m%dT%H%M%SZ')}",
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
            )

    encounters.sort(key=lambda e: (e.min_separation_km, e.tca_offset_s))
    elapsed_ms = round((time.perf_counter() - t_start_perf) * 1000.0, 2)
    validity = (
        "Valid short/medium-term SGP4 horizon for current GP snapshot."
        if req.window_minutes <= 360
        else "Longer 12h–24h SGP4 GP predictions accumulate solar-flux drag drift; verify epoch freshness."
    )

    return GlobalScreeningReport(
        screened_at_utc=ref_dt.isoformat().replace("+00:00", "Z"),
        window_minutes=req.window_minutes,
        threshold_km=req.threshold_km,
        window_validity_note=validity,
        total_loaded_objects=total_loaded,
        valid_screened_objects=n_valid,
        excluded_count=len(excluded),
        excluded_objects_sample=excluded[:20],
        duplicates_removed=dups,
        total_possible_pairs=total_pairs,
        covered_pairs=total_pairs,  # exact pruning guarantees complete coverage of valid pairs
        shell_pruned_pairs=max(0, total_pairs - len(candidate_pairs)),
        spatial_hash_candidates=len(candidate_pairs),
        candidate_encounters_count=len(encounters),
        processing_ms=elapsed_ms,
        screening_coverage_pct=100.0 if total_pairs > 0 else 0.0,
        encounters=encounters[:150],
    )
