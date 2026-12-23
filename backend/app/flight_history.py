"""Rocket launch trajectory screening, historical orbital/re-entry replays, OceanMarks, and offline Master Demo bundle."""

from __future__ import annotations

import csv
from datetime import datetime, timedelta, timezone
import io
import json
import math
from typing import Any, Literal, Optional

import numpy as np
from pydantic import BaseModel, Field
from sgp4.api import jday

from .global_screening import RE_KM, _load_catalog_records
from .reentry.presets import build_coastal_exercise_request

FlightState = Literal[
    "Scheduled launch",
    "Planned trajectory",
    "Observed flight",
    "Orbital insertion",
    "Published orbital elements",
    "Tracking unavailable",
]


class TrajectoryPointInput(BaseModel):
    t_offset_s: float = Field(ge=0.0, le=86400.0)
    r_eci_km: list[float] = Field(min_length=3, max_length=3)


class AscentScreenRequest(BaseModel):
    mission_name: str = "Authorised Local Trajectory"
    reference_epoch_utc: str
    flight_state: FlightState = "Planned trajectory"
    timing_offset_s: float = Field(default=0.0, ge=-3600.0, le=3600.0)
    threshold_km: float = Field(default=25.0, gt=0.1, le=500.0)
    max_catalog_objects: int = Field(default=400, ge=10, le=5000)
    points: list[TrajectoryPointInput] = Field(default_factory=list)
    raw_text: Optional[str] = None
    is_fictional_exercise: bool = True


class AscentClosePass(BaseModel):
    norad_id: int
    object_name: str
    t_offset_s: float
    timestamp_utc: str
    miss_distance_km: float
    threshold_km: float
    within_review_band: bool


class AscentScreenResponse(BaseModel):
    mission_name: str
    flight_state: FlightState
    is_fictional_exercise: bool
    timing_offset_s: float
    reference_epoch_utc: str
    catalog_objects_checked: int
    trajectory_points_checked: int
    min_miss_distance_km: Optional[float]
    closest_object_name: Optional[str]
    closest_norad_id: Optional[int]
    closest_approach_utc: Optional[str]
    flagged_passes: list[AscentClosePass] = Field(default_factory=list)
    clearance_notice: str = (
        "Educational screening only. Never provides launch authorization, flight clearance, or real vehicle control."
    )
    notes: list[str] = Field(default_factory=list)


def _parse_utc(raw: str) -> datetime:
    t = raw.strip()
    if t.endswith("Z"):
        t = t[:-1] + "+00:00"
    dt = datetime.fromisoformat(t)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _latlon_alt_to_eci_approx(lat_deg: float, lon_deg: float, alt_km: float, theta_rad: float = 0.0) -> list[float]:
    r = RE_KM + alt_km
    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg) + theta_rad
    return [
        round(r * math.cos(lat) * math.cos(lon), 4),
        round(r * math.cos(lat) * math.sin(lon), 4),
        round(r * math.sin(lat), 4),
    ]


