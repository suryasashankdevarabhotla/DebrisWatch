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
    # 1. Diagonal-only CDM (6 terms, 15 off-diagonal terms absent) must NOT be labeled full measured covariance
    cdm_diag = "\n".join([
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
    parsed_diag = parse_ccsds_or_covariance(cdm_diag)
    assert parsed_diag.valid is True
    assert parsed_diag.message_type == "CDM"
    assert parsed_diag.covariance_completeness == "DIAGONAL_ONLY"
    assert parsed_diag.has_full_6x6_covariance is False
    assert parsed_diag.uncertainty_label == "Estimated Uncertainty"
    assert parsed_diag.pc_status == "UNAVAILABLE"
    assert parsed_diag.position_sigma_m == [100.0, 200.0, 50.0]

    # 2. Full 21-term CDM with ORIGINATOR -> FULL_6X6 measured
    cdm_full = "\n".join([
        "CCSDS_CDM_VERS = 1.0",
        "ORIGINATOR = TEST-OPERATOR",
        "TCA = 2026-12-11T08:15:30Z",
        "OBJECT = OBJECT1",
        "OBJECT_NAME = TEST-SAT-A",
        "OBJECT_DESIGNATOR = 2026-001A",
        "REF_FRAME = RTN",
        "CR_R = 10000.0",
        "CT_R = -100.0", "CT_T = 40000.0",
        "CN_R = 50.0", "CN_T = 80.0", "CN_N = 2500.0",
        "CRDOT_R = 0.01", "CRDOT_T = -0.02", "CRDOT_N = 0.005", "CRDOT_RDOT = 0.04",
        "CTDOT_R = -0.01", "CTDOT_T = 0.03", "CTDOT_N = -0.002", "CTDOT_RDOT = -0.001", "CTDOT_TDOT = 0.09",
        "CNDOT_R = 0.002", "CNDOT_T = -0.003", "CNDOT_N = 0.004", "CNDOT_RDOT = 0.0001", "CNDOT_TDOT = -0.0002", "CNDOT_NDOT = 0.01",
        "OBJECT = OBJECT2",
        "OBJECT_NAME = TEST-SAT-B",
        "OBJECT_DESIGNATOR = 2026-002B",
        "REF_FRAME = RTN",
    ])
    parsed_full = parse_ccsds_or_covariance(cdm_full)
    assert parsed_full.valid is True
    assert parsed_full.has_full_6x6_covariance is True
    assert parsed_full.covariance_completeness == "FULL_6X6"
    assert parsed_full.uncertainty_label == "Measured Uncertainty"
    assert len(parsed_full.objects_parsed) == 2

    # 3. Duplicate KVN field rejected
    dup_cdm = cdm_diag + "\nCR_R = 9999.0"
    assert parse_ccsds_or_covariance(dup_cdm).valid is False

    # 4. Conflicting units rejected
    unit_conflict = "\n".join([
        "CCSDS_CDM_VERS = 1.0",
        "TCA = 2026-12-11T08:15:30Z",
        "REF_FRAME = RTN",
        "CR_R = 10000.0 [m**2]",
        "CT_T = 0.04 [km**2]",
        "CN_N = 2500.0 [m**2]",
    ])
    assert parse_ccsds_or_covariance(unit_conflict).valid is False

    # 5. Cartesian OEM covariance without state vector must NOT pretend to be RTN
    oem_cart = "\n".join([
        "CCSDS_OEM_VERS = 2.0",
        "EPOCH = 2026-12-11T08:15:30Z",
        "REF_FRAME = EME2000",
        "CX_X = 0.01",
        "CY_X = 0.0", "CY_Y = 0.04",
        "CZ_X = 0.0", "CZ_Y = 0.0", "CZ_Z = 0.02",
        "CXDOT_X = 0.0", "CXDOT_Y = 0.0", "CXDOT_Z = 0.0", "CXDOT_XDOT = 1e-6",
        "CYDOT_X = 0.0", "CYDOT_Y = 0.0", "CYDOT_Z = 0.0", "CYDOT_XDOT = 0.0", "CYDOT_YDOT = 1e-6",
        "CZDOT_X = 0.0", "CZDOT_Y = 0.0", "CZDOT_Z = 0.0", "CZDOT_XDOT = 0.0", "CZDOT_YDOT = 0.0", "CZDOT_ZDOT = 1e-6",
    ])
    parsed_oem = parse_ccsds_or_covariance(oem_cart)
    assert parsed_oem.valid is True
    assert parsed_oem.cov_6x6_rtn is None
    assert parsed_oem.has_full_6x6_covariance is False

    bad_cdm = "CCSDS_CDM_VERS = 1.0\nREF_FRAME = RTN\nCR_R = -10.0"
    parsed_bad = parse_ccsds_or_covariance(bad_cdm)
    assert parsed_bad.valid is False
    assert parsed_bad.uncertainty_label == "Uncertainty Unavailable"


def test_calsphere_90000_90001_regression_python() -> None:
    """Reproduce user-specified CALSPHERE 1 clone test: ~1.67 km at +482 s inside 15 min window."""
    import json
    from pathlib import Path
    from backend.app.global_screening import screen_omm_records_direct

    cat = json.loads(Path("frontend/public/data/world-catalog.json").read_text(encoding="utf-8"))
    tmpl = dict(cat["rows"][0])
    base = {
        **tmpl,
        "EPOCH": "2026-12-11T05:01:48.446000",
        "MEAN_MOTION": 15.0,
        "ECCENTRICITY": 0.0001,
        "RA_OF_ASC_NODE": 5.0,
        "ARG_OF_PERICENTER": 0.0,
        "MEAN_ANOMALY": 330.0,
        "BSTAR": 0.0,
        "MEAN_MOTION_DOT": 0.00000559,
        "MEAN_MOTION_DDOT": 0.0,
    }
    r0 = {**base, "NORAD_CAT_ID": 90000, "OBJECT_NAME": "TEST-90000", "INCLINATION": 52.0}
    r1 = {**base, "NORAD_CAT_ID": 90001, "OBJECT_NAME": "TEST-90001", "INCLINATION": 57.0}

    rep = screen_omm_records_direct(
        rows=[r0, r1],
        start_utc="2026-12-11T05:01:48.446Z",
        window_minutes=15,
        threshold_km=5.0,
    )
    assert rep.candidate_encounters_count >= 1
    assert rep.candidate_intervals_count >= 1
    hit = rep.encounters[0]
    assert {hit.norad_a, hit.norad_b} == {90000, 90001}
    assert 1.5 <= hit.min_separation_km <= 1.85
    assert 475.0 <= hit.tca_offset_s <= 490.0
    start = "2026-12-11T05:01:48.446Z"
    repeat = screen_omm_records_direct([r0, r1], start, 120, 20)
    assert sorted(round(e.tca_offset_s) for e in repeat.encounters) == [482, 3360, 6244]
    near = {**r1, "INCLINATION": 52.0, "MEAN_ANOMALY": 330.01}
    assert len(screen_omm_records_direct([r0, near], start, 15, 5).encounters) == 1


def test_esa_kelvins_csv_validator_event_time_split() -> None:
    from backend.app.ml_loader import load_esa_kelvins_conjunction_csv

    csv_text = "\n".join([
        "event_id,time_to_tca,risk",
        "ev1,5.0,0.01",
        "ev1,2.0,0.02",
        "ev2,6.0,0.05",
        "ev3,7.0,0.20",
        "ev4,8.0,0.10",
        "ev5,9.0,0.30",
    ])
    out = load_esa_kelvins_conjunction_csv(csv_text)
    assert out["status"] == "validated"
    assert out["total_events"] == 5
    assert out["train_events"] == 4
    assert out["test_events"] == 1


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
