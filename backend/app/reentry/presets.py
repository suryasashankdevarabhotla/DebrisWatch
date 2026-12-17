"""Versioned, deterministic offline/online practice presets and observation exercises."""

from __future__ import annotations

from functools import lru_cache
from typing import Any

from .footprint import compute_reentry_footprint_and_survival
from .geography import evaluate_geography_exposure
from .models import (
    REENTRY_MODEL_VERSION,
    ComponentSpec,
    EntryStateInput,
    ReentryFullAnalysisResult,
    ReentrySimulationRequest,
    SuppliedEllipseInput,
)
from .observations import evaluate_observation_update


def build_coastal_exercise_request(
    include_fictional_exposure_fixture: bool = True,
    n_trials: int = 84,
) -> ReentrySimulationRequest:
    """Synthetic spacecraft SIM-SAT-4 trajectory crossing coastal sector near Kakinada (FICTIONAL)."""
    return ReentrySimulationRequest(
        event_id="sim-coastal-kakinada",
        object_name="SIM-SAT-4 (Fictional Exercise)",
        norad_id=None,
        is_fictional=True,
        mode="simulation",
        seed=2027101,
        n_trials=n_trials,
        breakup_altitude_km=78.0,
        breakup_sigma_km=2.8,
        wind_sigma_m_s=18.0,
        atmospheric_density_sigma_pct=15.0,
        entry_state=EntryStateInput(
            epoch_utc="2026-12-14T10:00:00Z",
            lat_deg=8.4,
            lon_deg=73.4,
            altitude_km=108.0,
            speed_km_s=7.45,
            flight_path_angle_deg=-2.35,
            azimuth_deg=44.0,
            pos_sigma_along_km=16.0,
            pos_sigma_cross_km=5.5,
            vel_sigma_m_s=14.0,
            state_provenance="supplied",
            uncertainty_provenance="assumed",
        ),
        components=[
            ComponentSpec(
                component_id="comp-ti-tank",
                name="Propellant Pressurant Tank",
                shape="sphere",
                material="TI_6AL_4V",
                quantity=1,
                mass_kg=48.0,
                diameter_m=0.62,
                critical=True,
                mass_provenance="supplied",
                material_provenance="supplied",
                geometry_provenance="supplied",
                thermal_provenance="assumed",
            ),
            ComponentSpec(
                component_id="comp-ss-wheel",
                name="Reaction Wheel Rotor",
                shape="cylinder",
                material="SS_316",
                quantity=1,
                mass_kg=34.0,
                diameter_m=0.38,
                length_m=0.22,
                critical=True,
                mass_provenance="supplied",
                material_provenance="supplied",
                geometry_provenance="derived",
                thermal_provenance="assumed",
            ),
            ComponentSpec(
                component_id="comp-al-bus",
                name="Avionics Housing Panel",
                shape="flat_plate",
                material="AL_6061",
                quantity=1,
                mass_kg=10.0,
                diameter_m=1.10,
                length_m=1.40,
                area_m2=1.45,
                mass_provenance="supplied",
                material_provenance="supplied",
                geometry_provenance="supplied",
                thermal_provenance="assumed",
            ),
            ComponentSpec(
                component_id="comp-al-solar",
                name="Solar Array Wing",
                shape="flat_plate",
                material="AL_6061",
                quantity=2,
                mass_kg=8.0,
                diameter_m=1.50,
                length_m=2.20,
                area_m2=3.20,
                mass_provenance="assumed",
                material_provenance="supplied",
                geometry_provenance="supplied",
                thermal_provenance="assumed",
            ),
            ComponentSpec(
                component_id="comp-cfrp-baffle",
                name="Optical Baffle Shell",
                shape="cylinder",
                material="AL_6061",
                quantity=1,
                mass_kg=4.5,
                diameter_m=0.95,
                length_m=1.50,
                area_m2=1.40,
                mass_provenance="supplied",
                material_provenance="assumed",
                geometry_provenance="supplied",
                thermal_provenance="assumed",
            ),
        ],
        include_fictional_exposure_fixture=include_fictional_exposure_fixture,
        eval_utc="2026-12-14T10:15:00Z",
    )