def parse_ascent_text(raw_text: str, ref_epoch_utc: Optional[str] = None) -> tuple[str, list[TrajectoryPointInput], list[str]]:
    """Parse JSON or CSV local authorised ascent trajectory cleanly."""
    text = raw_text.strip()
    notes: list[str] = []
    if not text:
        raise ValueError("Empty trajectory file.")

    ref_dt = _parse_utc(ref_epoch_utc) if ref_epoch_utc else datetime(2026, 12, 11, 6, 0, 0, tzinfo=timezone.utc)

    if text.startswith("{") or text.startswith("["):
        data = json.loads(text)
        rows = data.get("points", []) if isinstance(data, dict) else data
        if isinstance(data, dict) and data.get("reference_epoch_utc"):
            ref_dt = _parse_utc(str(data["reference_epoch_utc"]))
        pts: list[TrajectoryPointInput] = []
        for idx, row in enumerate(rows):
            if "r_eci_km" in row:
                pts.append(TrajectoryPointInput(t_offset_s=float(row["t_offset_s"]), r_eci_km=row["r_eci_km"]))
            elif {"lat_deg", "lon_deg", "alt_km"}.issubset(row):
                t_off = float(row.get("t_offset_s", idx * 10.0))
                vec = _latlon_alt_to_eci_approx(
                    float(row["lat_deg"]),
                    float(row["lon_deg"]),
                    float(row["alt_km"]),
                    theta_rad=t_off * 7.2921159e-5,
                )
                pts.append(TrajectoryPointInput(t_offset_s=t_off, r_eci_km=vec))
        if not pts:
            raise ValueError("JSON trajectory contained no valid points.")
        notes.append(f"Parsed {len(pts)} JSON trajectory points.")
        return ref_dt.isoformat().replace("+00:00", "Z"), pts, notes

    # CSV fallback: timestamp_utc/t_offset_s + x_km,y_km,z_km OR lat_deg,lon_deg,alt_km
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("Invalid CSV trajectory header.")
    pts_csv: list[TrajectoryPointInput] = []
    for idx, row in enumerate(reader):
        if "t_offset_s" in row and row["t_offset_s"]:
            t_off = float(row["t_offset_s"])
        elif "timestamp_utc" in row and row["timestamp_utc"]:
            dt = _parse_utc(row["timestamp_utc"])
            if idx == 0 and not ref_epoch_utc:
                ref_dt = dt
            t_off = max(0.0, (dt - ref_dt).total_seconds())
        else:
            t_off = idx * 10.0

        if {"x_km", "y_km", "z_km"}.issubset(row):
            vec = [float(row["x_km"]), float(row["y_km"]), float(row["z_km"])]
        elif {"lat_deg", "lon_deg", "alt_km"}.issubset(row):
            vec = _latlon_alt_to_eci_approx(
                float(row["lat_deg"]),
                float(row["lon_deg"]),
                float(row["alt_km"]),
                theta_rad=t_off * 7.2921159e-5,
            )
        else:
            raise ValueError("CSV must contain either (x_km, y_km, z_km) or (lat_deg, lon_deg, alt_km).")
        pts_csv.append(TrajectoryPointInput(t_offset_s=t_off, r_eci_km=vec))
    if not pts_csv:
        raise ValueError("CSV trajectory contained no rows.")
    notes.append(f"Parsed {len(pts_csv)} CSV trajectory points.")
    return ref_dt.isoformat().replace("+00:00", "Z"), pts_csv, notes


def get_launch_manifest() -> dict[str, Any]:
    """Return transparent launch schedule cards without fabricating live vehicle positions."""
    return {
        "schema_version": "1.0.0",
        "policy_notice": (
            "Scheduled launch times NEVER generate live rocket positions. "
            "Positions are marked 'Tracking unavailable' unless an authorised trajectory file is supplied."
        ),
        "upcoming_and_recent_launches": [
            {
                "launch_id": "launch-sriharikota-edu-01",
                "mission_name": "Polar Earth Observation Demo-A (Scheduled Reference)",
                "rocket_name": "PSLV-Class Reference Vehicle",
                "organization": "Civilian Reference Manifest",
                "launch_site": "Satish Dhawan Space Centre (13.7199 N, 80.2304 E)",
                "lat_deg": 13.7199,
                "lon_deg": 80.2304,
                "scheduled_utc": "2026-12-20T09:15:00Z",
                "flight_state": "Scheduled launch",
                "tracking_status": "Tracking unavailable (no authorised live ascent telemetry connected)",
                "published_target_orbit": "520 km SSO, 97.4 deg inclination",
                "matched_norad_id": None,
            },
            {
                "launch_id": "launch-vandenberg-ref-02",
                "mission_name": "Sun-Synchronous Rideshare Ref-02 (Published GP Matched)",
                "rocket_name": "Two-Stage Medium Lift Reference",
                "organization": "Public Orbital Catalogue Reference",
                "launch_site": "Vandenberg SFB SLC-4E (34.6321 N, -120.6106 E)",
                "lat_deg": 34.6321,
                "lon_deg": -120.6106,
                "scheduled_utc": "2026-12-10T14:22:00Z",
                "flight_state": "Published orbital elements",
                "tracking_status": "Published CelesTrak GP element match available post-insertion",
                "published_target_orbit": "535 km LEO, 97.5 deg inclination",
                "matched_norad_id": 25544,  # Matched demo reference against catalogue lookup
            },
            {
                "launch_id": "launch-fictional-timing-sim",
                "mission_name": "DEMO 4 — Fictional Rocket Insertion Proximity Exercise",
                "rocket_name": "Fictional Training Launcher (LV-SIM-04)",
                "organization": "DebrisWatch Educational Sandbox",
                "launch_site": "Equatorial Simulation Pad (13.72 N, 80.23 E)",
                "lat_deg": 13.7199,
                "lon_deg": 80.2304,
                "scheduled_utc": "2026-12-11T05:10:00Z",
                "flight_state": "Planned trajectory",
                "tracking_status": "Authorised synthetic ascent corridor available (+0s / +35s / +90s timing comparison)",
                "published_target_orbit": "415 km crossing insertion",
                "matched_norad_id": 25544,
            },
        ],
    }


