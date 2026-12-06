"""Tests for versioned FastAPI routes, offline bundle schema, and custom TLE error handling."""

from __future__ import annotations

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.schemas import SCHEMA_VERSION

client = TestClient(app)


def test_health_and_scenarios_listing() -> None:
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    assert r.json()["schema_version"] == SCHEMA_VERSION
    assert r.json()["simulation_only"] is True

    r_list = client.get("/api/v1/scenarios")
    assert r_list.status_code == 200
    ids = [item["scenario_id"] for item in r_list.json()]
    assert "replay-1-harmless-crossing" in ids
    assert "replay-2-critical-conjunction" in ids
    assert "replay-3-degraded-tracking" in ids
    assert "public-tle-catalog" in ids


def test_scenario_endpoint_and_public_tle_pc_unavailable() -> None:
    r = client.get("/api/v1/scenarios/public-tle-catalog?variant=nominal")
    assert r.status_code == 200
    data = r.json()
    assert data["schema_version"] == SCHEMA_VERSION
    assert len(data["objects"]) >= 25
    for alert in data["alerts"]:
        assert alert["pc"] is None
        assert alert["pc_status"] == "UNAVAILABLE"
        assert alert["pc_label"] == "Pc unavailable"


def test_custom_tle_rejects_malformed_input_with_422() -> None:
    r = client.post(
        "/api/v1/screen/custom",
        json={
            "primary_name": "TEST-SAT",
            "primary_line1": "1 25544U 98067A   26339.58527719  .00008110  00000+0  15126-3 0  9999",  # bad checksum
            "primary_line2": "2 25544  51.6300 171.8451 0007313  97.7065 262.4754 15.49733082598321",
            "secondary_tles_text": "1 48274U 21035A   26339.43265460  .00022282  00000+0  27045-3 0  9995\n2 48274  41.4712   1.2774 0008253 359.6585   0.4247 15.60035577319915",
        },
    )
    assert r.status_code == 422
    assert r.json()["detail"]["code"] == "CHECKSUM_MISMATCH"
