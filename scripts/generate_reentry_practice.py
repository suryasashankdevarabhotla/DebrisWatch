"""Generate deterministic offline practice snapshot JSON for DebrisWatch Re-entry & Ground Exposure."""

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.reentry.presets import get_offline_practice_bundle


def main() -> None:
    bundle = get_offline_practice_bundle()
    out_path = ROOT / "frontend" / "public" / "data" / "reentry-practice.v1.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(bundle, separators=(",", ":")), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024.0
    print(f"[generate_reentry_practice] Wrote {out_path} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