def _build_fictional_ascent_points(ref_dt: datetime, offset_s: float = 0.0) -> tuple[list[TrajectoryPointInput], str, int]:
    """Generate a synthetic ascent corridor passing near the first valid low-Earth catalogue satellite."""
    items, _, _, _ = _load_catalog_records(max_objects=200, catalog_source="world_full")
    # Pick a representative LEO object (e.g. ISS or first clean object) at ref_dt + 360s
    target_item = items[0]
    for it in items:
        if it["norad"] == 25544:
            target_item = it
            break

    sat = target_item["sat"]
    t_cross = 360.0  # seconds after planned liftoff when corridor crosses orbital shell
    dt_cross = ref_dt + timedelta(seconds=t_cross)
    jd, fr = jday(dt_cross.year, dt_cross.month, dt_cross.day, dt_cross.hour, dt_cross.minute, dt_cross.second + dt_cross.microsecond / 1e6)
    err, r_tgt, v_tgt = sat.sgp4(jd, fr)
    if err != 0:
        r_tgt = (6780.0, 0.0, 0.0)
        v_tgt = (0.0, 7.66, 0.0)

    r_tgt_arr = np.asarray(r_tgt, dtype=np.float64)
    v_tgt_arr = np.asarray(v_tgt, dtype=np.float64)
    r_hat = r_tgt_arr / max(1e-9, float(np.linalg.norm(r_tgt_arr)))
    t_hat = v_tgt_arr / max(1e-9, float(np.linalg.norm(v_tgt_arr)))
    n_hat = np.cross(r_hat, t_hat)
    n_hat /= max(1e-9, float(np.linalg.norm(n_hat)))

    # At offset_s == 0, upper stage trajectory cuts close (~1.2 km miss) at t_cross;
    # positive launch delay shifts phase along track and opens separation dramatically.
    pts: list[TrajectoryPointInput] = []
    start_r = RE_KM * (0.98 * r_hat - 0.16 * t_hat)
    close_r = r_tgt_arr + 0.85 * r_hat + 0.80 * n_hat
    for t_s in range(0, 541, 30):
        frac = min(1.0, t_s / t_cross)
        if t_s <= t_cross:
            # Smooth gravity turn from pad toward close_r
            w = frac ** 1.35
            pos = (1.0 - w) * start_r + w * close_r
            # Keep outside Earth core visually during ascent lerp
            r_norm = float(np.linalg.norm(pos))
            target_alt = RE_KM + max(0.0, (float(np.linalg.norm(close_r)) - RE_KM) * (frac ** 1.15))
            pos = pos * (target_alt / max(1.0, r_norm))
        else:
            extra_s = float(t_s - t_cross)
            pos = close_r + v_tgt_arr * extra_s * 0.65 + (r_hat * 0.08 * extra_s)
        pts.append(TrajectoryPointInput(t_offset_s=float(t_s), r_eci_km=[round(float(x), 4) for x in pos]))
    return pts, str(target_item["name"]), int(target_item["norad"])


