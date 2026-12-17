"""Deterministic scientific, geometric, edge-case, and API tests for Re-entry & Ground Exposure."""

from __future__ import annotations

from datetime import timezone
from fastapi.testclient import TestClient
import pytest

from backend.app.main import app
from backend.app.reentry.atmosphere import check_domain_support, evaluate_component_trial
from backend.app.reentry.footprint import compute_reentry_footprint_and_survival
from backend.app.reentry.geography import (
    _geojson_to_shape_segments,
    exact_intersection_area_km2,
    exact_union_area_km2,
    evaluate_geography_exposure,
)
from backend.app.reentry.models import (
    ComponentSpec,
    EntryStateInput,
    ImportedSampleInput,
    ReentrySimulationRequest,
)
from backend.app.reentry.observations import evaluate_observation_update
from backend.app.reentry.presets import (
    build_coastal_exercise_request,
    build_dateline_ocean_request,
    build_insufficient_manifest_request,
    get_offline_practice_bundle,
)

client = TestClient(app)


def test_missing_spacecraft_properties_returns_unavailable():
    req = build_insufficient_manifest_request()
    surv, foot = compute_reentry_footprint_and_survival(req)
    assert surv.status == "SURVIVAL_ESTIMATE_UNAVAILABLE"
    assert surv.headline == "Survival estimate unavailable"
    assert surv.surviving_component_count is None
    assert len(surv.missing_inputs) >= 1
    assert foot.status == "UNAVAILABLE"


def test_invalid_covariance_rejected_cleanly():
    bad_entry = EntryStateInput(
        epoch_utc="2026-12-14T10:00:00Z",
        lat_deg=15.5,
        lon_deg=81.0,
        altitude_km=120.0,
        speed_km_s=7.5,
        flight_path_angle_deg=-1.6,
        azimuth_deg=40.0,
        covariance_eci_km2=[
            [10.0, 20.0, 0.0],
            [20.0, 5.0, 0.0],
            [0.0, 0.0, 4.0],
        ],  # determinant negative -> non-PSD!
    )
    msg = check_domain_support(bad_entry)
    assert msg is not None and "positive definite" in msg.lower()


def test_unsupported_altitude_stopped_with_explanation():
    req = build_coastal_exercise_request(n_trials=12)
    req.entry_state.altitude_km = 420.0  # LEO orbital altitude -> SGP4 must never extend to street impact
    surv, foot = compute_reentry_footprint_and_survival(req)
    assert foot.status == "UNSUPPORTED_DOMAIN"
    assert foot.unsupported_reason is not None and "200" in foot.unsupported_reason
    assert surv.status == "SURVIVAL_ESTIMATE_UNAVAILABLE"


def test_no_survivors_burnup_case_and_mass_conservation():
    req = build_dateline_ocean_request(all_demise=True)
    req.n_trials = 24
    surv, foot = compute_reentry_footprint_and_survival(req)
    assert surv.status == "ESTIMATED"
    assert surv.surviving_component_count == 0
    assert surv.surviving_mass_max_kg == 0.0
    assert surv.demised_component_count == 2
    assert surv.mass_conservation_error_kg < 1e-6
    assert foot.surviving_impact_trials == 0
    assert foot.burnup_trials == 24
    assert len(foot.contours) == 0


def test_coastal_survival_mass_conservation_and_repeatability():
    req1 = build_coastal_exercise_request(include_fictional_exposure_fixture=True, n_trials=40)
    req2 = build_coastal_exercise_request(include_fictional_exposure_fixture=True, n_trials=40)
    s1, f1 = compute_reentry_footprint_and_survival(req1)
    s2, f2 = compute_reentry_footprint_and_survival(req2)

    assert s1.status == "ESTIMATED"
    assert s1.surviving_component_count >= 1
    assert s1.demised_component_count >= 1
    assert s1.mass_conservation_error_kg < 1e-6
    # Deterministic seed repeatability
    assert s1.surviving_mass_median_kg == s2.surviving_mass_median_kg
    assert f1.contours[0].geojson_geometry == f2.contours[0].geojson_geometry
    # Sample percentages only shown when N >= 24 and tracked honestly
    assert [c.level_label for c in f1.contours] == ["50%", "90%", "95%"]
    for c in f1.contours:
        assert c.measured_sample_fraction is not None
        assert c.measured_sample_fraction >= (c.requested_pct or 0) / 100.0 - 1e-4


def test_failed_trial_accounting_on_suborbital_loft():
    # Component launched with near-zero steep upward FPA fails to hit ground in max_t if forced, or verify failed_trials counter works cleanly
    outcome = evaluate_component_trial(
        comp=ComponentSpec(
            component_id="c1",
            name="Heavy Ceramic Shield",
            shape="sphere",
            material="SIC",
            mass_kg=500.0,
            diameter_m=0.8,
        ),
        breakup_lat_deg=16.0,
        breakup_lon_deg=81.0,
        breakup_alt_km=78.0,
        breakup_speed_m_s=11500.0,  # Hyperbolic escape -> fails to re-enter ground within window!
        breakup_fpa_deg=1.9,
        breakup_az_deg=45.0,
        epoch_utc="2026-12-14T10:00:00Z",
        rho_mult=1.0,
        heat_mult=1.0,
        wind_east_m_s=0.0,
        wind_north_m_s=0.0,
    )
    assert outcome.failed is True


