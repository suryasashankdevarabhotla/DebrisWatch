"""Tests for Challenge E: Nominal, Stale, Incomplete, and Noisy robustness variants."""

from __future__ import annotations

from backend.app.scenarios import simulate_scenario


def test_stale_dilutes_pc_and_changes_priority_or_recommendation() -> None:
    nom = simulate_scenario("replay-2-critical-conjunction", "nominal")
    stale = simulate_scenario("replay-3-degraded-tracking", "stale")

    a_nom = next(a for a in nom.alerts if a.secondary_id == "DEBRIS-ALPHA")
    a_stale = next(a for a in stale.alerts if a.secondary_id == "DEBRIS-ALPHA")

    assert a_nom.pc is not None and a_stale.pc is not None
    # Older data must not automatically mean higher Pc (probability dilution)
    assert a_stale.pc < a_nom.pc
    assert a_stale.risk_tier == "UNCERTAIN_REVIEW"
    assert a_stale.data_confidence == "LOW"
    # Priority/rank or recommendation visibly changes under degraded tracking
    assert (
        stale.avoidance.recommended_option_id != nom.avoidance.recommended_option_id
        or a_stale.adaptive_rank != a_nom.adaptive_rank
        or a_stale.screening_priority != a_nom.screening_priority
    )


def test_incomplete_keeps_missing_values_missing_and_blocks_certification() -> None:
    inc = simulate_scenario("replay-3-degraded-tracking", "incomplete")
    a_inc = next(a for a in inc.alerts if a.secondary_id == "DEBRIS-ALPHA")

    assert a_inc.pc is None
    assert a_inc.pc_status == "UNAVAILABLE"
    assert a_inc.pc_label == "Pc unavailable"
    assert a_inc.uncertainty is not None
    assert a_inc.uncertainty.sigma_rtn_km is None
    assert a_inc.uncertainty.combined_covariance_eci_km2 is None
    assert inc.avoidance.recommended_option_id is None
    for opt in inc.avoidance.options:
        assert opt.post_pc is None
        assert opt.post_pc_status == "UNAVAILABLE"


def test_noisy_variant_is_deterministic_with_fixed_seed() -> None:
    run1 = simulate_scenario("replay-3-degraded-tracking", "noisy", seed=2027042)
    simulate_scenario.cache_clear()
    run2 = simulate_scenario("replay-3-degraded-tracking", "noisy", seed=2027042)
    a1 = next(a for a in run1.alerts if a.secondary_id == "DEBRIS-ALPHA")
    a2 = next(a for a in run2.alerts if a.secondary_id == "DEBRIS-ALPHA")
    assert a1.tca_utc == a2.tca_utc
    assert a1.min_separation_km == a2.min_separation_km
    assert a1.pc == a2.pc
    assert run1.avoidance.recommended_option_id == run2.avoidance.recommended_option_id
