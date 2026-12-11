"""Regression tests for DebrisWatch v2 features: Alpha-5 IDs, multi-pass IDs, per-alert binding, and health feed."""

from __future__ import annotations

from datetime import datetime, timezone
from fastapi.testclient import TestClient

from backend.app.health import evaluate_health_telemetry
from backend.app.main import app
from backend.app.scenarios import simulate_scenario
from backend.app.schemas import TelemetryRecordInput
from backend.app.tle import compute_tle_checksum, decode_norad_id, validate_and_parse_tle

client = TestClient(app)


def test_alpha5_six_digit_norad_id_and_cospar_parsing() -> None:
    assert decode_norad_id("A0001") == 100001
    assert decode_norad_id("25544") == 25544
    b1 = "1 B1234U 26042B   26339.58527719  .00008110  00000+0  15126-3 0  999"
    b2 = "2 B1234  51.6300 171.8451 0007313  97.7065 262.4754 15.4973308259832"
    l1 = b1 + str(compute_tle_checksum(b1 + "0"))
    l2 = b2 + str(compute_tle_checksum(b2 + "0"))
    parsed = validate_and_parse_tle(l1, l2, "ALPHA5-TEST")
    assert parsed.norad_id == 111234
    assert parsed.intl_designator == "2026-042B"
    assert 90.0 <= parsed.orbital_period_min <= 96.0


def test_same_pair_multiple_passes_have_unique_ids_and_per_alert_avoidance_binding() -> None:
    res = simulate_scenario("replay-2-critical-conjunction", "nominal")

    # 1. All alerts must have unique event IDs encoding pair + TCA timestamp
    alert_ids = [a.alert_id for a in res.alerts]
    assert len(alert_ids) == len(set(alert_ids))

    # 2. DEBRIS-BETA passes twice cleanly in Replay 2 with distinct TCA timestamps
    beta_passes = [a for a in res.alerts if a.secondary_id == "DEBRIS-BETA"]
    assert len(beta_passes) >= 2
    assert len({b.tca_utc for b in beta_passes}) == len(beta_passes)
    assert len({b.alert_id for b in beta_passes}) == len(beta_passes)

    # 3. Per-alert maneuver binding: DEBRIS-BETA never shows DEBRIS-ALPHA's Option A
    alpha = next(a for a in res.alerts if a.secondary_id == "DEBRIS-ALPHA")
    beta_tight = min(beta_passes, key=lambda b: b.min_separation_km)
    beta_far = max(beta_passes, key=lambda b: b.min_separation_km)

    alpha_av = res.avoidance_by_alert[alpha.alert_id]
    beta_tight_av = res.avoidance_by_alert[beta_tight.alert_id]
    beta_far_av = res.avoidance_by_alert[beta_far.alert_id]

    assert alpha_av.target_alert_id == alpha.alert_id
    assert alpha_av.recommended_option_id == "burn_prograde_a"
    assert beta_tight_av.target_alert_id == beta_tight.alert_id
    assert beta_tight_av.recommended_option_id == "beta_prograde_1"
    assert beta_tight_av.recommended_option_id != alpha_av.recommended_option_id
    assert not any("burn_prograde_a" == o.option_id for o in beta_tight_av.options)
    assert beta_far_av.supported is False

    # 4. Variant comparisons are scoped per alert
    assert alpha.alert_id in res.variant_comparison_by_alert
    assert beta_tight.alert_id in res.variant_comparison_by_alert
    assert res.variant_comparison_by_alert[beta_tight.alert_id][0].recommended_option_label != res.variant_comparison_by_alert[alpha.alert_id][0].recommended_option_label


def test_public_catalog_plots_all_objects_and_supports_multi_pass_sgp4_pairs() -> None:
    res = simulate_scenario("public-tle-catalog", "nominal")
    assert res.catalog_total_count >= 30
    assert res.catalog_plotted_count == len(res.objects)
    assert res.catalog_failed_count == 0
    assert res.catalog_fetch_utc == "2026-12-06T06:07:30Z"
    assert res.health_feed_status == "DISCONNECTED"

    # At least one public pair appears twice over 24h with distinct TCAs & alert_ids
    pair_counts: dict[tuple[str, str], list] = {}
    for al in res.alerts:
        pair = tuple(sorted((al.primary_id, al.secondary_id)))
        pair_counts.setdefault(pair, []).append(al)
    multi = [alist for alist in pair_counts.values() if len(alist) >= 2]
    assert len(multi) >= 1
    assert multi[0][0].tca_utc != multi[0][1].tca_utc
    assert multi[0][0].alert_id != multi[0][1].alert_id


def test_health_telemetry_dedup_unknown_cause_and_expiry() -> None:
    # Disconnected feed -> Health data unavailable
    disc = evaluate_health_telemetry([], datetime(2026, 12, 6, 8, 0, tzinfo=timezone.utc), feed_connected=False)
    assert disc.feed_status == "DISCONNECTED"
    assert "unavailable" in disc.status_message.lower()

    rec_base = TelemetryRecordInput(
        object_id="TLE-25544",
        norad_id=25544,
        satellite_name="ISS (ZARYA)",
        parameter_name="Bus Voltage",
        measured_value=23.2,
        unit="V",
        permitted_min=26.0,
        permitted_max=32.0,
        observation_utc="2026-12-06T07:30:00Z",
        expires_utc="2026-12-06T09:00:00Z",
        source="Test Telemetry Feed (Simulated)",
        operator_cause=None,
    )
    rec_dup = rec_base.model_copy(update={"observation_utc": "2026-12-06T07:45:00Z"})

    # Before expiry -> deduplicated single alert with "Cause under investigation"
    res1 = evaluate_health_telemetry(
        [rec_base, rec_dup], datetime(2026, 12, 6, 8, 0, tzinfo=timezone.utc), feed_connected=True
    )
    assert len(res1.active_alerts) == 1
    assert res1.deduplicated_count == 1
    assert res1.active_alerts[0].cause_display == "Cause under investigation"

    # After expiry -> active alert disappears cleanly
    res2 = evaluate_health_telemetry(
        [rec_base], datetime(2026, 12, 6, 9, 5, tzinfo=timezone.utc), feed_connected=True
    )
    assert len(res2.active_alerts) == 0
    assert res2.expired_count == 1

    # API endpoint roundtrip check
    r = client.post(
        "/api/v1/health-feed/evaluate",
        json={
            "evaluation_utc": "2026-12-06T08:00:00Z",
            "feed_connected": True,
            "records": [rec_base.model_dump()],
        },
    )
    assert r.status_code == 200
    assert len(r.json()["active_alerts"]) == 1
