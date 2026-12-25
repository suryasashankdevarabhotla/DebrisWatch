"""Read the versioned, precomputed exercises used by the globe and BRUNO."""
from functools import lru_cache
import json
from pathlib import Path
from .schemas import SCHEMA_VERSION

_BUNDLE = Path(__file__).resolve().parents[2] / "frontend/public/data/offline-bundle.v1.json"


@lru_cache(maxsize=1)
def _read(stamp: int, size: int) -> dict[tuple[str, str], bytes]:
    bundle = json.loads(_BUNDLE.read_bytes())
    if bundle.get("schema_version") != SCHEMA_VERSION:
        return {}
    return {
        (sid, variant): json.dumps(payload).encode()
        for sid, variants in bundle["results"].items()
        for variant, payload in variants.items()
        if payload.get("schema_version") == SCHEMA_VERSION
        and payload.get("scenario_id") == sid and payload.get("tracking_variant") == variant
    }


def saved_scenarios() -> dict[tuple[str, str], bytes]:
    try:
        stat = _BUNDLE.stat()
        return _read(stat.st_mtime_ns, stat.st_size)
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return {}