def test_split_footprints_from_bimodal_imported_samples():
    # Two separated impact clusters (~220 km apart)
    samples = []
    for i in range(16):
        samples.append(
            ImportedSampleInput(
                sample_id=f"A-{i}",
                timestamp_utc="2026-12-14T10:05:00Z",
                lat_deg=16.0 + (i % 4) * 0.04,
                lon_deg=82.0 + (i // 4) * 0.04,
                surviving_mass_kg=12.0,
            )
        )
        samples.append(
            ImportedSampleInput(
                sample_id=f"B-{i}",
                timestamp_utc="2026-12-14T10:07:00Z",
                lat_deg=18.2 + (i % 4) * 0.04,
                lon_deg=83.8 + (i // 4) * 0.04,
                surviving_mass_kg=45.0,
            )
        )
    req = ReentrySimulationRequest(
        event_id="sim-split",
        components=[],
        imported_samples=samples,
    )
    _, foot = compute_reentry_footprint_and_survival(req)
    assert foot.split_corridor_count == 2
    assert foot.contours[-1].geojson_geometry["type"] == "MultiPolygon"
    assert len(foot.contours[-1].geojson_geometry["coordinates"]) == 2


def test_antimeridian_crossing_splits_polygon_cleanly():
    req = build_dateline_ocean_request(all_demise=False)
    req.n_trials = 36
    _, foot = compute_reentry_footprint_and_survival(req)
    assert foot.crosses_antimeridian is True
    assert len(foot.contours) >= 1
    geom = foot.contours[-1].geojson_geometry
    assert geom["type"] == "MultiPolygon"
    for poly in geom["coordinates"]:
        for ring in poly:
            for lon, lat in ring:
                assert -180.0 <= lon <= 180.0
                assert -90.0 <= lat <= 90.0


def test_ocean_only_vs_missing_coverage_and_point_nemo():
    req_ocean = build_dateline_ocean_request(all_demise=False)
    req_ocean.n_trials = 36
    _, foot = compute_reentry_footprint_and_survival(req_ocean)

    # Without polygon coverage -> COVERAGE_UNAVAILABLE
    expo_missing = evaluate_geography_exposure(foot, custom_geojson=None, include_fictional_fixture=False)
    assert expo_missing.overall_status == "COVERAGE_UNAVAILABLE"
    assert expo_missing.residential_status == "COVERAGE_UNAVAILABLE"
    assert expo_missing.point_nemo_reference_km is not None and expo_missing.point_nemo_reference_km > 0

    # With water-only Pacific polygon and country/residential coverage containing zero land inside footprint
    ocean_layer = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"feature_id": "pac-water", "name": "North Pacific", "layer_kind": "water"},
                "geometry": {"type": "Polygon", "coordinates": [[[168.0, 10.0], [180.0, 10.0], [180.0, 30.0], [168.0, 30.0], [168.0, 10.0]]]},
            },
            {
                "type": "Feature",
                "properties": {"feature_id": "pac-water-east", "name": "North Pacific East", "layer_kind": "water"},
                "geometry": {"type": "Polygon", "coordinates": [[[-180.0, 10.0], [-165.0, 10.0], [-165.0, 30.0], [-180.0, 30.0], [-180.0, 10.0]]]},
            },
            {
                "type": "Feature",
                "properties": {"feature_id": "far-res", "name": "Distant City Block", "layer_kind": "residential"},
                "geometry": {"type": "Polygon", "coordinates": [[[100.0, 10.0], [100.2, 10.0], [100.2, 10.2], [100.0, 10.2], [100.0, 10.0]]]},
            },
        ],
    }
    expo_water = evaluate_geography_exposure(foot, custom_geojson=ocean_layer)
    assert expo_water.water_overlap_km2 is not None and expo_water.water_overlap_km2 > 0
    assert expo_water.residential_status == "NO_MAPPED_OVERLAP_FOUND"
    assert expo_water.residential_overlap_km2 == 0.0


