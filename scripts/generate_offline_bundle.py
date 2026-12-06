"""Generate static offline snapshot bundle directly from the validated backend engine."""

from __future__ import annotations

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.scenarios import export_offline_bundle  # noqa: E402


def main() -> None:
    out_path = ROOT / "frontend" / "public" / "data" / "offline-bundle.v1.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bundle = export_offline_bundle()
    out_path.write_text(bundle.model_dump_json(), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024.0
    print(f"Generated {out_path} ({size_kb:.1f} KB, schema {bundle.schema_version})")


if __name__ == "__main__":
    main()
