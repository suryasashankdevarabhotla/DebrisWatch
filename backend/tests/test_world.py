import json
from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.world import DATA, encounter_rows


def test_snapshot_catalog_and_encounter_feed():
    catalog = json.loads((DATA / "world-catalog.json").read_text())
    ids = [r["NORAD_CAT_ID"] for r in catalog["rows"]]
    assert len(set(ids)) == len(ids) and 25544 in ids
    events = json.loads((DATA / "world-events.json").read_text())["rows"]
    assert all(0 <= e["km"] <= 1 and e["speed"] >= 1 for e in events)
    assert [r["utc"] for r in events] == sorted(r["utc"] for r in events)


def test_zero_relative_speed_is_not_a_conjunction_warning():
    csv = ("NORAD_CAT_ID_1,OBJECT_NAME_1,NORAD_CAT_ID_2,OBJECT_NAME_2,TCA,TCA_RANGE,TCA_RELATIVE_SPEED\n"
           "1,One,2,Two,2026-12-11 12:00:00,0,0\n")
    assert encounter_rows(csv) == []


def test_health_feed_no_connection_and_active_threshold(monkeypatch, tmp_path):
    client = TestClient(app)
    key = "DEBRISWATCH_HEALTH_FILE"
    monkeypatch.delenv(key, raising=False)
    path = "/api/v1/world/health-reports"
    assert client.get(path).json() == {"connected": False, "reports": []}
    local = tmp_path / "health.json"
    monkeypatch.setenv(key, str(local))
    row = dict(norad_id=100001, source="Test fixture", observed="2000-01-01T00:00:00Z",
               expires="2100-01-01T00:00:00Z",
               parameters=[dict(name="temperature",value=45,upper=40,unit="C")])
    local.write_text(json.dumps({"reports":[row,dict(row, expires="2001-01-01T00:00:00Z")]}))
    reports = client.get(path).json()["reports"]
    assert len(reports) == 1 and reports[0]["cause"] is None
    assert reports[0]["parameters"][0]["value"] == 45
    assert reports[0]["estimated_damage_inr"] is None