def build_insufficient_manifest_request() -> ReentrySimulationRequest:
    """Case with missing component properties and unsupported orbit inputs -> refuses estimation."""
    return ReentrySimulationRequest(
        event_id="sim-insufficient-data",
        object_name="UNSPECIFIED-DEBRIS-TLE (Practice Missing Data)",
        is_fictional=True,
        mode="simulation",
        seed=2027102,
        n_trials=48,
        entry_state=EntryStateInput(
            epoch_utc="2026-12-14T10:00:00Z",
            lat_deg=14.20,
            lon_deg=79.80,
            altitude_km=120.0,
            speed_km_s=7.60,
            flight_path_angle_deg=-1.50,
            azimuth_deg=45.0,
        ),
        components=[
            ComponentSpec(
                component_id="unk-1",
                name="Unknown Payload Body",
                shape=None,
                material="UNKNOWN",
                mass_kg=None,
                mass_provenance="assumed",
                material_provenance="assumed",
            )
        ],
        eval_utc="2026-12-14T10:15:00Z",
    )


def build_dateline_ocean_request(all_demise: bool = False) -> ReentrySimulationRequest:
    """Pacific crossing the +-180 antimeridian with zero mapped land overlap."""
    comps = (
        [
            ComponentSpec(
                component_id="d4d-shell",
                name="Thin Aluminum Bus Structure",
                shape="flat_plate",
                material="AL_6061",
                quantity=2,
                mass_kg=7.5,
                diameter_m=1.4,
                length_m=1.9,
                area_m2=2.8,
            )
        ]
        if all_demise
        else [
            ComponentSpec(
                component_id="pac-tank",
                name="High-Melt Spherical Vessel",
                shape="sphere",
                material="TI_6AL_4V",
                quantity=1,
                mass_kg=52.0,
                diameter_m=0.60,
            ),
            ComponentSpec(
                component_id="pac-panel",
                name="Aluminum Deck Plate",
                shape="flat_plate",
                material="AL_6061",
                quantity=1,
                mass_kg=14.0,
                diameter_m=1.40,
                length_m=1.60,
                area_m2=2.20,
            ),
        ]
    )
    return ReentrySimulationRequest(
        event_id="sim-ocean-dateline",
        object_name="PACIFIC-CROSS-DEMO (Antimeridian)",
        is_fictional=True,
        mode="simulation",
        seed=2027103,
        n_trials=64,
        entry_state=EntryStateInput(
            epoch_utc="2026-12-14T11:00:00Z",
            lat_deg=14.2,
            lon_deg=164.5,
            altitude_km=108.0,
            speed_km_s=7.50,
            flight_path_angle_deg=-2.35,
            azimuth_deg=66.0,
            pos_sigma_along_km=22.0,
            pos_sigma_cross_km=7.0,
        ),
        components=comps,
        include_fictional_exposure_fixture=False,
        eval_utc="2026-12-14T11:15:00Z",
    )


def build_supplied_kakinada_request() -> ReentrySimulationRequest:
    """Explicit manual ellipse named 'Supplied footprint' (NOT a calculated prediction)."""
    return ReentrySimulationRequest(
        event_id="sim-supplied-kakinada",
        object_name="KAKINADA-MANUAL-ENVELOPE (Fictional Supplied)",
        is_fictional=True,
        mode="supplied_footprint",
        supplied_footprint=SuppliedEllipseInput(
            label="Fictional Supplied Ellipse — Kakinada Exercise",
            epoch_utc="2026-12-14T10:09:00Z",
            center_lat_deg=16.97,
            center_lon_deg=82.23,
            semi_major_km=24.0,
            semi_minor_km=11.0,
            azimuth_deg=38.0,
            source="Exercise Manual Footprint (Not a Physics Calculation)",
            dataset_date_utc="2026-12-14T00:00:00Z",
            is_simulation=True,
        ),
        include_fictional_exposure_fixture=True,
        eval_utc="2026-12-14T10:15:00Z",
    )


