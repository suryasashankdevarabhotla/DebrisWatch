"""Tests for Challenge C: adaptive risk ranking vs distance baseline and Pc unavailable separation."""

from __future__ import annotations

from backend.app.ranking import assess_conjunction_risk, assign_ranks
from backend.app.scenarios import simulate_scenario


def test_adaptive_ranking_differs_from_distance_only_baseline() -> None:
    res = simulate_scenario("replay-2-critical-conjunction", "nominal")
    beta = next(a for a in res.alerts if a.secondary_id == "DEBRIS-BETA")
    gamma = next(a for a in res.alerts if a.secondary_id == "DEBRIS-GAMMA")

    # GAMMA has slightly smaller miss distance than BETA, yet BETA has higher Pc + earlier TCA
    assert gamma.min_separation_km < beta.min_separation_km
    assert beta.adaptive_rank < gamma.adaptive_rank
    assert beta.distance_baseline_rank > gamma.distance_baseline_rank
    assert len(beta.rank_drivers) >= 2


def test_uncertain_event_distinguished_from_proven_high_risk() -> None:
    nom = assess_conjunction_risk(
        min_separation_km=0.10,
        time_to_tca_hours=3.5,
        relative_speed_km_s=12.0,
        pc=2.0e-3,
        pc_status="SIMULATED",
        data_confidence="HIGH",
        epoch_age_hours=0.5,
        sigma_rtn_km=[0.08, 0.23, 0.09],
    )
    stale = assess_conjunction_risk(
        min_separation_km=1.40,
        time_to_tca_hours=3.5,
        relative_speed_km_s=12.0,
        pc=2.0e-5,
        pc_status="SIMULATED",
        data_confidence="LOW",
        epoch_age_hours=42.0,
        sigma_rtn_km=[0.25, 7.40, 0.28],
    )
    incomplete = assess_conjunction_risk(
        min_separation_km=0.10,
        time_to_tca_hours=3.5,
        relative_speed_km_s=12.0,
        pc=None,
        pc_status="UNAVAILABLE",
        data_confidence="MISSING_UNCERTAINTY",
        epoch_age_hours=6.0,
    )
    assert nom.risk_tier == "PROVEN_HIGH_RISK"
    assert stale.risk_tier == "UNCERTAIN_REVIEW"
    assert stale.screening_priority == "CRITICAL_REVIEW"
    assert incomplete.risk_tier == "UNCERTAIN_REVIEW"
    assert incomplete.screening_priority == "CRITICAL_REVIEW"


def test_assign_ranks_deterministic() -> None:
    items = [
        {"min_separation_km": 0.5, "tca_offset_s": 5000.0, "adaptive_score": 30.0},
        {"min_separation_km": 0.8, "tca_offset_s": 1000.0, "adaptive_score": 65.0},
    ]
    ranked = assign_ranks(items)
    assert ranked[0]["adaptive_rank"] == 1
    assert ranked[0]["distance_baseline_rank"] == 2
    assert ranked[1]["adaptive_rank"] == 2
    assert ranked[1]["distance_baseline_rank"] == 1
