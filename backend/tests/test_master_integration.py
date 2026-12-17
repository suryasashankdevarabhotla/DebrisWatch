"""Comprehensive deterministic tests for Master Integration modules & API routes."""

from __future__ import annotations

import math

from fastapi.testclient import TestClient
import numpy as np
from sgp4.api import Satrec

from backend.app.flight_history import (
    AscentScreenRequest,
    get_ers2_historical_replay,
    get_iridium_cosmos_replay,
    get_launch_manifest,
    get_master_demo_bundle,
    get_ocean_marks_bundle,
    screen_ascent_trajectory,
)
from backend.app.global_screening import (
    GlobalScreeningRequest,
    _load_catalog_records,
    run_global_catalog_screening,
)
from backend.app.intelligence import TelemetryAnomalyRequest, assess_telemetry_with_xai
from backend.app.main import app
from backend.app.tle import datetime_to_jday
from backend.app.uncertainty import (
    UncertaintyPropagateRequest,
    block_rtn_to_eci_6x6,
    evaluate_uncertainty_6x6,
    parse_ccsds_or_covariance,
)

client = TestClient(app)


def test_cw_6x6_uncertainty_and_mc_seed_consistency() -> None:
    r = [6918.0, 0.0, 0.0]
    v = [0.0, 7.59, 0.0]
    cov0 = np.diag([0.05**2, 0.15**2, 0.06**2, (0.00012)**2, (0.00025)**2, (0.00009)**2])
    req = UncertaintyPropagateRequest(
        object_id="SAT-1",
        object_name="CIVSAT-1",
        epoch_utc="2026-12-11T05:00:00Z",
        r_eci_km=r,
        v_eci_km_s=v,
        cov_6x6_rtn=cov0.tolist(),
        horizon_hours=6.0,
        data_age_hours=2.0,
        uncertainty_label="Simulated Uncertainty",
        mc_samples=600,
        seed=2027999,
    )
    a = evaluate_uncertainty_6x6(req)
    b = evaluate_uncertainty_6x6(req)
    assert a.uncertainty_label == "Simulated Uncertainty"
    assert a.data_quality == "HIGH"
    assert a.position_sigma_rtn_km is not None
    # Along-track uncertainty grows significantly over 6h under radial/velocity coupling + process noise
    assert a.position_sigma_rtn_km[1] > 0.15
    assert a.cross_corr_r_vt is not None
    assert len(a.growth_curve) == 5
    # Deterministic seed yields identical MC summary
    assert a.mc_validation == b.mc_validation
    # Reference 1D Gaussian percentages (68.27%, 95.45%, 99.73%) within MC tolerance for 600 samples
    assert 60.0 <= a.mc_validation["along_track_1sigma_pct"] <= 76.0
    assert 92.0 <= a.mc_validation["along_track_2sigma_pct"] <= 98.5


def test_invalid_or_missing_6x6_covariance_honesty() -> None:
    req_missing = UncertaintyPropagateRequest(
        object_id="SAT-NONE",
        object_name="NO-COV",
        epoch_utc="2026-12-11T05:00:00Z",
        r_eci_km=[6900.0, 0.0, 0.0],
        v_eci_km_s=[0.0, 7.6, 0.0],
        uncertainty_label="Measured Uncertainty",
    )
    out = evaluate_uncertainty_6x6(req_missing)
    assert out.data_quality == "MISSING_UNCERTAINTY"
    assert out.uncertainty_label == "Uncertainty Unavailable"

    # Negative definite covariance matrix must be rejected
    bad = np.diag([0.1, -0.05, 0.1, 1e-6, 1e-6, 1e-6]).tolist()
    req_bad = UncertaintyPropagateRequest(
        object_id="SAT-BAD",
        object_name="NEG-EIG",
        epoch_utc="2026-12-11T05:00:00Z",
        r_eci_km=[6900.0, 0.0, 0.0],
        v_eci_km_s=[0.0, 7.6, 0.0],
        cov_6x6_rtn=bad,
    )
    out_bad = evaluate_uncertainty_6x6(req_bad)
    assert out_bad.data_quality == "MISSING_UNCERTAINTY"
    assert out_bad.position_sigma_rtn_km is None


