"""Public catalogue and published conjunction screening data for the world globe."""
import csv
from datetime import datetime, timezone
import io
import json
import math
from pathlib import Path
from threading import Lock, Thread
import time
from urllib.request import Request, urlopen

from fastapi import APIRouter
from fastapi.responses import FileResponse, JSONResponse

router = APIRouter()
DATA = Path(__file__).resolve().parents[2] / "frontend/public/data"
URLS = {
    "catalog": "https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=json",
    "events": "https://celestrak.org/SOCRATES/sort-minRange.csv",
}
DEBRIS_GROUP_URLS = {
    "cosmos-2251-debris": "https://celestrak.org/NORAD/elements/gp.php?GROUP=cosmos-2251-debris&FORMAT=json",
    "fengyun-1c-debris": "https://celestrak.org/NORAD/elements/gp.php?GROUP=fengyun-1c-debris&FORMAT=json",
    "iridium-33-debris": "https://celestrak.org/NORAD/elements/gp.php?GROUP=iridium-33-debris&FORMAT=json",
}
KEYS = ("OBJECT_NAME OBJECT_ID EPOCH NORAD_CAT_ID MEAN_MOTION ECCENTRICITY INCLINATION "
        "RA_OF_ASC_NODE ARG_OF_PERICENTER MEAN_ANOMALY MEAN_MOTION_DOT MEAN_MOTION_DDOT BSTAR").split()
lock = Lock()
last_attempt = {}
cache = {}


def catalog_rows(records):
    """Deduplicate by NORAD_CAT_ID keeping the LATEST valid EPOCH."""
    result = {}
    for row in records:
        if all(k in row for k in KEYS):
            nid = int(row["NORAD_CAT_ID"])
            ep = str(row.get("EPOCH") or "")
            prev = result.get(nid)
            if prev is None or ep > str(prev.get("EPOCH") or ""):
                kept = {k: row[k] for k in KEYS}
                if "OBJECT_TYPE" in row:
                    kept["OBJECT_TYPE"] = row["OBJECT_TYPE"]
                if "SOURCE_GROUP" in row:
                    kept["SOURCE_GROUP"] = row["SOURCE_GROUP"]
                result[nid] = kept
    if not result:
        raise ValueError("Empty catalogue")
    return list(result.values())


def fetch_debris_groups():
    """Fetch the three primary CelesTrak fragmentation debris groups cleanly (returns counts & failures)."""
    combined = []
    status = {}
    for grp, url in DEBRIS_GROUP_URLS.items():
        try:
            with urlopen(Request(url, headers={"User-Agent": "DebrisWatch/1.1 public orbital education"}), timeout=25) as response:
                rows = json.loads(response.read().decode("utf-8-sig"))
                for r in rows:
                    r.setdefault("OBJECT_TYPE", "DEBRIS")
                    r["SOURCE_GROUP"] = grp
                combined.extend(rows)
                status[grp] = {"ok": True, "count": len(rows), "source": url}
        except (OSError, ValueError, KeyError) as exc:
            status[grp] = {"ok": False, "count": 0, "error": str(exc), "source": url}
    return combined, status


def encounter_rows(raw):
    reader = csv.DictReader(io.StringIO(raw))
    if not {"TCA", "TCA_RANGE", "TCA_RELATIVE_SPEED", "NORAD_CAT_ID_1", "NORAD_CAT_ID_2"}.issubset(reader.fieldnames or []):
        raise ValueError("Unexpected screening feed")
    events = {}
    for row in reader:
        distance, speed = float(row["TCA_RANGE"]), float(row["TCA_RELATIVE_SPEED"])
        # Product display filter; stationary/docked pairs aren't collision alerts.
        if not (0 <= distance <= 1 and math.isfinite(speed) and speed >= 1):
            continue
        when = datetime.fromisoformat(row["TCA"]).replace(tzinfo=timezone.utc).isoformat()
        a, b = int(row["NORAD_CAT_ID_1"]), int(row["NORAD_CAT_ID_2"])
        events[(min(a,b), max(a,b), when)] = dict(a=a, b=b, nameA=row["OBJECT_NAME_1"],
            nameB=row["OBJECT_NAME_2"], utc=when, km=distance, speed=speed)
    return sorted(events.values(), key=lambda e: e["utc"])


