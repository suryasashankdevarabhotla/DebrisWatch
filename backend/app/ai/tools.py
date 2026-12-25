"""Validated structured tool registry connecting DebrisWatch AI directly to existing physics & data engines."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from ..flight_history import (
    get_ers2_historical_replay,
    get_iridium_cosmos_replay,
    get_launch_manifest,
    get_ocean_marks_bundle,
)
from ..global_screening import (
    GlobalScreeningRequest,
    WORLD_CATALOG_PATH,
    _load_world_omm_records,
    run_global_catalog_screening,
)
from ..intelligence import TelemetryAnomalyRequest, assess_telemetry_with_xai
from ..reentry.presets import get_offline_practice_bundle
from ..scenario_cache import saved_scenarios
from ..schemas import ScenarioSimulationResult
from ..robustness import NOISY_DEFAULT_SEED
from ..scenarios import simulate_scenario
from ..uncertainty import (
    UncertaintyPropagateRequest,
    evaluate_uncertainty_6x6,
    parse_ccsds_or_covariance,
)
from .imagery import search_satellite_imagery
from .schemas import (
    AIEmergencyInvestigationRequest,
    AIEmergencyInvestigationResponse,
    AIImagerySearchRequest,
    AIToolExecutionRecord,
)

_WORLD_EVENTS_PATH = (
    Path(__file__).resolve().parents[3] / "frontend" / "public" / "data" / "world-events.json"
)
_MISSION_TYPES_PATH = (
    Path(__file__).resolve().parents[3] / "frontend" / "public" / "data" / "mission-types.json"
)


def _now_utc() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


@lru_cache(maxsize=1)
def _catalogue(stamp: int, size: int):
    # Read only. Never cache computed health, risk, or conversation responses.
    return _load_world_omm_records()


@lru_cache(maxsize=1)
def _roles(stamp: int, size: int):
    data = json.loads(_MISSION_TYPES_PATH.read_bytes())
    return data.get("roles", data) if isinstance(data, dict) else {}


def _load_mission_map() -> dict[str, str]:
    if not _MISSION_TYPES_PATH.exists():
        return {}
    try:
        stat = _MISSION_TYPES_PATH.stat()
        return _roles(stat.st_mtime_ns, stat.st_size)
    except Exception:
        return {}


def tool_search_satellite(query: str, limit: int = 8) -> AIToolExecutionRecord:
    try:
        stat = WORLD_CATALOG_PATH.stat()
        captured, rows = _catalogue(stat.st_mtime_ns, stat.st_size)
    except OSError:
        captured, rows = _load_world_omm_records()
    q = query.strip().lower()
    roles = _load_mission_map()
    matches = []
    for r in rows:
        name = str(r.get("OBJECT_NAME") or "")
        nid = str(r.get("NORAD_CAT_ID") or "")
        oid = str(r.get("OBJECT_ID") or "")
        if q == nid or q in name.lower() or q in oid.lower():
            mm = float(r.get("MEAN_MOTION") or 15.0)
            ecc = float(r.get("ECCENTRICITY") or 0.0)
            period_min = round(1440.0 / max(0.05, mm), 1)
            a_km = (398600.4418 / ((mm * 2.0 * 3.141592653589793 / 86400.0) ** 2)) ** (1.0 / 3.0)
            alt_avg_km = round(a_km - 6378.137, 1)
            matches.append({
                "name": name,
                "norad_id": int(r["NORAD_CAT_ID"]),
                "object_id": oid,
                "epoch_utc": r.get("EPOCH"),
                "inclination_deg": round(float(r.get("INCLINATION") or 0.0), 2),
                "eccentricity": round(ecc, 5),
                "period_min": period_min,
                "mean_altitude_km": alt_avg_km,
                "apogee_km": round(a_km * (1.0 + ecc) - 6378.137, 1),
                "perigee_km": round(a_km * (1.0 - ecc) - 6378.137, 1),
                "role_code": roles.get(oid) if isinstance(roles, dict) else None,
            })
            if len(matches) >= max(1, min(limit, 20)):
                break

    return AIToolExecutionRecord(
        tool_name="searchSatellite",
        execution_status="ok" if matches else "unavailable",
        data_provenance="public_catalog",
        source=f"CelesTrak GP Snapshot ({captured[:19]}Z)",
        timestamp_utc=_now_utc(),
        units="km, deg, min",
        uncertainty_note="Public GP mean elements omit 6x6 covariance; health & operator ownership require external feeds.",
        summary=(
            f"Found {len(matches)} catalogue match(es) for '{query}'."
            if matches
            else f"No satellite matching '{query}' found in the loaded {len(rows):,}-object public catalogue."
        ),
        payload={"query": query, "catalog_count": len(rows), "matches": matches},
    )


def tool_get_active_alerts(
    limit: int = 8,
    norad_id: int | None = None,
    reference_utc: str | None = None,
    future_only: bool = False,
) -> AIToolExecutionRecord:
    """Filter ALL cached SOCRATES events by object & time BEFORE ranking/limiting (never scans only top 10)."""
    if not _WORLD_EVENTS_PATH.exists():
        return AIToolExecutionRecord(
            tool_name="getActiveAlerts",
            execution_status="unavailable",
            data_provenance="unavailable",
            source="Local SOCRATES snapshot",
            timestamp_utc=_now_utc(),
            summary="Published close-approach snapshot file is missing.",
        )
    data = json.loads(_WORLD_EVENTS_PATH.read_text(encoding="utf-8"))
    captured_raw = str(data.get("captured") or "")
    rows = data.get("rows") or []

    # Determine reference clock & snapshot staleness honestly
    try:
        ref_dt = (
            datetime.fromisoformat(reference_utc.replace("Z", "+00:00")).astimezone(timezone.utc)
            if reference_utc
            else datetime.now(timezone.utc)
        )
    except ValueError:
        ref_dt = datetime.now(timezone.utc)

    snapshot_expired = False
    snapshot_age_hours: float | None = None
    if captured_raw:
        try:
            cap_dt = datetime.fromisoformat(captured_raw.replace("Z", "+00:00")).astimezone(timezone.utc)
            snapshot_age_hours = round((ref_dt - cap_dt).total_seconds() / 3600.0, 1)
            snapshot_expired = snapshot_age_hours > 48.0
        except ValueError:
            pass

    filtered = []
    for e in rows:
        if norad_id is not None and e.get("a") != norad_id and e.get("b") != norad_id:
            continue
        if future_only:
            utc_s = str(e.get("utc") or "")
            try:
                ev_dt = datetime.fromisoformat(utc_s.replace("Z", "+00:00")).astimezone(timezone.utc)
                if ev_dt < ref_dt:
                    continue
            except ValueError:
                pass
        filtered.append(e)

    sorted_rows = sorted(filtered, key=lambda e: (float(e.get("km", 999)), str(e.get("utc", ""))))[: max(1, min(limit, 50))]
    exp_note = (
        f" Note: cached SOCRATES snapshot is {snapshot_age_hours} h old (EXPIRED >48 h; refresh feed for current events)."
        if snapshot_expired and snapshot_age_hours is not None
        else ""
    )
    if norad_id is not None:
        summary = (
            f"Filtered all {len(rows):,} public conjunction events for NORAD {norad_id}: found {len(filtered)} matching pass(es)."
            + (f" Closest match: {sorted_rows[0]['km']:.3f} km at {sorted_rows[0]['utc']}." if sorted_rows else "")
            + exp_note
        )
    else:
        summary = (
            f"Loaded {len(rows):,} public conjunction events ({len(filtered):,} after filter); "
            f"closest listed pass is {sorted_rows[0]['km']:.3f} km ({sorted_rows[0]['nameA']} / {sorted_rows[0]['nameB']}).{exp_note}"
            if sorted_rows
            else f"No matching public conjunction events found among {len(rows):,} rows.{exp_note}"
        )
    return AIToolExecutionRecord(
        tool_name="getActiveAlerts",
        execution_status="ok",
        data_provenance="public_catalog",
        source=f"CelesTrak SOCRATES Snapshot ({captured_raw[:19]}Z)",
        timestamp_utc=_now_utc(),
        units="km, km/s",
        uncertainty_note="Public SOCRATES feed lacks covariance & hard-body radius; collision probability (Pc) is UNAVAILABLE." + exp_note,
        summary=summary,
        payload={
            "captured": captured_raw,
            "snapshot_age_hours": snapshot_age_hours,
            "snapshot_expired": snapshot_expired,
            "total_events": len(rows),
            "filtered_count": len(filtered),
            "norad_filter": norad_id,
            "top_events": sorted_rows,
        },
    )


def tool_compare_satellites(query_a: str, query_b: str) -> AIToolExecutionRecord:
    """Compare two catalogue satellites side by side using real OMM parameters."""
    ra = tool_search_satellite(query_a, limit=3)
    rb = tool_search_satellite(query_b, limit=3)
    ma = (ra.payload.get("matches") or [None])[0]
    mb = (rb.payload.get("matches") or [None])[0]
    if not ma or not mb:
        missing = []
        if not ma:
            missing.append(query_a)
        if not mb:
            missing.append(query_b)
        return AIToolExecutionRecord(
            tool_name="compareSatellites",
            execution_status="unavailable",
            data_provenance="public_catalog",
            source=ra.source,
            timestamp_utc=_now_utc(),
            summary=f"Could not find catalogue match for: {', '.join(missing)}.",
            payload={"query_a": query_a, "query_b": query_b, "sat_a": ma, "sat_b": mb},
        )
    alt_diff = round(float(ma["mean_altitude_km"]) - float(mb["mean_altitude_km"]), 1)
    inc_diff = round(float(ma["inclination_deg"]) - float(mb["inclination_deg"]), 2)
    per_diff = round(float(ma["period_min"]) - float(mb["period_min"]), 1)
    return AIToolExecutionRecord(
        tool_name="compareSatellites",
        execution_status="ok",
        data_provenance="public_catalog",
        source=ra.source,
        timestamp_utc=_now_utc(),
        units="km, deg, min",
        uncertainty_note="Public GP mean elements omit internal health, covariance, and operator mission status.",
        summary=(
            f"Compared {ma['name']} (NORAD {ma['norad_id']}) vs {mb['name']} (NORAD {mb['norad_id']}): "
            f"altitude Δ={alt_diff:+.1f} km, inclination Δ={inc_diff:+.2f}°, period Δ={per_diff:+.1f} min."
        ),
        payload={
            "sat_a": ma,
            "sat_b": mb,
            "delta_altitude_km": alt_diff,
            "delta_inclination_deg": inc_diff,
            "delta_period_min": per_diff,
        },
    )


def tool_run_catalogue_screening(window_minutes: int = 60, threshold_km: float = 10.0, max_objects: int = 500) -> AIToolExecutionRecord:
    rep = run_global_catalog_screening(
        GlobalScreeningRequest(
            window_minutes=max(15, min(1440, int(window_minutes))),
            threshold_km=max(0.5, min(100.0, float(threshold_km))),
            max_objects=max(20, min(4000, int(max_objects))),
            catalog_source="world_full",
        )
    )
    return AIToolExecutionRecord(
        tool_name="runCatalogueScreening",
        execution_status="ok",
        data_provenance="calculated",
        source="DebrisWatch Spatial Voxel Hash + SGP4",
        timestamp_utc=rep.screened_at_utc,
        units="km, km/s, ms",
        uncertainty_note="Public GP/TLE screening has no covariance; Pc is strictly reported as unavailable.",
        summary=(
            f"Screened {rep.valid_screened_objects} valid objects ({rep.covered_pairs:,} pairs, {rep.screening_coverage_pct}% coverage) "
            f"in {rep.processing_ms} ms. Found {rep.candidate_encounters_count} encounter(s) <= {rep.threshold_km} km."
        ),
        payload=rep.model_dump(),
    )


def tool_get_collision_risk_and_simulation(variant: str = "nominal") -> AIToolExecutionRecord:
    valid_var = variant if variant in ("nominal", "stale", "incomplete", "noisy") else "nominal"
    scenario_id = "replay-2-critical-conjunction"
    raw = saved_scenarios().get((scenario_id, valid_var))
    sim = None
    if raw:
        try:
            saved = ScenarioSimulationResult.model_validate_json(raw)
            if (saved.is_fictional and saved.scenario_id == scenario_id
                    and saved.tracking_variant == valid_var
                    and (valid_var != "noisy" or saved.random_seed == NOISY_DEFAULT_SEED)):
                sim = saved
        except ValueError:
            pass
    source = "DebrisWatch DOP853 J2+Drag Scenario Engine (Fictional Exercise)"
    if sim is None:
        sim = simulate_scenario(scenario_id, variant=valid_var)  # type: ignore[arg-type]
    else:
        source += " · saved replay from " + str(sim.computed_at_utc)
    top_alert = sim.alerts[0] if sim.alerts else None
    av = sim.avoidance
    rec_opt = next((o for o in av.options if o.option_id == av.recommended_option_id), None)
    return AIToolExecutionRecord(
        tool_name="runEncounterSimulation",
        execution_status="ok",
        data_provenance="simulated",
        source=source,
        timestamp_utc=sim.window_start_utc,
        units="km, km/s, m/s",
        uncertainty_note="Fictional civilian satellite CIVSAT-1 scenario with synthetic covariance — never a real command.",
        summary=(
            f"[{valid_var.upper()}] Highest-ranked alert: {top_alert.secondary_name} — "
            f"Min sep {top_alert.min_separation_km:.3f} km, {top_alert.pc_label}. "
            f"Recommended maneuver: {rec_opt.label if rec_opt else 'NONE (certification held)'}."
            if top_alert
            else "No alert found in scenario."
        ),
        payload={
            "scenario_id": sim.scenario_id,
            "variant": valid_var,
            "top_alert": {
                "alert_id": top_alert.alert_id,
                "primary_name": top_alert.primary_name,
                "secondary_name": top_alert.secondary_name,
                "tca_utc": top_alert.tca_utc,
                "min_separation_km": top_alert.min_separation_km,
                "relative_speed_km_s": top_alert.relative_speed_km_s,
                "pc": top_alert.pc,
                "pc_label": top_alert.pc_label,
                "risk_tier": top_alert.risk_tier,
                "rank_drivers": top_alert.rank_drivers,
                "uncertainty_rtn_km": top_alert.uncertainty.sigma_rtn_km if top_alert.uncertainty else None,
            }
            if top_alert
            else None,
            "recommendation_summary": av.recommendation_summary,
            "recommended_option_id": av.recommended_option_id,
            "options": [
                {
                    "option_id": o.option_id,
                    "label": o.label,
                    "status": o.status,
                    "color_role": o.trajectory_color_role,
                    "delta_v_m_s": o.delta_v_magnitude_m_s,
                    "post_min_separation_km": o.post_min_separation_km,
                    "post_pc_label": o.post_pc_label,
                    "sigma_clearance": o.sigma_clearance_ratio,
                    "mission_impact": o.mission_impact,
                    "rejection_reasons": o.rejection_reasons,
                }
                for o in av.options
            ],
            "variant_comparison": [r.model_dump() for r in sim.variant_comparison],
        },
    )


def tool_get_uncertainty_6x6() -> AIToolExecutionRecord:
    sample_cdm = "\n".join([
        "CCSDS_CDM_VERS = 1.0",
        "ORIGINATOR = DEBRISWATCH-TRAINING-SIM",
        "TCA = 2026-12-11T08:15:30Z",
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
    parsed = parse_ccsds_or_covariance(sample_cdm)
    res = evaluate_uncertainty_6x6(
        UncertaintyPropagateRequest(
            object_id="2024-042A",
            object_name="SENTINEL-EDU-1",
            epoch_utc="2026-12-11T05:00:00Z",
            r_eci_km=[6918.137, 0.0, 0.0],
            v_eci_km_s=[0.0, 7.59, 0.0],
            cov_6x6_rtn=parsed.cov_6x6_rtn,
            horizon_hours=6.0,
            data_age_hours=1.5,
            uncertainty_label="Simulated Uncertainty",
            source="Bundled Training CCSDS CDM (CW 6x6 STM)",
        )
    )
    return AIToolExecutionRecord(
        tool_name="getPositionUncertainty",
        execution_status="ok",
        data_provenance="simulated",
        source=res.source,
        timestamp_utc=res.epoch_utc,
        units="m, m/s",
        uncertainty_note="Example uses synthetic training CDM covariance — public TLEs lack full 6x6 covariance.",
        summary=(
            f"6x6 CW STM propagated 6h: 1σ RTN pos = {res.position_sigma_rtn_m} m, "
            f"3σ = {res.sigma_levels_m['3sigma'] if res.sigma_levels_m else 'N/A'} m, "
            f"R↔Vt correlation = {res.cross_corr_r_vt}."
        ),
        payload=res.model_dump(),
    )


def tool_get_reentry_summary() -> AIToolExecutionRecord:
    bundle = get_offline_practice_bundle()
    coastal = bundle["presets"]["sim-coastal-kakinada"]
    surv = coastal["survival"]
    fp = coastal["footprint"]
    exp = coastal["exposure"]
    outer = fp["contours"][-1] if fp["contours"] else {}
    return AIToolExecutionRecord(
        tool_name="getReentryInformation",
        execution_status="ok",
        data_provenance="simulated",
        source="DebrisWatch RK4 US76 Educational Re-entry Preset (SIM-SAT-4)",
        timestamp_utc=coastal["generated_utc"],
        units="kg, km²",
        uncertainty_note="Fictional exercise only. Never predicts exact landing coordinates or claims ORSAT/DRAMA equivalence.",
        summary=(
            f"SIM-SAT-4 (fictional Kakinada corridor): {surv['surviving_component_count']} surviving component(s) "
            f"(~{surv['surviving_mass_median_kg']} kg median, Δm={surv['mass_conservation_error_kg']} kg). "
            f"95% contour area {outer.get('area_km2', 'N/A')} km²; residential fixture overlap {exp['residential_overlap_km2']} km²."
        ),
        payload={
            "event_id": coastal["event_id"],
            "object_name": coastal["object_name"],
            "survival": surv,
            "footprint_outer": outer,
            "exposure_status": exp["overall_status"],
            "residential_overlap_km2": exp["residential_overlap_km2"],
            "water_overlap_km2": exp["water_overlap_km2"],
            "countries": [c["name"] for c in exp["countries"]],
            "subdivisions": [s["name"] for s in exp["subdivisions_and_cities"]],
            "offshore_assets": exp["offshore_assets"],
        },
    )


def tool_get_satellite_health_demo(mode: str = "battery_thermal", sat_name: str = "DW-SIM-SAT-07 (Exercise)") -> AIToolExecutionRecord:
    if mode == "disconnected":
        res = assess_telemetry_with_xai(
            TelemetryAnomalyRequest(
                satellite_name=sat_name,
                subsystem="Battery",
                parameter_name="Battery Pack Cell Temp",
                unit="degC",
                measured_value=None,
                telemetry_connected=False,
            )
        )
        return AIToolExecutionRecord(
            tool_name="getSatelliteHealth",
            execution_status="unavailable",
            data_provenance="unavailable",
            source="Operator Telemetry Channel (Disconnected)",
            timestamp_utc=_now_utc(),
            summary=f"{sat_name} health is UNKNOWN — operator telemetry is disconnected (never assumed healthy).",
            payload=res.model_dump(),
        )

    res = assess_telemetry_with_xai(
        TelemetryAnomalyRequest(
            satellite_name=sat_name,
            norad_id=99007,
            subsystem="Battery",
            parameter_name="Battery Pack Cell Temp",
            unit="degC",
            measured_value=56.4,
            normal_min=5.0,
            normal_max=38.0,
            history_values=[24.2, 24.8, 25.4, 26.1, 27.5, 31.2, 36.8, 42.9, 49.5],
            data_age_minutes=1.2,
            telemetry_connected=True,
        )
    )
    return AIToolExecutionRecord(
        tool_name="getSatelliteHealth",
        execution_status="ok",
        data_provenance="simulated",
        source="DebrisWatch Simulated Telemetry Exercise + Seeded Isolation Forest",
        timestamp_utc=_now_utc(),
        units="degC",
        uncertainty_note="Fictional thermal fault exercise — internal spacecraft health requires authorised operator telemetry.",
        summary=f"[{res.severity}] {res.explanation.what_happened} Isolation Forest score={res.isolation_forest_score}.",
        payload=res.model_dump(),
    )


def investigate_emergency(req: AIEmergencyInvestigationRequest) -> AIEmergencyInvestigationResponse:
    """Produce structured 15-question emergency investigation grounded in real engine calculations."""
    now_iso = _now_utc()
    if req.scenario_mode == "custom_alert" and req.alert_payload:
        ap = req.alert_payload
        sat_name = str(ap.get("satellite_name") or req.satellite_name or "Unknown Object")
        norad = ap.get("norad_id", req.norad_id)
        issue = str(ap.get("problem") or ap.get("issue") or ap.get("parameter_name") or "Operator-reported telemetry alert")
        measured = ap.get("measured_value", "Unavailable")
        unit = str(ap.get("unit") or "")
        p_min = ap.get("permitted_min")
        p_max = ap.get("permitted_max")
        expected_str = f"[{p_min}, {p_max}] {unit}".strip() if (p_min is not None or p_max is not None) else "Not supplied"
        obs_utc = str(ap.get("observation_utc") or ap.get("utc") or now_iso)
        src = str(ap.get("source") or "Operator Telemetry Report")
        op_cause = ap.get("operator_cause")
        is_sim = bool(ap.get("is_test_simulated", False))
        dmg_status = str(ap.get("damage_status") or "Actual damage unknown (no confirmed damage report)")
        alert_id = str(ap.get("health_alert_id") or ap.get("alert_id") or f"custom-{now_iso}")
        return AIEmergencyInvestigationResponse(
            investigation_id=f"inv-op-{alert_id}",
            is_simulation=is_sim,
            severity="PURPLE" if is_sim else "ORANGE",
            severity_label=(
                "PURPLE · Simulated Operator Test Report"
                if is_sim
                else "ORANGE · Operator-Reported Telemetry Alert"
            ),
            satellite_name=sat_name,
            norad_id=int(norad) if isinstance(norad, (int, float)) else None,
            emergency_type=issue,
            timestamp_utc=obs_utc,
            headline=f"{sat_name}: {issue} (observed {measured} {unit} vs expected {expected_str}).",
            answers_15=[
                {"q": "1. What happened?", "a": issue},
                {"q": "2. When did it happen?", "a": f"Observed at {obs_utc}."},
                {"q": "3. How was it detected?", "a": f"Reported directly via {src} (never substituted with a fictional battery exercise)."},
                {"q": "4. What parameters caused the alert?", "a": f"{ap.get('parameter_name', issue)}: {measured} {unit} (expected {expected_str})."},
                {"q": "5. Possible root causes?", "a": str(op_cause) if op_cause else "Cause under investigation (not supplied by operator)."},
                {"q": "6. Affected systems?", "a": str(ap.get("subsystem") or ap.get("parameter_name") or "Specified in operator report only.")},
                {"q": "7. What could happen next?", "a": "Requires operator assessment; DebrisWatch does not extrapolate undocumented subsystem faults."},
                {"q": "8. Confirmed damage?", "a": dmg_status},
                {"q": "9. Possible damage?", "a": "Unknown without subsystem engineering telemetry."},
                {"q": "10. Estimated financial impact?", "a": "No confirmed cost — use the explicit INR assumption calculator only when supplying values."},
                {"q": "11. Recovery options?", "a": "Operator-managed procedure required; no automated command link exists."},
                {"q": "12. Time remaining?", "a": f"Expires at {ap.get('expires_utc', 'unspecified UTC')}."},
                {"q": "13. Best simulated option?", "a": "Not applicable — no validated physical model exists for this custom operator alert."},
                {"q": "14. Prediction reliability?", "a": f"Source provenance: {'simulated test record' if is_sim else 'operator-supplied report'}."},
                {"q": "15. Missing information?", "a": "Verified root cause, subsystem history, confirmed damage, and post-mitigation telemetry."},
            ],
            affected_parameters=[
                {
                    "parameter": str(ap.get("parameter_name") or issue),
                    "expected": expected_str,
                    "observed": f"{measured} {unit}".strip(),
                    "status": "REPORTED",
                }
            ],
            recovery_comparison=[],
            recommended_option=None,
            remaining_uncertainty="Operator report evidence only; DebrisWatch preserves missing cause/damage/cost fields as unknown.",
            sources=[src],
            provenance="simulated" if is_sim else "operator_telemetry",
        )

    if req.scenario_mode == "battery_thermal":
        rec = tool_get_satellite_health_demo("battery_thermal", req.satellite_name or "DW-SIM-SAT-07 (Exercise)")
        p = rec.payload
        exp = p["explanation"]
        return AIEmergencyInvestigationResponse(
            investigation_id=f"inv-batt-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}",
            is_simulation=True,
            severity="PURPLE",
            severity_label="PURPLE · Simulation (Underlying Fault Tier: RED Critical)",
            satellite_name=p["satellite_name"],
            norad_id=p.get("norad_id"),
            emergency_type="Battery Thermal Anomaly (Simulated Exercise)",
            timestamp_utc=now_iso,
            headline=f"{p['satellite_name']}: Battery cell temperature reached 56.4 °C vs [5.0, 38.0] °C band.",
            answers_15=[
                {"q": "1. What happened?", "a": exp["what_happened"]},
                {"q": "2. When did it happen?", "a": f"Detected at {now_iso} (sample age 1.2 min, simulated)."},
                {"q": "3. How was it detected?", "a": f"Physics threshold breach + seeded Isolation Forest (IF={p['isolation_forest_score']}, Z={p['z_score']})."},
                {"q": "4. What parameters caused the alert?", "a": ", ".join(exp["influencing_parameters"])},
                {"q": "5. Possible root causes?", "a": "Cause under investigation. Thermal runaway, high discharge load, radiator degradation, or sensor bias require operator verification."},
                {"q": "6. Affected systems?", "a": "Battery pack & thermal control (secondary impact: payload power bus)."},
                {"q": "7. What could happen next?", "a": "Without load shedding, cell temperature trend continues past 38 °C upper operating limit."},
                {"q": "8. Confirmed damage?", "a": "None confirmed (simulated telemetry exercise)."},
                {"q": "9. Possible damage?", "a": "Degraded cell capacity, forced safe-mode shutdown, or shortened mission life if prolonged."},
                {"q": "10. Estimated financial impact?", "a": "Unavailable automatically — use the explicit user-assumption INR loss estimator."},
                {"q": "11. Recovery options?", "a": "No intervention vs Non-Essential Load Shedding (-35% Duty Cycle) vs Safe-Mode Attitude Hold."},
                {"q": "12. Time remaining?", "a": "Parameter is already above upper limit; simulated load shedding projects ~4.2 min return to corridor."},
                {"q": "13. Best simulated option?", "a": "Simulated Non-Essential Load Shedding (-35% Duty Cycle) — restores thermal margin with minimal mission pause."},
                {"q": "14. Prediction reliability?", "a": "Medium (illustrative linear thermal slope + seeded Isolation Forest; not flight-calibrated thermal model)."},
                {"q": "15. Missing information?", "a": "Authorised real spacecraft voltage/current telemetry, radiator status, and cell balancing logs."},
            ],
            affected_parameters=[
                {"parameter": "Battery Pack Cell Temp", "expected": "5.0–38.0 °C", "observed": "56.4 °C", "status": "CRITICAL"},
                {"parameter": "Isolation Forest Score", "expected": "< 0.63", "observed": str(p["isolation_forest_score"]), "status": "ANOMALY"},
            ],
            recovery_comparison=p.get("recovery_alternatives", []),
            recommended_option="Simulated Non-Essential Load Shedding (-35% Duty Cycle)",
            remaining_uncertainty="Simulated fault only; physical root cause cannot be confirmed from statistical anomaly score alone.",
            sources=[rec.source],
            provenance="simulated",
        )

    # Default: Orbital Conjunction Investigation (Demo 9 flow)
    var = "stale" if req.include_degraded_tracking else "nominal"
    sim_rec = tool_get_collision_risk_and_simulation(variant=var)
    top = sim_rec.payload["top_alert"]
    opts = sim_rec.payload["options"]
    rec_opt = next((o for o in opts if o["option_id"] == sim_rec.payload["recommended_option_id"]), None)
    sev = "ORANGE" if var == "stale" else "RED"
    return AIEmergencyInvestigationResponse(
        investigation_id=f"inv-conj-{var}",
        is_simulation=True,
        severity=sev,
        severity_label=f"{sev} · {'Uncertain Review (Stale)' if var == 'stale' else 'Critical Fictional Conjunction'}",
        satellite_name=top["primary_name"] if top else "CIVSAT-1",
        norad_id=None,
        emergency_type=f"Predicted High-Risk Orbital Conjunction ({var.upper()} tracking)",
        timestamp_utc=top["tca_utc"] if top else now_iso,
        headline=(
            f"{top['primary_name']} vs {top['secondary_name']} ({var.upper()}): "
            f"Min sep {top['min_separation_km']:.3f} km · {top['pc_label']}."
            if top
            else "No critical conjunction alert."
        ),
        answers_15=[
            {"q": "1. What happened?", "a": f"DebrisWatch detected a close approach between {top['primary_name']} and {top['secondary_name']} at {top['tca_utc']}."},
            {"q": "2. When did it happen?", "a": f"Predicted TCA: {top['tca_utc']} (relative speed {top['relative_speed_km_s']:.3f} km/s)."},
            {"q": "3. How was it detected?", "a": "Equal-UTC coarse screening + kinematic mid-step guard + Brent local TCA refinement + 2D B-plane Pc."},
            {"q": "4. What parameters caused the alert?", "a": f"Miss distance {top['min_separation_km']:.3f} km, {top['pc_label']}, risk tier {top['risk_tier']}."},
            {"q": "5. Possible root causes?", "a": "Crossing orbital geometry with uncoordinated debris fragment (synthetic scenario)."},
            {"q": "6. Affected systems?", "a": "Overall spacecraft physical integrity & orbital station-keeping."},
            {"q": "7. What could happen next?", "a": "Without avoidance in this fictional simulation, pass stays inside minimum safety separation & sigma clearance."},
            {"q": "8. Confirmed damage?", "a": "None — this is a predictive fictional simulation prior to TCA."},
            {"q": "9. Possible damage?", "a": "If an actual hypervelocity impact occurred (~14+ km/s), catastrophic fragmentation would result."},
            {"q": "10. Estimated financial impact?", "a": "Unavailable automatically — use the explicit INR user-assumption estimator."},
            {"q": "11. Recovery options?", "a": f"Compared {len(opts)} alternatives (No Action, Early Prograde, Radial+Normal, Retrograde, Excess Plane Change)."},
            {"q": "12. Time remaining?", "a": "Measured directly from the simulation clock relative to TCA inside Encounter Lab."},
            {"q": "13. Best simulated option?", "a": rec_opt["label"] if rec_opt else "No option certified under current constraints."},
            {"q": "14. Prediction reliability?", "a": f"Tracking mode: {var.upper()}. Under Stale tracking, covariance widens causing probability dilution and rejecting Option A."},
            {"q": "15. Missing information?", "a": "Real operator CDMs, propulsion readiness, thruster calibration, and post-burn ephemeris confirmation."},
        ],
        affected_parameters=[
            {"parameter": "Minimum Separation", "expected": ">= 1.50 km", "observed": f"{top['min_separation_km']:.3f} km", "status": "CRITICAL"},
            {"parameter": "Collision Probability", "expected": "<= 1.0e-4", "observed": top["pc_label"], "status": "WARNING" if var == "stale" else "CRITICAL"},
            {"parameter": "Relative Speed", "expected": "Nominal", "observed": f"{top['relative_speed_km_s']:.3f} km/s", "status": "INFO"},
        ],
        recovery_comparison=opts,
        recommended_option=rec_opt["label"] if rec_opt else None,
        remaining_uncertainty="Synthetic covariance scenario. Public TLEs lack validated covariance and cannot yield Pc.",
        sources=[sim_rec.source],
        provenance="simulated",
    )


def execute_named_tool(tool_name: str, arguments: dict[str, Any]) -> AIToolExecutionRecord:
    """Safely dispatch allowlisted structured tool calls without arbitrary execution."""
    name = tool_name.strip()
    if name == "searchSatellite":
        return tool_search_satellite(str(arguments.get("query", "")), int(arguments.get("limit", 8)))
    if name == "compareSatellites":
        return tool_compare_satellites(str(arguments.get("query_a", "")), str(arguments.get("query_b", "")))
    if name == "getActiveAlerts":
        nid_arg = arguments.get("norad_id")
        return tool_get_active_alerts(
            int(arguments.get("limit", 8)),
            norad_id=int(nid_arg) if nid_arg is not None else None,
            reference_utc=arguments.get("reference_utc"),
            future_only=bool(arguments.get("future_only", False)),
        )
    if name == "runCatalogueScreening":
        return tool_run_catalogue_screening(
            int(arguments.get("window_minutes", 60)),
            float(arguments.get("threshold_km", 10.0)),
            int(arguments.get("max_objects", 500)),
        )
    if name in ("getCollisionRisk", "runEncounterSimulation", "compareAvoidanceScenarios"):
        return tool_get_collision_risk_and_simulation(str(arguments.get("variant", "nominal")))
    if name in ("getPositionUncertainty", "getVelocityUncertainty"):
        return tool_get_uncertainty_6x6()
    if name in ("getReentryInformation", "getFragmentSurvivalEstimate", "getImpactFootprint", "getResidentialExposure"):
        return tool_get_reentry_summary()
    if name == "getSatelliteHealth":
        return tool_get_satellite_health_demo(
            str(arguments.get("mode", "battery_thermal")),
            str(arguments.get("sat_name", "DW-SIM-SAT-07 (Exercise)")),
        )
    if name == "getUpcomingLaunches":
        m = get_launch_manifest()
        return AIToolExecutionRecord(
            tool_name="getUpcomingLaunches",
            execution_status="ok",
            data_provenance="public_catalog",
            source="DebrisWatch Reference Launch Manifest",
            timestamp_utc=_now_utc(),
            uncertainty_note="Scheduled launch times never fabricate live rocket coordinates.",
            summary=f"Loaded {len(m['upcoming_and_recent_launches'])} launch reference entries (scheduled launches marked 'Tracking unavailable').",
            payload=m,
        )
    if name == "getHistoricalCollisions":
        ir = get_iridium_cosmos_replay()
        ers = get_ers2_historical_replay()
        return AIToolExecutionRecord(
            tool_name="getHistoricalCollisions",
            execution_status="ok",
            data_provenance="historical",
            source=f"{ir['source']} | {ers['source']}",
            timestamp_utc=_now_utc(),
            summary="Loaded independent historical illustrations: Iridium 33 × Cosmos 2251 (10 Feb 2009) and ERS-2 re-entry (21 Feb 2024).",
            payload={"iridium_cosmos": ir, "ers2": ers},
        )
    if name == "showOilRigs" or name == "navigateToPointNemo":
        om = get_ocean_marks_bundle()
        return AIToolExecutionRecord(
            tool_name=name,
            execution_status="ok",
            data_provenance="historical" if name == "showOilRigs" else "observed",
            source="DebrisWatch OceanMarks Reference & 2023 Offshore Archive",
            timestamp_utc=_now_utc(),
            uncertainty_note=om["dated_2026_status"],
            summary=(
                "Point Nemo geographic landmark (-48.8767°, -123.3933°) — NOT a verified impact site or default disposal target."
                if name == "navigateToPointNemo"
                else "Showing separated 2023 offshore archive markers (live 2026 feed unavailable without operator import)."
            ),
            payload=om,
        )
    if name == "getSatelliteImagery" or name == "compareHistoricalImagery":
        rep = search_satellite_imagery(
            AIImagerySearchRequest(
                location_name=str(arguments.get("location_name", "Kakinada")),
                lat_deg=float(arguments.get("lat_deg", 16.96)),
                lon_deg=float(arguments.get("lon_deg", 82.25)),
                months_back=int(arguments.get("months_back", 6)),
                include_debris_overlay=bool(arguments.get("include_debris_overlay", False)),
            )
        )
        return AIToolExecutionRecord(
            tool_name=name,
            execution_status="ok" if rep.status == "live_stac_found" else "unavailable",
            data_provenance="observed" if rep.status == "live_stac_found" else "unavailable",
            source="Element84 Earth Search STAC / Local Natural Earth II",
            timestamp_utc=rep.timestamp_utc,
            uncertainty_note="10m optical imagery cannot resolve small orbital debris or diagnose internal spacecraft health.",
            summary=rep.status_message,
            payload=rep.model_dump(),
        )

    return AIToolExecutionRecord(
        tool_name=name,
        execution_status="rejected",
        data_provenance="unavailable",
        source="DebrisWatch Tool Allowlist",
        timestamp_utc=_now_utc(),
        summary=f"Tool '{name}' is not allowlisted for AI execution.",
    )
