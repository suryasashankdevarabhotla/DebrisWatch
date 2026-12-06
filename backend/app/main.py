"""Versioned FastAPI backend for DebrisWatch civilian orbital-safety simulation."""

from __future__ import annotations

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .robustness import NOISY_DEFAULT_SEED
from .scenarios import (
    SCENARIO_CATALOG,
    export_offline_bundle,
    screen_custom_tle_request,
    simulate_scenario,
)
from .schemas import (
    SCHEMA_VERSION,
    CustomTLEScreenRequest,
    OfflineBundle,
    ScenarioSimulationResult,
    ScenarioSummary,
    TrackingVariant,
)
from .tle import SGP4PropagationError, TLEValidationError

app = FastAPI(
    title="DebrisWatch Orbital Safety API",
    version=SCHEMA_VERSION,
    description=(
        "Civilian orbital-safety simulation API (SGP4 + DOP853 J2/Drag + 2D B-plane Pc + "
        "simulated RTN avoidance). All avoidance actions are simulated; never connects to real spacecraft."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/api/v1/health")
def health() -> dict:
    return {
        "status": "ok",
        "schema_version": SCHEMA_VERSION,
        "simulation_only": True,
    }


@app.get("/api/v1/scenarios", response_model=list[ScenarioSummary])
def list_scenarios() -> list[ScenarioSummary]:
    return SCENARIO_CATALOG


@app.get("/api/v1/scenarios/{scenario_id}", response_model=ScenarioSimulationResult)
def get_scenario_simulation(
    scenario_id: str,
    variant: TrackingVariant = Query(default="nominal"),
    seed: int = Query(default=NOISY_DEFAULT_SEED),
) -> ScenarioSimulationResult:
    try:
        return simulate_scenario(scenario_id=scenario_id, variant=variant, seed=seed)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (TLEValidationError, SGP4PropagationError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/v1/bundle", response_model=OfflineBundle)
def get_offline_bundle() -> OfflineBundle:
    return export_offline_bundle()


@app.post("/api/v1/screen/custom", response_model=ScenarioSimulationResult)
def post_custom_tle_screen(payload: CustomTLEScreenRequest) -> ScenarioSimulationResult:
    try:
        return screen_custom_tle_request(payload)
    except TLEValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "code": exc.code,
                "line_number": exc.line_number,
                "field": exc.field,
                "message": exc.message,
            },
        ) from exc
    except SGP4PropagationError as exc:
        raise HTTPException(
            status_code=422,
            detail={"code": f"SGP4_ERR_{exc.error_code}", "message": str(exc)},
        ) from exc
