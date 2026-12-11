"""Versioned FastAPI backend for DebrisWatch civilian orbital-safety simulation."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .health import evaluate_health_telemetry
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
    HealthFeedEvalRequest,
    HealthFeedEvaluationResult,
    OfflineBundle,
    ScenarioSimulationResult,
    ScenarioSummary,
    TrackingVariant,
)
from .tle import SGP4PropagationError, TLEValidationError

@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Warm default catalog in background after socket bind so /health answers immediately."""
    task = asyncio.create_task(asyncio.to_thread(simulate_scenario, "public-tle-catalog", "nominal"))
    try:
        yield
    finally:
        if not task.done():
            task.cancel()


app = FastAPI(
    title="DebrisWatch Orbital Safety API",
    version=SCHEMA_VERSION,
    description=(
        "Civilian orbital-safety simulation API (SGP4 + DOP853 J2/Drag + 2D B-plane Pc + "
        "simulated RTN avoidance). All avoidance actions are simulated; never connects to real spacecraft."
    ),
    lifespan=lifespan,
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


@app.post("/api/v1/health-feed/evaluate", response_model=HealthFeedEvaluationResult)
def post_evaluate_health_feed(payload: HealthFeedEvalRequest) -> HealthFeedEvaluationResult:
    try:
        eval_dt = datetime.fromisoformat(payload.evaluation_utc.replace("Z", "+00:00")).astimezone(
            timezone.utc
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid evaluation_utc: {exc}") from exc
    return evaluate_health_telemetry(
        records=payload.records,
        evaluation_utc=eval_dt,
        feed_connected=payload.feed_connected,
    )