def build_practice_observation_packs(footprint_dict: dict[str, Any]) -> dict[str, Any]:
    """Generate offline/online practice observations centered on computed footprint mean."""
    lat_rng = footprint_dict.get("plausible_lat_range_deg") or [16.85, 17.08]
    lon_rng = footprint_dict.get("plausible_lon_range_deg") or [82.12, 82.34]
    c_lat = round(0.5 * (lat_rng[0] + lat_rng[1]), 4)
    c_lon = round(0.5 * (lon_rng[0] + lon_rng[1]), 4)
    t_win = footprint_dict.get("time_window_start_utc") or "2026-12-14T10:08:00Z"

    compatible = [
        {
            "obs_id": "PRAC-OBS-01",
            "event_id": "sim-coastal-kakinada",
            "obs_type": "measured_position",
            "timestamp_utc": t_win,
            "source": "Exercise Radar Tracking Site (Fictional)",
            "status": "independently_confirmed",
            "lat_deg": round(c_lat + 0.012, 5),
            "lon_deg": round(c_lon - 0.010, 5),
            "accuracy_km": 4.2,
            "accuracy_unit": "km",
            "quality_flag": "GOOD",
        },
        {
            "obs_id": "PRAC-OBS-02",
            "event_id": "sim-coastal-kakinada",
            "obs_type": "measured_position",
            "timestamp_utc": t_win,
            "source": "Coastal Acoustic Station B (Fictional)",
            "status": "reported",
            "lat_deg": round(c_lat + 0.018, 5),
            "lon_deg": round(c_lon - 0.005, 5),
            "accuracy_km": 5800.0,
            "accuracy_unit": "m",
            "quality_flag": "GOOD",
        },
        {
            "obs_id": "PRAC-SIGHT-03",
            "event_id": "sim-coastal-kakinada",
            "obs_type": "bearing_sighting",
            "timestamp_utc": t_win,
            "source": "Optical Camera Bearing (Fictional)",
            "status": "reported",
            "lat_deg": round(c_lat - 0.35, 5),
            "lon_deg": round(c_lon - 0.35, 5),
            "bearing_deg": 43.0,
            "bearing_accuracy_deg": 4.5,
            "accuracy_unit": "deg",
            "max_range_km": 95.0,
            "quality_flag": "GOOD",
        },
        # Duplicate entry (excluded cleanly in audit trail)
        {
            "obs_id": "PRAC-OBS-01",
            "event_id": "sim-coastal-kakinada",
            "obs_type": "measured_position",
            "timestamp_utc": t_win,
            "source": "Exercise Radar Tracking Site (Fictional)",
            "status": "reported",
            "lat_deg": round(c_lat + 0.012, 5),
            "lon_deg": round(c_lon - 0.010, 5),
            "accuracy_km": 4.2,
            "accuracy_unit": "km",
        },
        # Wrong event entry (excluded cleanly in audit trail)
        {
            "obs_id": "PRAC-WRONG-EVT",
            "event_id": "some-other-reentry-event",
            "obs_type": "measured_position",
            "timestamp_utc": t_win,
            "source": "Unrelated Feed",
            "lat_deg": c_lat,
            "lon_deg": c_lon,
            "accuracy_km": 5.0,
            "accuracy_unit": "km",
        },
    ]

    conflicting = [
        {
            "obs_id": "CONF-NORTH",
            "event_id": "sim-coastal-kakinada",
            "obs_type": "measured_position",
            "timestamp_utc": t_win,
            "source": "Station North (Fictional)",
            "status": "reported",
            "lat_deg": round(c_lat + 0.65, 5),
            "lon_deg": round(c_lon + 0.45, 5),
            "accuracy_km": 6.0,
            "accuracy_unit": "km",
        },
        {
            "obs_id": "CONF-SOUTH",
            "event_id": "sim-coastal-kakinada",
            "obs_type": "measured_position",
            "timestamp_utc": t_win,
            "source": "Station South (Fictional)",
            "status": "reported",
            "lat_deg": round(c_lat - 0.55, 5),
            "lon_deg": round(c_lon - 0.48, 5),
            "accuracy_km": 6.5,
            "accuracy_unit": "km",
        },
    ]

    invalid_only = [
        {
            "obs_id": "BAD-COORD",
            "event_id": "sim-coastal-kakinada",
            "obs_type": "measured_position",
            "timestamp_utc": t_win,
            "source": "Faulty Sensor",
            "lat_deg": 124.5,
            "lon_deg": 82.0,
            "accuracy_km": 5.0,
            "accuracy_unit": "km",
        }
    ]

    return {
        "compatible": compatible,
        "conflicting": conflicting,
        "insufficient": invalid_only,
    }