def fetch_snapshot(kind):
    with urlopen(Request(URLS[kind], headers={"User-Agent": "DebrisWatch/1.1 public orbital education"}), timeout=35) as response:
        raw = response.read().decode("utf-8-sig")
    rows = catalog_rows(json.loads(raw)) if kind == "catalog" else encounter_rows(raw)
    return dict(captured=datetime.now(timezone.utc).isoformat(), source=URLS[kind], rows=rows)


def refresh(kind):
    try:
        result = fetch_snapshot(kind)
        with lock:
            cache[kind] = result
    except (OSError, ValueError, KeyError):
        pass  # Keep the last successful dated snapshot.


def world_feed(kind):
    with lock:
        if time.monotonic() - last_attempt.get(kind, -float("inf")) >= 7200:
            last_attempt[kind] = time.monotonic()
            Thread(target=refresh, args=(kind,), daemon=True).start()
        result = cache.get(kind)
    headers = {"Cache-Control": "no-store"}
    if result is not None:
        return JSONResponse(result, headers=headers)
    return FileResponse(DATA / f"world-{kind}.json", media_type="application/json", headers=headers)


@router.get("/api/v1/world/catalog")
def world_catalog():
    return world_feed("catalog")


@router.get("/api/v1/world/events")
def world_events():
    return world_feed("events")

@router.get("/api/v1/world/health-reports")
def health_reports():
    """Read an operator-maintained local JSON file. Never infer failures from orbit elements."""
    import os
    from pydantic import ValidationError
    from .world_health import HealthFeed
    path = os.environ.get("DEBRISWATCH_HEALTH_FILE")
    headers = {"Cache-Control": "no-store"}
    if not path:
        return JSONResponse({"connected": False, "reports": []}, headers=headers)
    try:
        feed = HealthFeed.model_validate_json(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError, ValidationError):
        return JSONResponse({"detail":"Health data unavailable"}, status_code=503, headers=headers)
    now = datetime.now(timezone.utc)
    warnings, monitoring = [], []
    for item in feed.reports:
        if not item.observed <= now < item.expires:
            continue
        deviations = [p for p in item.parameters if
                      (p.lower is not None and p.value < p.lower) or
                      (p.upper is not None and p.value > p.upper)]
        if item.issue or deviations or item.damage_status in ("confirmed", "suspected"):
            warning = item.model_dump(mode="json")
            warnings.append(warning)
        elif item.parameters:
            monitoring.append(item.model_dump(mode="json"))
    return JSONResponse({"connected": True, "reports": warnings, "monitoring": monitoring}, headers=headers)


@router.get("/api/v1/world/debris-groups")
def world_debris_groups():
    """Fetch CelesTrak fragmentation debris groups (cosmos-2251, fengyun-1c, iridium-33) without fabricating rows."""
    rows, status = fetch_debris_groups()
    deduped = catalog_rows(rows) if rows else []
    ok_count = sum(1 for v in status.values() if v["ok"])
    return JSONResponse(
        {
            "captured": datetime.now(timezone.utc).isoformat(),
            "groups_status": status,
            "groups_succeeded": ok_count,
            "groups_total": len(DEBRIS_GROUP_URLS),
            "count": len(deduped),
            "rows": deduped,
            "note": (
                "Fetched live CelesTrak fragmentation debris groups (latest epoch kept per NORAD ID)."
                if ok_count == len(DEBRIS_GROUP_URLS)
                else "Partial or offline debris-group fetch; missing groups are NOT synthesized."
            ),
        },
        headers={"Cache-Control": "no-store"},
    )
