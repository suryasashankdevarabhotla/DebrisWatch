"""Fetch and store a dated, curated public CelesTrak GP TLE snapshot for DebrisWatch.

All data comes from CelesTrak public GP endpoints (https://celestrak.org).
Used strictly for civilian orbital-safety playback and attribution.
"""

from __future__ import annotations

import json
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "backend" / "data"

SOURCES = [
    ("stations", "PAYLOAD", [25544, 48274, 49044, 53239]),  # ISS, Tianhe, Nauka, Wentian
    ("weather", "PAYLOAD", [28654, 33591, 43013, 54234]),   # NOAA 18, NOAA 19, NOAA 20, NOAA 21
    ("resource", "PAYLOAD", [39084, 40697, 42063, 49260]),  # Landsat 8, Sentinel-2A, Sentinel-2B, Landsat 9
    ("cosmos-2251-debris", "DEBRIS", None),                 # Take first 6 debris fragments
    ("fengyun-1c-debris", "DEBRIS", None),                  # Take first 6 debris fragments
    ("iridium-33-debris", "DEBRIS", None),                  # Take first 4 debris fragments
    ("cosmos-1408-debris", "DEBRIS", None),                 # Take all available (2)
]

# Well-known public rocket bodies (SL-16 R/B, CZ-2C R/B, Falcon 9 / Delta II R/B) via CATNR
ROCKET_BODIES = [22220, 25407, 26070, 27006]


def fetch_tle_text(url: str) -> list[tuple[str, str, str]]:
    req = urllib.request.Request(url, headers={"User-Agent": "DebrisWatch-AICUXORA2027/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8", errors="strict")
    lines = [ln.rstrip() for ln in raw.splitlines() if ln.strip()]
    triplets: list[tuple[str, str, str]] = []
    i = 0
    while i + 2 < len(lines):
        if lines[i + 1].startswith("1 ") and lines[i + 2].startswith("2 "):
            triplets.append((lines[i].strip(), lines[i + 1].strip(), lines[i + 2].strip()))
            i += 3
        else:
            i += 1
    return triplets


def catnr_from_line1(line1: str) -> int:
    return int(line1[2:7].strip())


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    snapshot_utc = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    selected: dict[int, dict] = {}

    for group, obj_type, allow_catnrs in SOURCES:
        url = f"https://celestrak.org/NORAD/elements/gp.php?GROUP={group}&FORMAT=tle"
        triplets = fetch_tle_text(url)
        added = 0
        for name, l1, l2 in triplets:
            catnr = catnr_from_line1(l1)
            if catnr in selected:
                continue
            if allow_catnrs is not None and catnr not in allow_catnrs:
                continue
            # For debris groups, skip the parent intact payload (only keep DEB entries or skip first intact)
            if obj_type == "DEBRIS" and "DEB" not in name.upper():
                continue
            selected[catnr] = {
                "norad_id": catnr,
                "name": name,
                "object_type": obj_type,
                "source": f"CelesTrak GP Public Snapshot ({group})",
                "source_url": url,
                "snapshot_utc": snapshot_utc,
                "line1": l1,
                "line2": l2,
            }
            added += 1
            if allow_catnrs is None:
                limit = 6 if group in ("cosmos-2251-debris", "fengyun-1c-debris") else 4
                if added >= limit:
                    break

    for catnr in ROCKET_BODIES:
        url = f"https://celestrak.org/NORAD/elements/gp.php?CATNR={catnr}&FORMAT=tle"
        try:
            triplets = fetch_tle_text(url)
        except Exception:
            triplets = []
        for name, l1, l2 in triplets:
            cid = catnr_from_line1(l1)
            if cid not in selected:
                selected[cid] = {
                    "norad_id": cid,
                    "name": name,
                    "object_type": "ROCKET BODY",
                    "source": f"CelesTrak GP Public Snapshot (CATNR={cid})",
                    "source_url": url,
                    "snapshot_utc": snapshot_utc,
                    "line1": l1,
                    "line2": l2,
                }

    ordered = list(selected.values())
    tle_out = []
    meta_out = {
        "snapshot_utc": snapshot_utc,
        "attribution": "Orbital element sets sourced from CelesTrak (https://celestrak.org) public GP catalog on 2026-12-06 UTC.",
        "count": len(ordered),
        "objects": [],
    }
    for item in ordered:
        tle_out.append(f"{item['name']}\n{item['line1']}\n{item['line2']}")
        meta_out["objects"].append({
            "norad_id": item["norad_id"],
            "name": item["name"],
            "object_type": item["object_type"],
            "source": item["source"],
            "snapshot_utc": item["snapshot_utc"],
        })

    (DATA_DIR / "public_tle_snapshot.tle").write_text("\n".join(tle_out) + "\n", encoding="utf-8")
    (DATA_DIR / "public_tle_metadata.json").write_text(json.dumps(meta_out, indent=2) + "\n", encoding="utf-8")
    print(f"Saved {len(ordered)} public TLE objects at {snapshot_utc}")


if __name__ == "__main__":
    main()