def screen_ascent_trajectory(req: AscentScreenRequest) -> AscentScreenResponse:
    """Screen a supplied or synthetic launch ascent trajectory against loaded public SGP4 objects."""
    notes: list[str] = []
    ref_epoch_utc = req.reference_epoch_utc
    points = list(req.points)

    if req.raw_text:
        ref_epoch_utc, points, p_notes = parse_ascent_text(req.raw_text, req.reference_epoch_utc)
        notes.extend(p_notes)

    ref_dt = _parse_utc(ref_epoch_utc)
    if not points:
        points, target_name, target_norad = _build_fictional_ascent_points(ref_dt, req.timing_offset_s)
        notes.append(
            f"Using built-in fictional ascent exercise targeting shell near {target_name} (NORAD {target_norad})."
        )

    items, _excluded, _dups, _ref = _load_catalog_records(max_objects=req.max_catalog_objects, catalog_source="world_full")
    min_dist: Optional[float] = None
    best_name: Optional[str] = None
    best_norad: Optional[int] = None
    best_utc: Optional[str] = None
    flagged: list[AscentClosePass] = []

    for pt in points:
        eval_dt = ref_dt + timedelta(seconds=pt.t_offset_s + req.timing_offset_s)
        jd, fr = jday(eval_dt.year, eval_dt.month, eval_dt.day, eval_dt.hour, eval_dt.minute, eval_dt.second + eval_dt.microsecond / 1e6)
        rx, ry, rz = pt.r_eci_km
        for obj in items:
            err, r_sat, _ = obj["sat"].sgp4(jd, fr)
            if err != 0:
                continue
            d = math.sqrt((r_sat[0] - rx) ** 2 + (r_sat[1] - ry) ** 2 + (r_sat[2] - rz) ** 2)
            if min_dist is None or d < min_dist:
                min_dist = round(d, 3)
                best_name = str(obj["name"])
                best_norad = int(obj["norad"])
                best_utc = eval_dt.isoformat().replace("+00:00", "Z")
            if d <= req.threshold_km:
                flagged.append(
                    AscentClosePass(
                        norad_id=int(obj["norad"]),
                        object_name=str(obj["name"]),
                        t_offset_s=pt.t_offset_s,
                        timestamp_utc=eval_dt.isoformat().replace("+00:00", "Z"),
                        miss_distance_km=round(d, 3),
                        threshold_km=req.threshold_km,
                        within_review_band=True,
                    )
                )

    flagged.sort(key=lambda x: x.miss_distance_km)
    # Deduplicate same NORAD keeping closest pass
    seen_norad: set[int] = set()
    unique_flagged: list[AscentClosePass] = []
    for item in flagged:
        if item.norad_id not in seen_norad:
            seen_norad.add(item.norad_id)
            unique_flagged.append(item)

    if abs(req.timing_offset_s) > 1e-6:
        notes.append(f"Launch window shifted by {req.timing_offset_s:+.1f} s; timing changes relative orbital phase at insertion.")

    return AscentScreenResponse(
        mission_name=req.mission_name,
        flight_state=req.flight_state,
        is_fictional_exercise=req.is_fictional_exercise,
        timing_offset_s=req.timing_offset_s,
        reference_epoch_utc=ref_epoch_utc,
        catalog_objects_checked=len(items),
        trajectory_points_checked=len(points),
        min_miss_distance_km=min_dist,
        closest_object_name=best_name,
        closest_norad_id=best_norad,
        closest_approach_utc=best_utc,
        flagged_passes=unique_flagged[:15],
        notes=notes,
    )


def get_iridium_cosmos_replay() -> dict[str, Any]:
    """Return historical illustration data for the 10 Feb 2009 Iridium 33 / Cosmos 2251 orbital collision."""
    # Crossing geometry over northern Siberia (72.5 N, 97.9 E) at 789 km altitude, 16:56:00 UTC.
    lat_cross = 72.51
    lon_cross = 97.88
    alt_km = 789.0

    def _build_crossing_arc(heading_deg: float, speed_km_s: float) -> list[dict[str, float]]:
        samples: list[dict[str, float]] = []
        # 1 degree latitude ~ 111.1 km
        deg_per_min = (speed_km_s * 60.0) / 111.1
        rad_h = math.radians(heading_deg)
        for m in range(-12, 13):
            dlat = math.cos(rad_h) * deg_per_min * m
            cos_lat = max(0.22, math.cos(math.radians(max(-82.0, min(82.0, lat_cross + dlat)))))
            dlon = math.sin(rad_h) * (deg_per_min * m) / cos_lat
            samples.append({
                "t_offset_s": float(m * 60),
                "lat_deg": round(max(-85.0, min(85.0, lat_cross + dlat)), 4),
                "lon_deg": round(((lon_cross + dlon + 540.0) % 360.0) - 180.0, 4),
                "alt_km": alt_km,
            })
        return samples

    return {
        "replay_id": "historical-iridium33-cosmos2251",
        "title": "Historical Orbital Collision — Iridium 33 × Cosmos 2251 (10 Feb 2009)",
        "classification": "HISTORICAL ILLUSTRATION (ORBITAL EVENT ONLY)",
        "event_utc": "2009-02-10T16:56:00Z",
        "location_label": "72.51° N, 97.88° E over Northern Siberia (~789 km altitude)",
        "relative_speed_km_s": 11.7,
        "altitude_km": 789.0,
        "objects": [
            {
                "name": "IRIDIUM 33 (Active Comm Satellite)",
                "norad_id": 24946,
                "inclination_deg": 86.4,
                "color": "#38bdf8",
                "track": _build_crossing_arc(heading_deg=12.0, speed_km_s=7.46),
            },
            {
                "name": "COSMOS 2251 (Derelict Military Comm)",
                "norad_id": 22675,
                "inclination_deg": 74.0,
                "color": "#f43f5e",
                "track": _build_crossing_arc(heading_deg=108.0, speed_km_s=7.46),
            },
        ],
        "physical_honesty_note": (
            "Orbital collision at ~789 km altitude remained an orbital debris-cloud event. "
            "It did NOT produce an immediate ground impact at 72.5 N, 97.9 E."
        ),
        "source": "Historical public record (NASA Orbital Debris Quarterly News Vol. 13 Issue 2 / CelesTrak historical archive)",
    }


