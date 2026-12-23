"""Optional reproducible external dataset loaders (ESA Kelvins CDM / anomaly benchmarks, Launch Library 2, WorldPop/Weather).

Kept strictly separate from core physics-based screening so offline orbital safety screening
works deterministically with zero external dependencies or fabricated accuracy metrics.
"""

from __future__ import annotations

import csv
from datetime import datetime, timezone
import io
import json
from typing import Any, Optional
from urllib.request import Request, urlopen

import numpy as np


def fetch_launch_library_2_upcoming(limit: int = 10, timeout_s: float = 8.0) -> dict[str, Any]:
    """Fetch upcoming civilian launches from public Launch Library 2 API (never fabricates rocket positions)."""
    url = f"https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit={max(1, min(limit, 25))}"
    try:
        with urlopen(Request(url, headers={"User-Agent": "DebrisWatch/1.1 civilian orbital education"}), timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        items = []
        for row in data.get("results") or []:
            pad = row.get("pad") or {}
            loc = pad.get("location") or {}
            mission = row.get("mission") or {}
            rocket = (row.get("rocket") or {}).get("configuration") or {}
            items.append({
                "launch_id": str(row.get("id") or ""),
                "mission_name": str(row.get("name") or mission.get("name") or "Unnamed launch"),
                "rocket_name": str(rocket.get("full_name") or rocket.get("name") or "Unknown vehicle"),
                "organization": str((row.get("launch_service_provider") or {}).get("name") or "Unknown"),
                "launch_site": str(loc.get("name") or pad.get("name") or "Unknown pad"),
                "lat_deg": float(pad["latitude"]) if pad.get("latitude") is not None else None,
                "lon_deg": float(pad["longitude"]) if pad.get("longitude") is not None else None,
                "scheduled_utc": str(row.get("net") or ""),
                "flight_state": "Scheduled launch",
                "tracking_status": "Tracking unavailable (schedule only — no live ascent telemetry)",
                "published_target_orbit": str((mission.get("orbit") or {}).get("name") or "Unspecified"),
                "matched_norad_id": None,
                "source": "Launch Library 2 (thespacedevs.com)",
            })
        return {
            "status": "ok",
            "fetched_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "source_url": url,
            "launches": items,
            "note": "Schedules NEVER generate live rocket coordinates.",
        }
    except Exception as exc:
        return {
            "status": "unavailable",
            "fetched_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "source_url": url,
            "launches": [],
            "error": str(exc),
            "note": "Offline or API unreachable — live launch schedule unavailable (no launches fabricated).",
        }


def load_esa_kelvins_conjunction_csv(raw_csv: str, time_col: str = "time_to_tca", event_col: str = "event_id", label_col: str = "risk") -> dict[str, Any]:
    """Validate & split an imported ESA Kelvins CDM dataset strictly by event_id and chronological order (no leakage)."""
    text = raw_csv.strip()
    if not text:
        return {"status": "unavailable", "reason": "Empty CSV supplied; dataset not bundled locally."}
    reader = csv.DictReader(io.StringIO(text))
    fields = set(reader.fieldnames or [])
    required = {event_col, time_col, label_col}
    if not required.issubset(fields):
        return {
            "status": "invalid",
            "reason": f"Missing required columns {sorted(required - fields)}. Found: {sorted(fields)}.",
        }
    events: dict[str, list[dict[str, str]]] = {}
    for row in reader:
        eid = str(row.get(event_col) or "").strip()
        if eid:
            events.setdefault(eid, []).append(row)
    if len(events) < 2:
        return {"status": "invalid", "reason": "At least 2 distinct events required for leakage-free event/time split."}

    # Sort events deterministically by earliest available time value & split 80/20 by event_id (never splitting rows of same event)
    sorted_eids = sorted(
        events.keys(),
        key=lambda eid: min(float(r.get(time_col) or 0.0) for r in events[eid]),
    )
    cut = max(1, int(round(0.8 * len(sorted_eids))))
    train_eids = sorted_eids[:cut]
    test_eids = sorted_eids[cut:]
    y_test = [float(r[label_col]) for eid in test_eids for r in events[eid] if r.get(label_col) not in (None, "")]
    return {
        "status": "validated",
        "total_events": len(sorted_eids),
        "train_events": len(train_eids),
        "test_events": len(test_eids),
        "test_rows": len(y_test),
        "test_label_mean": round(float(np.mean(y_test)), 5) if y_test else None,
        "split_policy": "Strict event_id-grouped chronological split (zero future leakage across same conjunction).",
        "note": "Physics-based screening remains primary; ML import metrics are reported honestly without synthetic training.",
    }