def build_preset_result(req: ReentrySimulationRequest) -> ReentryFullAnalysisResult:
    surv, foot = compute_reentry_footprint_and_survival(req)
    expo = evaluate_geography_exposure(
        footprint=foot,
        custom_geojson=req.custom_geo_layers_geojson,
        include_fictional_fixture=req.include_fictional_exposure_fixture,
        eval_utc_str=req.eval_utc,
    )
    return ReentryFullAnalysisResult(
        model_version=REENTRY_MODEL_VERSION,
        event_id=req.event_id,
        object_name=req.object_name,
        generated_utc=req.eval_utc or "2026-12-14T10:15:00Z",
        is_simulation=req.is_fictional,
        survival=surv,
        footprint=foot,
        exposure=expo,
    )


@lru_cache(maxsize=1)
def get_offline_practice_bundle() -> dict[str, Any]:
    """Build deterministic precomputed offline practice bundle for instant online/offline access."""
    coastal_req = build_coastal_exercise_request(include_fictional_exposure_fixture=True, n_trials=84)
    coastal_res = build_preset_result(coastal_req)
    coastal_dump = coastal_res.model_dump()
    obs_packs = build_practice_observation_packs(coastal_dump["footprint"])
    coastal_compat_obs = evaluate_observation_update(
        event_id=coastal_res.event_id,
        prior_footprint=coastal_dump["footprint"],
        raw_observations=obs_packs["compatible"],
    ).model_dump()
    coastal_conflict_obs = evaluate_observation_update(
        event_id=coastal_res.event_id,
        prior_footprint=coastal_dump["footprint"],
        raw_observations=obs_packs["conflicting"],
    ).model_dump()
    coastal_insuff_obs = evaluate_observation_update(
        event_id=coastal_res.event_id,
        prior_footprint=coastal_dump["footprint"],
        raw_observations=obs_packs["insufficient"],
    ).model_dump()

    insuff_res = build_preset_result(build_insufficient_manifest_request()).model_dump()
    dateline_res = build_preset_result(build_dateline_ocean_request(all_demise=False)).model_dump()
    supplied_res = build_preset_result(build_supplied_kakinada_request()).model_dump()

    ers2_reference = {
        "event_id": "hist-ers2-reference",
        "object_name": "ERS-2 (1995-021A · NORAD 23560)",
        "reentry_window_utc": "2024-02-21T17:17:00Z (historical North Pacific decay)",
        "source": "ESA Space Debris Office / public historical summary",
        "recovery_coordinates_status": "UNAVAILABLE — no verified ground recovery coordinates reported; never fabricated.",
        "is_simulation": False,
        "disclaimer": (
            "Historical contextual record only. Kept strictly free of invented ground recovery points, "
            "and separate from fictional coastal practice exercises."
        ),
    }

    return {
        "schema_version": "1.0.0",
        "model_version": REENTRY_MODEL_VERSION,
        "generated_utc": "2026-12-14T10:15:00Z",
        "presets": {
            "sim-coastal-kakinada": coastal_dump,
            "sim-insufficient-data": insuff_res,
            "sim-ocean-dateline": dateline_res,
            "sim-supplied-kakinada": supplied_res,
        },
        "observation_packs": obs_packs,
        "precomputed_observation_updates": {
            "compatible": coastal_compat_obs,
            "conflicting": coastal_conflict_obs,
            "insufficient": coastal_insuff_obs,
        },
        "historical_ers2_reference": ers2_reference,
    }