def get_ers2_historical_replay() -> dict[str, Any]:
    """Return historical ERS-2 (NORAD 23560) 21 Feb 2024 atmospheric re-entry replay with zero fabricated recovery points."""
    # Ground track descending southeast across the North Pacific between Alaska and Hawaii (~37 N, -155 W)
    track = [
        {"t_offset_s": -600.0, "lat_deg": 56.2, "lon_deg": -171.5, "alt_km": 172.0, "phase": "High upper-atmosphere drag onset"},
        {"t_offset_s": -420.0, "lat_deg": 49.8, "lon_deg": -164.2, "alt_km": 138.0, "phase": "Sensible atmosphere entry"},
        {"t_offset_s": -240.0, "lat_deg": 43.4, "lon_deg": -158.8, "alt_km": 96.0, "phase": "Peak heating & structural breakup region"},
        {"t_offset_s": -120.0, "lat_deg": 39.2, "lon_deg": -156.4, "alt_km": 72.0, "phase": "Documented ~80 km ESA fragmentation belt"},
        {"t_offset_s": 0.0, "lat_deg": 36.1, "lon_deg": -154.5, "alt_km": 38.0, "phase": "Uncertain atmospheric pass window center (~17:17 UTC)"},
        {"t_offset_s": 120.0, "lat_deg": 32.8, "lon_deg": -152.7, "alt_km": 12.0, "phase": "Uncertain North Pacific dispersion corridor (illustrative only)"},
    ]
    return {
        "replay_id": "historical-ers2-reentry",
        "title": "Historical Atmospheric Re-entry — ESA ERS-2 (21 Feb 2024)",
        "classification": "HISTORICAL ILLUSTRATION (NO RECOVERED FRAGMENT COORDINATES)",
        "event_utc": "2024-02-21T17:17:00Z",
        "uncertainty_window_minutes": 15,
        "norad_id": 23560,
        "region_label": "North Pacific Ocean between Alaska and Hawaii",
        "track": track,
        "recovery_coordinates_confirmed": False,
        "honest_uncertainty_note": (
            "ESA documented natural uncontrolled re-entry at ~17:17 UTC ±15 min over the North Pacific. "
            "Exact surface impact or recovered fragment coordinates do NOT exist and are NOT fabricated."
        ),
        "source": "ESA Rocket Science Blog / Space Debris Office historical re-entry summary (Feb 2024)",
    }


