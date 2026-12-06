"""Tests for Challenge D: simulated avoidance without TLE edits, re-screening, and constraints."""

from __future__ import annotations

from backend.app.scenarios import simulate_scenario


def test_avoidance_selects_lowest_cost_qualifying_and_rejects_unsafe_options() -> None:
    res = simulate_scenario("replay-2-critical-conjunction", "nominal")
    assert res.avoidance.supported is True
    assert res.avoidance.recommended_option_id == "burn_prograde_a"

    opts = {o.option_id: o for o in res.avoidance.options}
    assert opts["no_action"].is_baseline is True
    assert opts["no_action"].status == "REJECTED"

    assert opts["burn_prograde_a"].status == "RECOMMENDED"
    assert opts["burn_prograde_a"].delta_v_magnitude_m_s < opts["burn_radial_normal_b"].delta_v_magnitude_m_s

    # Option C triggers a genuine secondary conjunction during re-screening
    assert opts["burn_retrograde_c"].status == "REJECTED"
    assert any(s.violates_safety_threshold for s in opts["burn_retrograde_c"].secondary_encounters)
    assert any("Secondary re-screening failed" in r for r in opts["burn_retrograde_c"].rejection_reasons)

    # Option D violates fuel budget + mission constraints
    assert opts["burn_excess_d"].status == "REJECTED"
    assert not opts["burn_excess_d"].mission_impact_acceptable
    assert any("fuel-use proxy" in r for r in opts["burn_excess_d"].rejection_reasons)


def test_avoidance_never_edits_public_tles() -> None:
    res = simulate_scenario("replay-2-critical-conjunction", "nominal")
    # Primary civilian satellite uses numerical RK45_J2_DRAG, never TLE modification
    prim = next(o for o in res.objects if o.object_id == res.primary_object_id)
    assert prim.propagation_model == "RK45_J2_DRAG"
    assert prim.tle_line1 is None
    assert prim.tle_line2 is None

    # Public TLE catalog strictly disables avoidance
    pub = simulate_scenario("public-tle-catalog", "nominal")
    assert pub.avoidance.supported is False
    assert pub.avoidance.options == []