def test_exact_union_prevents_double_counting_and_preserves_holes_and_stale_rigs():
    # Analytical check: two overlapping squares sharing 50% area inside a bigger box
    lat0, lon0 = 17.0, 82.25
    big = _geojson_to_shape_segments(
        {"type": "Polygon", "coordinates": [[[82.0, 16.8], [82.5, 16.8], [82.5, 17.2], [82.0, 17.2], [82.0, 16.8]]]},
        lat0,
        lon0,
    )
    sq_a = _geojson_to_shape_segments(
        {"type": "Polygon", "coordinates": [[[82.10, 16.90], [82.30, 16.90], [82.30, 17.00], [82.10, 17.00], [82.10, 16.90]]]},
        lat0,
        lon0,
    )
    sq_b = _geojson_to_shape_segments(
        {"type": "Polygon", "coordinates": [[[82.20, 16.90], [82.40, 16.90], [82.40, 17.00], [82.20, 17.00], [82.20, 16.90]]]},
        lat0,
        lon0,
    )
    # Polygon with a lake hole inside sq_a bounds
    with_hole = _geojson_to_shape_segments(
        {
            "type": "Polygon",
            "coordinates": [
                [[82.10, 16.90], [82.30, 16.90], [82.30, 17.00], [82.10, 17.00], [82.10, 16.90]],
                [[82.15, 16.92], [82.25, 16.92], [82.25, 16.98], [82.15, 16.98], [82.15, 16.92]],
            ],
        },
        lat0,
        lon0,
    )
    area_a = exact_intersection_area_km2(big, sq_a)
    area_b = exact_intersection_area_km2(big, sq_b)
    area_union = exact_intersection_area_km2(big, sq_a + sq_b)
    # Overlap of A and B is [82.20, 82.30] (exact half of each square) -> union ~ 1.5 * area_a < area_a + area_b
    assert area_union < area_a + area_b
    assert abs(area_union - 1.5 * area_a) < 1.0
    assert exact_union_area_km2(with_hole) < area_a * 0.75

    # Full coastal exercise fixture checks overlapping parcels + stale rig + 2023 archive separation
    req = build_coastal_exercise_request(include_fictional_exposure_fixture=True, n_trials=48)
    _, foot = compute_reentry_footprint_and_survival(req)
    expo = evaluate_geography_exposure(foot, include_fictional_fixture=True, eval_utc_str="2026-12-14T10:15:00Z")
    res_check = expo.geometry_metrics["residential_unioned_vs_raw_sum_km2"]
    assert res_check["unioned_km2"] is not None
    assert res_check["unioned_km2"] <= res_check["raw_feature_sum_km2"]
    if expo.offshore_assets:
        stale_flags = {a.feature_id: a.is_stale for a in expo.offshore_assets}
        if "fix-rig-stale" in stale_flags:
            assert stale_flags["fix-rig-stale"] is True
        if "fix-rig-fresh" in stale_flags:
            assert stale_flags["fix-rig-fresh"] is False


def test_observation_import_audit_conflict_and_insufficient_cases():
    bundle = get_offline_practice_bundle()
    coastal_foot = bundle["presets"]["sim-coastal-kakinada"]["footprint"]
    packs = bundle["observation_packs"]

    # 1. Compatible GeoJSON/JSON + excluded duplicates/wrong-event
    compat_rep = evaluate_observation_update("sim-coastal-kakinada", coastal_foot, packs["compatible"])
    assert compat_rep.status == "UPDATED_NARROWED"
    assert compat_rep.observations_used_count == 3
    assert compat_rep.excluded_count == 2
    codes = {e.code for e in compat_rep.excluded_reports}
    assert codes == {"DUPLICATE_OBSERVATION", "WRONG_EVENT_ID"}
    assert compat_rep.revised_area_km2 < compat_rep.original_area_km2

    # 2. Conflicting reports must expand/split cleanly rather than collapse
    conflict_rep = evaluate_observation_update("sim-coastal-kakinada", coastal_foot, packs["conflicting"])
    assert conflict_rep.conflict_detected is True
    assert conflict_rep.status == "EXPANDED_OR_SPLIT_CONFLICT"
    assert conflict_rep.revised_area_km2 >= conflict_rep.original_area_km2

    # 3. Insufficient / invalid coordinates keep prior footprint unchanged
    insuff_rep = evaluate_observation_update("sim-coastal-kakinada", coastal_foot, packs["insufficient"])
    assert insuff_rep.status == "ADDITIONAL_OBSERVATIONS_REQUIRED"
    assert insuff_rep.headline == "Additional observations required"
    assert insuff_rep.revised_area_km2 == insuff_rep.original_area_km2
    assert insuff_rep.excluded_reports[0].code == "INVALID_COORDINATES"


def test_api_reentry_routes_feature_switch_and_ers2_integrity(monkeypatch):
    resp = client.get("/api/v1/reentry/presets")
    assert resp.status_code == 200
    data = resp.json()
    assert data["historical_ers2_reference"]["is_simulation"] is False
    assert "UNAVAILABLE" in data["historical_ers2_reference"]["recovery_coordinates_status"]

    # Live simulation POST roundtrip
    sim_resp = client.post(
        "/api/v1/reentry/simulate",
        json=build_coastal_exercise_request(include_fictional_exposure_fixture=True, n_trials=30).model_dump(),
    )
    assert sim_resp.status_code == 200
    body = sim_resp.json()
    assert body["is_simulation"] is True
    assert body["survival"]["mass_conservation_error_kg"] < 1e-6

    # Feature switch reversibility test
    monkeypatch.setenv("DEBRISWATCH_ENABLE_REENTRY", "0")
    off_resp = client.get("/api/v1/reentry/presets")
    assert off_resp.status_code == 503
    # Existing health & scenarios stay intact when feature switch is off!
    assert client.get("/api/v1/health").status_code == 200