def get_ocean_marks_bundle() -> dict[str, Any]:
    """Return Point Nemo geographic reference, camera shortcuts, and strictly separated archive vs empty live offshore layer."""
    return {
        "schema_version": "1.0.0",
        "point_nemo": {
            "id": "point-nemo",
            "name": "Point Nemo (Oceanic Pole of Inaccessibility)",
            "lat_deg": -48.876667,
            "lon_deg": -123.393333,
            "color": "#06b6d4",
            "description": (
                "Geographic reference point ~2,688 km from nearest land. "
                "Shown as an ocean landmark only — NEVER treated as a verified crash site, operational target, or automatic safe landing point."
            ),
            "source": "Geographic pole of inaccessibility (Lukatelich, 1992 reference coords)",
        },
        "region_shortcuts": [
            {"id": "point-nemo", "label": "Point Nemo", "lat_deg": -48.876667, "lon_deg": -123.393333, "alt_m": 2800000},
            {"id": "mumbai", "label": "Mumbai Coast", "lat_deg": 19.076, "lon_deg": 72.8777, "alt_m": 420000},
            {"id": "kakinada", "label": "Bay of Bengal / Kakinada", "lat_deg": 16.96, "lon_deg": 82.25, "alt_m": 320000},
            {"id": "north-sea", "label": "North Sea Offshore", "lat_deg": 56.5, "lon_deg": 3.2, "alt_m": 1150000},
        ],
        "archive_2023_offshore_sites": [
            {
                "id": "arch-2023-bombay-high",
                "name": "Western Offshore Reference Cluster (2023 Archive)",
                "lat_deg": 19.42,
                "lon_deg": 71.36,
                "dataset_date": "2023-06-15",
                "stale_warning": "Archived 2023 reference entry — do NOT equate with 2026 live rig positions or operational occupancy.",
                "layer": "archive_2023",
                "color": "#a855f7",
            },
            {
                "id": "arch-2023-kg-basin",
                "name": "Krishna-Godavari Offshore Zone (2023 Archive)",
                "lat_deg": 16.48,
                "lon_deg": 82.61,
                "dataset_date": "2023-06-15",
                "stale_warning": "Archived 2023 reference entry — mobile rigs may have relocated since capture.",
                "layer": "archive_2023",
                "color": "#a855f7",
            },
            {
                "id": "arch-2023-north-sea",
                "name": "Central North Sea Platform Zone (2023 Archive)",
                "lat_deg": 57.74,
                "lon_deg": 1.38,
                "dataset_date": "2023-06-15",
                "stale_warning": "Archived 2023 reference entry.",
                "layer": "archive_2023",
                "color": "#a855f7",
            },
        ],
        "dated_2026_offshore_sites": [],
        "dated_2026_status": "Live/2026 commercial offshore rig feed unavailable without operator import (use Re-entry panel practice/custom offshore entries).",
        "map_layer_dates": [
            {"layer": "Earth Surface Texture", "source": "Natural Earth II local bundle", "date": "2022–2024 release (undated composite)"},
            {"layer": "Boundaries & Admin Lines", "source": "Natural Earth 1:110m/1:50m + Atlas JSON", "date": "2024 release"},
            {"layer": "District Archive", "source": "Indian Local Government Directory (LGD)", "date": "2023 archive (explicitly dated 2023)"},
            {"layer": "Street Tiles (Optional Online)", "source": "OpenStreetMap tile contributors", "date": "Online live tiles (when reachable)"},
        ],
    }


