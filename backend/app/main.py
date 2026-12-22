"""Versioned FastAPI backend for DebrisWatch civilian orbital-safety simulation."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from fastapi import FastAPI, HTTPException, Query, Response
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

_BUNDLE_PATH = Path(__file__).resolve().parents[2] / "frontend" / "public" / "data" / "offline-bundle.v1.json"
_PREWARMED_SCENARIO_JSON: dict[tuple[str, str], bytes] = {}


def _load_prewarmed_scenarios() -> None:
    """Hydrate in-memory fast-path cache from the engine-generated versioned snapshot if current."""
    _PREWARMED_SCENARIO_JSON.clear()
    if not _BUNDLE_PATH.exists():
        return
    try:
        parsed = json.loads(_BUNDLE_PATH.read_text(encoding="utf-8"))
        if parsed.get("schema_version") != SCHEMA_VERSION:
            return
        for sid, by_var in parsed.get("results", {}).items():
            if not isinstance(by_var, dict):
                continue
            for var, payload in by_var.items():
                _PREWARMED_SCENARIO_JSON[(sid, var)] = json.dumps(payload).encode("utf-8")
    except Exception:
        _PREWARMED_SCENARIO_JSON.clear()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Hydrate saved deterministic scenario payloads from validated bundle without blocking startup."""
    _load_prewarmed_scenarios()
    yield
    _PREWARMED_SCENARIO_JSON.clear()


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
):
    if seed == NOISY_DEFAULT_SEED and not _PREWARMED_SCENARIO_JSON:
        _load_prewarmed_scenarios()
    if seed == NOISY_DEFAULT_SEED:
        cached_raw = _PREWARMED_SCENARIO_JSON.get((scenario_id, variant))
        if cached_raw is not None:
            return Response(content=cached_raw, media_type="application/json")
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


import os
from .world import router as world_router
from .reentry.router import router as reentry_router

app.include_router(world_router)
app.include_router(reentry_router)

if os.environ.get("DEBRISWATCH_ENABLE_MASTER", "1") != "0":
    from .master_router import master_router

    app.include_router(master_router)

if os.environ.get("DEBRISWATCH_ENABLE_AI", "1") != "0":
    from .ai.router import ai_router

    app.include_router(ai_router)
