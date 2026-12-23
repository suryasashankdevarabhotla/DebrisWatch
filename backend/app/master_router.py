"""FastAPI router for Master Integration features: 6x6 uncertainty, global screening, XAI telemetry, flight, history & demos."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .flight_history import (
    AscentScreenRequest,
    AscentScreenResponse,
    get_ers2_historical_replay,
    get_iridium_cosmos_replay,
    get_launch_manifest,
    get_master_demo_bundle,
    get_ocean_marks_bundle,
    screen_ascent_trajectory,
)
from .global_screening import (
    GlobalScreeningReport,
    GlobalScreeningRequest,
    run_global_catalog_screening,
)
from .intelligence import (
    TelemetryAnomalyRequest,
    TelemetryAnomalyResponse,
    assess_telemetry_with_xai,
)
from .ml_loader import (
    fetch_launch_library_2_upcoming,
    load_esa_kelvins_conjunction_csv,
)
from .uncertainty import (
    CCSDSParseResponse,
    UncertaintyPropagateRequest,
    UncertaintyStateSummary,
    evaluate_uncertainty_6x6,
    parse_ccsds_or_covariance,
)

master_router = APIRouter(prefix="/api/v1", tags=["master"])


class CCSDSImportRequest(BaseModel):
    raw_text: str = Field(min_length=1)


@master_router.post("/uncertainty/propagate", response_model=UncertaintyStateSummary)
def api_uncertainty_propagate(req: UncertaintyPropagateRequest) -> UncertaintyStateSummary:
    return evaluate_uncertainty_6x6(req)


@master_router.post("/uncertainty/import-ccsds", response_model=CCSDSParseResponse)
def api_uncertainty_import_ccsds(req: CCSDSImportRequest) -> CCSDSParseResponse:
    return parse_ccsds_or_covariance(req.raw_text)


@master_router.post("/screening/global", response_model=GlobalScreeningReport)
def api_screening_global(req: GlobalScreeningRequest) -> GlobalScreeningReport:
    return run_global_catalog_screening(req)


@master_router.post("/intelligence/telemetry-assess", response_model=TelemetryAnomalyResponse)
def api_telemetry_assess(req: TelemetryAnomalyRequest) -> TelemetryAnomalyResponse:
    return assess_telemetry_with_xai(req)


@master_router.get("/flight/presets")
def api_flight_presets() -> dict[str, Any]:
    return get_launch_manifest()


@master_router.post("/flight/screen-trajectory", response_model=AscentScreenResponse)
def api_flight_screen(req: AscentScreenRequest) -> AscentScreenResponse:
    try:
        return screen_ascent_trajectory(req)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@master_router.get("/history/iridium-cosmos")
def api_history_iridium_cosmos() -> dict[str, Any]:
    return get_iridium_cosmos_replay()


@master_router.get("/history/ers2")
def api_history_ers2() -> dict[str, Any]:
    return get_ers2_historical_replay()


@master_router.get("/ocean-marks")
def api_ocean_marks() -> dict[str, Any]:
    return get_ocean_marks_bundle()


@master_router.get("/demos/bundle")
def api_demos_bundle() -> dict[str, Any]:
    return get_master_demo_bundle()


@master_router.get("/flight/live-schedule")
def api_flight_live_schedule(limit: int = 10) -> dict[str, Any]:
    return fetch_launch_library_2_upcoming(limit=limit)


class ESACsvValidateRequest(BaseModel):
    raw_csv: str


@master_router.post("/intelligence/validate-esa-csv")
def api_validate_esa_csv(req: ESACsvValidateRequest) -> dict[str, Any]:
    return load_esa_kelvins_conjunction_csv(req.raw_csv)