def test_ccsds_cdm_and_oem_parsing() -> None:
    cdm = "\n".join([
        "CCSDS_CDM_VERS = 1.0",
        "TCA = 2026-12-11T08:15:30Z",
        "OBJECT1_NAME = TEST-SAT",
        "OBJECT1_DESIGNATOR = 2026-001A",
        "REF_FRAME = RTN",
        "CR_R = 10000.0",
        "CT_T = 40000.0",
        "CN_N = 2500.0",
        "CRDOT_RDOT = 0.04",
        "CTDOT_TDOT = 0.09",
        "CNDOT_NDOT = 0.01",
    ])
    parsed = parse_ccsds_or_covariance(cdm)
    assert parsed.valid is True
    assert parsed.message_type == "CDM"
    assert parsed.uncertainty_label == "Measured Uncertainty"
    assert parsed.has_full_6x6_covariance is True
    # sqrt(10000 m^2) = 100 m; sqrt(40000 m^2) = 200 m
    assert parsed.position_sigma_m == [100.0, 200.0, 50.0]

    bad_cdm = "CCSDS_CDM_VERS = 1.0\nREF_FRAME = RTN\nCR_R = -10.0"
    parsed_bad = parse_ccsds_or_covariance(bad_cdm)
    assert parsed_bad.valid is False
    assert parsed_bad.uncertainty_label == "Uncertainty Unavailable"


def test_rtn_eci_block_transform_orthonormal() -> None:
    r = np.array([4200.0, 5100.0, 1800.0])
    v = np.array([-4.5, 3.2, 5.1])
    t6 = block_rtn_to_eci_6x6(r, v)
    assert np.allclose(t6.T @ t6, np.eye(6), atol=1e-10)


def test_global_screening_matches_exhaustive_on_subset() -> None:
    """Ensure fast voxel-hash screening misses zero encounters found by brute-force pairwise check."""
    max_obj = 150
    window_min = 60
    thresh_km = 35.0
    fast = run_global_catalog_screening(
        GlobalScreeningRequest(
            window_minutes=window_min,
            threshold_km=thresh_km,
            max_objects=max_obj,
            catalog_source="world_full",
        )
    )
    assert fast.valid_screened_objects <= max_obj
    assert fast.screening_coverage_pct == 100.0
    for enc in fast.encounters:
        assert enc.pc_status == "UNAVAILABLE"
        assert "Pc unavailable" in enc.pc_label

    # Brute-force reference at coarse 60s steps on same first 150 items
    items, _, _, ref_dt = _load_catalog_records(max_objects=max_obj, catalog_source="world_full")
    jd0, fr0 = datetime_to_jday(ref_dt)
    fast_pairs = {(min(e.norad_a, e.norad_b), max(e.norad_a, e.norad_b)) for e in fast.encounters}

    brute_close: set[tuple[int, int]] = set()
    for step in range(0, window_min + 1, 1):
        fr = fr0 + (step * 60.0) / 86400.0
        pos_list = []
        valid_ids = []
        for it in items:
            err, r_pos, _ = it["sat"].sgp4(jd0, fr)
            if err == 0:
                pos_list.append(r_pos)
                valid_ids.append(it["norad"])
        arr = np.asarray(pos_list, dtype=np.float64)
        diff = arr[:, None, :] - arr[None, :, :]
        dist = np.linalg.norm(diff, axis=2)
        ii, jj = np.where((np.triu(np.ones_like(dist, dtype=bool), k=1)) & (dist <= thresh_km))
        for a, b in zip(ii.tolist(), jj.tolist()):
            na, nb = valid_ids[a], valid_ids[b]
            brute_close.add((min(na, nb), max(na, nb)))

    # Every encounter detected by step-wise brute force inside thresh_km must be caught by fast engine
    assert brute_close.issubset(fast_pairs)


