"""Generate static offline Master Integration demo bundle for 100% offline hackathon demos."""

from __future__ import annotations

import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.flight_history import get_master_demo_bundle  # noqa: E402
from backend.app.global_screening import GlobalScreeningRequest, run_global_catalog_screening  # noqa: E402
from backend.app.intelligence import TelemetryAnomalyRequest, assess_telemetry_with_xai  # noqa: E402
from backend.app.uncertainty import (  # noqa: E402
    UncertaintyPropagateRequest,
    evaluate_uncertainty_6x6,
    parse_ccsds_or_covariance,
)


def main() -> None:
    out_path = ROOT / "frontend" / "public" / "data" / "master-bundle.v1.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)

    bundle = get_master_demo_bundle()

    # Include precomputed global screening snapshot (500-object fast snapshot + public 32-object snapshot)
    bundle["cached_global_screening"] = run_global_catalog_screening(
        GlobalScreeningRequest(window_minutes=60, threshold_km=15.0, max_objects=500, catalog_source="world_full")
    ).model_dump()

    # Include precomputed 6x6 uncertainty state from bundled CDM sample
    cdm_parsed = parse_ccsds_or_covariance(bundle["sample_cdm_kvn"])
    bundle["sample_cdm_parsed"] = cdm_parsed.model_dump()
    bundle["sample_uncertainty_6x6"] = evaluate_uncertainty_6x6(
        UncertaintyPropagateRequest(
            object_id="2024-042A",
            object_name="SENTINEL-EDU-1",
            epoch_utc="2026-12-11T05:00:00Z",
            r_eci_km=[6918.137, 0.0, 0.0],
            v_eci_km_s=[0.0, 7.59, 0.0],
            cov_6x6_rtn=cdm_parsed.cov_6x6_rtn,
            horizon_hours=6.0,
            data_age_hours=1.5,
            uncertainty_label="Simulated Uncertainty",
            source="DebrisWatch Bundled Training CDM (6x6 RTN CW STM)",
        )
    ).model_dump()

    # Include precomputed DEMO 8 XAI telemetry assessment
    bundle["sample_telemetry_xai"] = assess_telemetry_with_xai(
        TelemetryAnomalyRequest(**bundle["demo_battery_anomaly"])
    ).model_dump()

    out_path.write_text(json.dumps(bundle), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024.0
    print(f"Generated {out_path} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