def get_master_demo_bundle() -> dict[str, Any]:
    """Build complete offline data bundle covering all 8 Hackathon Demos, CCSDS CDM sample & OceanMarks."""
    # Sample realistic CCSDS CDM KVN text (fictional satellite training conjunction)
    sample_cdm_kvn = "\n".join([
        "CCSDS_CDM_VERS = 1.0",
        "CREATION_DATE = 2026-12-11T05:00:00Z",
        "ORIGINATOR = DEBRISWATCH-TRAINING-SIM",
        "TCA = 2026-12-11T08:15:30Z",
        "MISS_DISTANCE = 420.0",
        "OBJECT1_NAME = SENTINEL-EDU-1",
        "OBJECT1_DESIGNATOR = 2024-042A",
        "REF_FRAME = RTN",
        "CR_R = 14400.0",
        "CT_R = -820.0",
        "CT_T = 196000.0",
        "CN_R = 240.0",
        "CN_T = 610.0",
        "CN_N = 8100.0",
        "CRDOT_R = 0.42",
        "CRDOT_T = -1.15",
        "CRDOT_N = 0.05",
        "CRDOT_RDOT = 0.04",
        "CTDOT_R = -0.35",
        "CTDOT_T = 0.92",
        "CTDOT_N = -0.02",
        "CTDOT_RDOT = -0.008",
        "CTDOT_TDOT = 0.09",
        "CNDOT_R = 0.04",
        "CNDOT_T = -0.03",
        "CNDOT_N = 0.11",
        "CNDOT_RDOT = 0.001",
        "CNDOT_TDOT = -0.002",
        "CNDOT_NDOT = 0.025",
    ])

    fictional_launch_compare = [
        screen_ascent_trajectory(AscentScreenRequest(
            mission_name="DEMO 4 — Liftoff +0s Baseline Corridor",
            reference_epoch_utc="2026-12-11T05:10:00Z",
            flight_state="Planned trajectory",
            timing_offset_s=0.0,
            threshold_km=50.0,
            max_catalog_objects=120,
        )).model_dump(),
        screen_ascent_trajectory(AscentScreenRequest(
            mission_name="DEMO 4 — Liftoff +35s Phase Shift",
            reference_epoch_utc="2026-12-11T05:10:00Z",
            flight_state="Planned trajectory",
            timing_offset_s=35.0,
            threshold_km=50.0,
            max_catalog_objects=120,
        )).model_dump(),
        screen_ascent_trajectory(AscentScreenRequest(
            mission_name="DEMO 4 — Liftoff +90s Wide Separation",
            reference_epoch_utc="2026-12-11T05:10:00Z",
            flight_state="Planned trajectory",
            timing_offset_s=90.0,
            threshold_km=50.0,
            max_catalog_objects=120,
        )).model_dump(),
    ]

    return {
        "schema_version": "1.0.0",
        "generated_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "sample_cdm_kvn": sample_cdm_kvn,
        "launch_manifest": get_launch_manifest(),
        "fictional_launch_timing_comparison": fictional_launch_compare,
        "historical_iridium_cosmos": get_iridium_cosmos_replay(),
        "historical_ers2_reentry": get_ers2_historical_replay(),
        "ocean_marks": get_ocean_marks_bundle(),
        "demo_battery_anomaly": {
            "satellite_name": "DW-SIM-SAT-07 (Exercise)",
            "norad_id": 99007,
            "subsystem": "Battery",
            "parameter_name": "Battery Pack Cell Temp",
            "unit": "degC",
            "measured_value": 56.4,
            "normal_min": 5.0,
            "normal_max": 38.0,
            "history_values": [24.2, 24.8, 25.4, 26.1, 27.5, 31.2, 36.8, 42.9, 49.5],
            "data_age_minutes": 1.2,
            "telemetry_connected": True,
        },
        "hackathon_demos": [
            {"id": "demo-1", "title": "DEMO 1 — Harmless Orbital Crossing", "subtitle": "Paths intersect in 3D space at different times — zero collision alert", "mode": "encounter", "scenario_id": "harmless-crossing", "variant": "nominal"},
            {"id": "demo-2", "title": "DEMO 2 — Critical Satellite Collision", "subtitle": "High-risk encounter + 6x6 uncertainty + multi-option avoidance", "mode": "encounter", "scenario_id": "critical-conjunction", "variant": "nominal"},
            {"id": "demo-3", "title": "DEMO 3 — Degraded Tracking", "subtitle": "Stale/noisy/incomplete observations altering ranking & avoidance cost", "mode": "encounter", "scenario_id": "critical-conjunction", "variant": "stale"},
            {"id": "demo-4", "title": "DEMO 4 — Rocket Launch Monitoring", "subtitle": "Fictional ascent timing comparison (+0s vs +35s vs +90s) against catalogue", "mode": "flight-sim"},
            {"id": "demo-5", "title": "DEMO 5 — Historical Iridium 33 × Cosmos 2251", "subtitle": "10 Feb 2009 crossing collision over Siberia (~789 km)", "mode": "history-iridium"},
            {"id": "demo-6", "title": "DEMO 6 — Historical ERS-2 Re-entry", "subtitle": "21 Feb 2024 North Pacific uncontrolled re-entry (honest uncertainty)", "mode": "history-ers2"},
            {"id": "demo-7", "title": "DEMO 7 — Residential Debris Exposure (Kakinada)", "subtitle": "Survival + 45-sample heatmap footprint + LAEA exposure + observations", "mode": "reentry-kakinada"},
            {"id": "demo-8", "title": "DEMO 8 — Automatic Spacecraft Emergency", "subtitle": "Simulated Battery thermal breach + Isolation Forest XAI + Recovery comparison", "mode": "emergency-battery"},
        ],
        "kakinada_preset": build_coastal_exercise_request().model_dump(),
    }
