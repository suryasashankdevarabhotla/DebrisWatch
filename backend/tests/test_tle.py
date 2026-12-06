"""Tests for Challenge A: TLE parsing, validation, malformed inputs, and SGP4 errors."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import pytest

from backend.app.tle import (
    SGP4PropagationError,
    TLEValidationError,
    compute_tle_checksum,
    parse_tle_catalog,
    sgp4_state_teme,
    validate_and_parse_tle,
)

ISS_NAME = "ISS (ZARYA)"
ISS_L1 = "1 25544U 98067A   26339.58527719  .00008110  00000+0  15126-3 0  9994"
ISS_L2 = "2 25544  51.6300 171.8451 0007313  97.7065 262.4754 15.49733082598321"


def test_public_tle_snapshot_parses_cleanly() -> None:
    snap_path = Path(__file__).resolve().parent.parent / "data" / "public_tle_snapshot.tle"
    items = parse_tle_catalog(snap_path.read_text(encoding="utf-8"))
    assert len(items) >= 25
    ids = {item.norad_id for item in items}
    assert 25544 in ids
    assert 42063 in ids


def test_checksum_and_epoch_parsing() -> None:
    parsed = validate_and_parse_tle(ISS_L1, ISS_L2, ISS_NAME)
    assert parsed.norad_id == 25544
    assert parsed.epoch_utc.year == 2026
    assert abs(parsed.inclination_deg - 51.63) < 1e-4
    assert compute_tle_checksum(ISS_L1) == 4
    assert compute_tle_checksum(ISS_L2) == 1


@pytest.mark.parametrize(
    ("l1", "l2", "expected_code"),
    [
        (ISS_L1[:-1] + "9", ISS_L2, "CHECKSUM_MISMATCH"),
        (ISS_L1, ISS_L2[:-1] + "9", "CHECKSUM_MISMATCH"),
        (ISS_L1[:60], ISS_L2, "LINE1_LENGTH"),
        ("9" + ISS_L1[1:], ISS_L2, "LINE1_PREFIX"),
        (ISS_L1, "1" + ISS_L2[1:], "LINE2_PREFIX"),
        (
            "1 99999U 98067A   26339.58527719  .00008110  00000+0  15126-3 0  999"
            + str(compute_tle_checksum("1 99999U 98067A   26339.58527719  .00008110  00000+0  15126-3 0  9990")),
            ISS_L2,
            "CATNR_MISMATCH",
        ),
    ],
)
def test_malformed_tles_raise_structured_validation_error(
    l1: str, l2: str, expected_code: str
) -> None:
    with pytest.raises(TLEValidationError) as exc_info:
        validate_and_parse_tle(l1, l2, "BAD-SAT")
    assert exc_info.value.code == expected_code


def test_empty_tle_catalog_rejected() -> None:
    with pytest.raises(TLEValidationError) as exc_info:
        parse_tle_catalog("   \n  ")
    assert exc_info.value.code == "EMPTY_INPUT"


def test_sgp4_propagation_error_raised_explicitly_on_decayed_orbit() -> None:
    # Construct valid-checksum TLE with extreme drag / decaying mean motion far in the future
    base_l1 = "1 90001U 26001A   26001.00000000  .09000000  00000+0  99999-0 0  999"
    base_l2 = "2 90001  51.6000 100.0000 0010000  90.0000 180.0000 16.5000000000001"
    l1 = base_l1 + str(compute_tle_checksum(base_l1 + "0"))
    l2 = base_l2 + str(compute_tle_checksum(base_l2 + "0"))
    parsed = validate_and_parse_tle(l1, l2, "DECAY-TEST")
    far_future = parsed.epoch_utc + timedelta(days=3650)
    with pytest.raises(SGP4PropagationError) as exc_info:
        sgp4_state_teme(parsed.satrec, far_future, parsed.name)
    assert exc_info.value.error_code != 0