def test_intelligence_5_severity_and_disconnected_purple() -> None:
    # Disconnected telemetry MUST NEVER report GREEN healthy
    disc = assess_telemetry_with_xai(
        TelemetryAnomalyRequest(
            satellite_name="SAT-X",
            norad_id=25544,
            subsystem="Battery",
            parameter_name="Cell Temp",
            unit="degC",
            measured_value=None,
            telemetry_connected=False,
        )
    )
    assert disc.severity == "PURPLE"
    assert disc.physics_rule_triggered is False

    # Critical thermal breach triggers RED + recovery alternatives + 8-field XAI
    crit = assess_telemetry_with_xai(
        TelemetryAnomalyRequest(
            satellite_name="DW-SIM-SAT-07",
            norad_id=99007,
            subsystem="Battery",
            parameter_name="Cell Temp",
            unit="degC",
            measured_value=56.4,
            normal_min=5.0,
            normal_max=38.0,
            history_values=[24.0, 25.0, 26.0, 29.0, 35.0, 42.0],
            telemetry_connected=True,
        )
    )
    assert crit.severity == "RED"
    assert crit.physics_rule_triggered is True
    assert crit.isolation_forest_score is not None and 0.0 <= crit.isolation_forest_score <= 1.0
    assert len(crit.recovery_alternatives) >= 3
    assert "Battery" in crit.explanation.what_happened


def test_flight_honesty_timing_and_historical_replays() -> None:
    manifest = get_launch_manifest()
    sched = [x for x in manifest["upcoming_and_recent_launches"] if x["flight_state"] == "Scheduled launch"]
    assert sched and "Tracking unavailable" in sched[0]["tracking_status"]

    r0 = screen_ascent_trajectory(
        AscentScreenRequest(
            mission_name="Timing +0s",
            reference_epoch_utc="2026-12-11T05:10:00Z",
            timing_offset_s=0.0,
            max_catalog_objects=120,
        )
    )
    r90 = screen_ascent_trajectory(
        AscentScreenRequest(
            mission_name="Timing +90s",
            reference_epoch_utc="2026-12-11T05:10:00Z",
            timing_offset_s=90.0,
            max_catalog_objects=120,
        )
    )
    assert r0.min_miss_distance_km is not None and r90.min_miss_distance_km is not None
    assert r0.min_miss_distance_km < 5.0
    assert r90.min_miss_distance_km > r0.min_miss_distance_km * 10.0

    iridium = get_iridium_cosmos_replay()
    assert iridium["altitude_km"] == 789.0
    assert "NOT produce an immediate ground impact" in iridium["physical_honesty_note"]

    ers2 = get_ers2_historical_replay()
    assert ers2["recovery_coordinates_confirmed"] is False
    assert "NOT fabricated" in ers2["honest_uncertainty_note"]

    ocean = get_ocean_marks_bundle()
    assert math.isclose(ocean["point_nemo"]["lat_deg"], -48.876667, abs_tol=1e-4)
    assert ocean["dated_2026_offshore_sites"] == []
    assert len(ocean["archive_2023_offshore_sites"]) == 3


def test_master_api_endpoints_and_demo_bundle() -> None:
    resp = client.get("/api/v1/demos/bundle")
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["hackathon_demos"]) == 8

    resp_cdm = client.post("/api/v1/uncertainty/import-ccsds", json={"raw_text": body["sample_cdm_kvn"]})
    assert resp_cdm.status_code == 200
    assert resp_cdm.json()["has_full_6x6_covariance"] is True

    resp_flt = client.post(
        "/api/v1/flight/screen-trajectory",
        json={
            "mission_name": "CSV Test",
            "reference_epoch_utc": "2026-12-11T05:10:00Z",
            "raw_text": "t_offset_s,lat_deg,lon_deg,alt_km\n0,13.7,80.2,10\n120,14.5,81.0,180\n240,15.2,82.1,410",
            "max_catalog_objects": 50,
        },
    )
    assert resp_flt.status_code == 200
    assert resp_flt.json()["trajectory_points_checked"] == 3
