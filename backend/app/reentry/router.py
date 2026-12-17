"""FastAPI router exposing re-entry survival, footprint, geography overlap, and observation update endpoints."""

from __future__ import annotations

import os
from fastapi import APIRouter, HTTPException

from .footprint import compute_reentry_footprint_and_survival
from .geography import evaluate_geography_exposure
from .models import (
    REENTRY_MODEL_VERSION,
    ObservationUpdateReport,
    ObservationUpdateRequest,
    ReentryFullAnalysisResult,
    ReentrySimulationRequest,
)
from .observations import evaluate_observation_update
from .presets import get_offline_practice_bundle

router = APIRouter(prefix="/api/v1/reentry", tags=["reentry"])


def is_reentry_enabled() -> bool:
    """Additive feature switch (enabled by default; set DEBRISWATCH_ENABLE_REENTRY=0 to disable)."""
    return os.environ.get("DEBRISWATCH_ENABLE_REENTRY", "1").strip().lower() not in ("0", "false", "off")


def _require_enabled() -> None:
    if not is_reentry_enabled():
        raise HTTPException(
            status_code=503,
            detail="Re-entry & ground exposure feature is disabled by DEBRISWATCH_ENABLE_REENTRY.",
        )


@router.get("/presets")
def get_reentry_presets():
    _require_enabled()
    return get_offline_practice_bundle()


@router.post("/simulate", response_model=ReentryFullAnalysisResult)
def post_simulate_reentry(payload: ReentrySimulationRequest) -> ReentryFullAnalysisResult:
    _require_enabled()
    surv, foot = compute_reentry_footprint_and_survival(payload)
    expo = evaluate_geography_exposure(
        footprint=foot,
        custom_geojson=payload.custom_geo_layers_geojson,
        include_fictional_fixture=payload.include_fictional_exposure_fixture,
        eval_utc_str=payload.eval_utc,
    )
    gen_utc = (
        payload.eval_utc
        or (payload.entry_state.epoch_utc if payload.entry_state else None)
        or (payload.supplied_footprint.epoch_utc if payload.supplied_footprint else "2026-12-14T00:00:00Z")
    )
    return ReentryFullAnalysisResult(
        model_version=REENTRY_MODEL_VERSION,
        event_id=payload.event_id,
        object_name=payload.object_name,
        generated_utc=gen_utc,
        is_simulation=payload.is_fictional,
        survival=surv,
        footprint=foot,
        exposure=expo,
    )


@router.post("/observations", response_model=ObservationUpdateReport)
def post_evaluate_observations(payload: ObservationUpdateRequest) -> ObservationUpdateReport:
    _require_enabled()
    return evaluate_observation_update(
        event_id=payload.event_id,
        prior_footprint=payload.prior_result,
        raw_observations=payload.observations,
        observation_window_hours=payload.observation_window_hours,
    )
