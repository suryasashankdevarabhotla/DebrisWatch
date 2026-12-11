"""TLE parsing, Modulo-10 checksum validation, and explicit SGP4 propagation errors."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import math
from sgp4.api import Satrec, jday

MU_EARTH_KM3_S2 = 398600.4418
RE_EARTH_KM = 6378.137
# Official NORAD/USSPACECOM Alpha-5 leading characters (I and O intentionally omitted)
ALPHA5_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ"


def decode_norad_id(raw: str) -> int:
    """Decode standard 5-digit, 6-digit numeric, or USSPACECOM Alpha-5 NORAD IDs."""
    token = raw.strip().upper()
    if not token:
        raise TLEValidationError("INVALID_CATNR", f"Empty NORAD catalog ID: {raw!r}", field="norad_id")
    if token.isdigit():
        return int(token)
    if len(token) == 5 and token[0] in ALPHA5_CHARS and token[1:].isdigit():
        prefix = 10 + ALPHA5_CHARS.index(token[0])
        return prefix * 10000 + int(token[1:])
    raise TLEValidationError("INVALID_CATNR", f"Non-numeric or invalid Alpha-5 NORAD ID: {raw!r}", field="norad_id")


def format_intl_designator(raw_desig: str) -> str | None:
    """Convert TLE columns 9..17 (e.g. '98067A  ') to standard COSPAR ID ('1998-067A')."""
    token = raw_desig.strip()
    if len(token) < 5 or not token[:2].isdigit():
        return None
    yy = int(token[:2])
    year = 1900 + yy if yy >= 57 else 2000 + yy
    return f"{year}-{token[2:]}"


SGP4_ERROR_MESSAGES: dict[int, str] = {
    1: "Mean eccentricity out of range (e >= 1.0 or e < -0.001)",
    2: "Mean motion less than zero (n < 0)",
    3: "Perturbed eccentricity out of range (e < 0.0 or e > 1.0)",
    4: "Semi-latus rectum less than zero",
    5: "Epoch orbital elements are sub-orbital",
    6: "Satellite has decayed",
}


class TLEValidationError(ValueError):
    """Structured error raised when a Two-Line Element set fails validation."""

    def __init__(self, code: str, message: str, line_number: int | None = None, field: str | None = None) -> None:
        self.code = code
        self.line_number = line_number
        self.field = field
        self.message = message
        super().__init__(f"[{code}] {message}")


class SGP4PropagationError(RuntimeError):
    """Raised explicitly when SGP4 returns a non-zero error status."""

    def __init__(self, error_code: int, object_name: str, utc_str: str) -> None:
        self.error_code = error_code
        detail = SGP4_ERROR_MESSAGES.get(error_code, f"Unknown SGP4 error code {error_code}")
        super().__init__(f"SGP4 error {error_code} for {object_name} at {utc_str}: {detail}")


@dataclass(frozen=True)
class ParsedTLE:
    name: str
    norad_id: int
    norad_raw: str
    intl_designator: str | None
    classification: str
    line1: str
    line2: str
    epoch_utc: datetime
    inclination_deg: float
    raan_deg: float
    eccentricity: float
    argp_deg: float
    mean_anomaly_deg: float
    mean_motion_rev_day: float
    orbital_period_min: float
    semi_major_axis_km: float
    apogee_km: float
    perigee_km: float
    bstar: float
    satrec: Satrec


def compute_tle_checksum(line: str) -> int:
    """Compute standard NORAD Modulo-10 checksum over characters 0..67."""
    total = 0
    for ch in line[:68]:
        if ch.isdigit():
            total += int(ch)
        elif ch == "-":
            total += 1
    return total % 10


def _parse_tle_epoch(epoch_str: str) -> datetime:
    if len(epoch_str) < 5:
        raise TLEValidationError("INVALID_EPOCH", f"Malformed epoch field: {epoch_str!r}", line_number=1, field="epoch")
    try:
        yy = int(epoch_str[:2])
        doy = float(epoch_str[2:])
    except ValueError as exc:
        raise TLEValidationError("INVALID_EPOCH", f"Non-numeric epoch field: {epoch_str!r}", line_number=1, field="epoch") from exc
    if not (1.0 <= doy < 367.0):
        raise TLEValidationError("INVALID_EPOCH", f"Day-of-year out of [1, 367): {doy}", line_number=1, field="epoch")
    year = 1900 + yy if yy >= 57 else 2000 + yy
    return datetime(year, 1, 1, tzinfo=timezone.utc) + timedelta(days=doy - 1.0)


def validate_and_parse_tle(line1: str, line2: str, name: str = "UNKNOWN") -> ParsedTLE:
    """Validate TLE format, Modulo-10 checksums, physical orbital bounds, and compile SGP4 Satrec."""
    l1 = line1.rstrip("\r\n")
    l2 = line2.rstrip("\r\n")
    clean_name = name.strip() or "UNKNOWN"

    if len(l1) != 69:
        raise TLEValidationError("LINE1_LENGTH", f"Line 1 must be 69 characters, got {len(l1)}", line_number=1, field="length")
    if len(l2) != 69:
        raise TLEValidationError("LINE2_LENGTH", f"Line 2 must be 69 characters, got {len(l2)}", line_number=2, field="length")
    if not l1.startswith("1 "):
        raise TLEValidationError("LINE1_PREFIX", "Line 1 must start with '1 '", line_number=1, field="line_number")
    if not l2.startswith("2 "):
        raise TLEValidationError("LINE2_PREFIX", "Line 2 must start with '2 '", line_number=2, field="line_number")

    for line_idx, ln in ((1, l1), (2, l2)):
        if not ln[68].isdigit():
            raise TLEValidationError("CHECKSUM_FORMAT", f"Line {line_idx} checksum is not a digit", line_number=line_idx, field="checksum")
        expected = compute_tle_checksum(ln)
        actual = int(ln[68])
        if expected != actual:
            raise TLEValidationError(
                "CHECKSUM_MISMATCH",
                f"Line {line_idx} Modulo-10 checksum mismatch: expected {expected}, got {actual}",
                line_number=line_idx,
                field="checksum",
            )

    cat1_raw = l1[2:7].strip()
    cat2_raw = l2[2:7].strip()
    cat1 = decode_norad_id(cat1_raw)
    cat2 = decode_norad_id(cat2_raw)
    if cat1 != cat2:
        raise TLEValidationError("CATNR_MISMATCH", f"Line 1 catalog ID ({cat1}) != Line 2 catalog ID ({cat2})", field="norad_id")

    classification = l1[7]
    if classification not in ("U", "C", "S"):
        raise TLEValidationError("INVALID_CLASSIFICATION", f"Invalid classification {classification!r}", line_number=1, field="classification")

    intl_designator = format_intl_designator(l1[9:17])
    epoch_utc = _parse_tle_epoch(l1[18:32].strip())

    try:
        inc = float(l2[8:16])
        raan = float(l2[17:25])
        ecc = float("0." + l2[26:33].strip())
        argp = float(l2[34:42])
        ma = float(l2[43:51])
        mm = float(l2[52:63])
    except ValueError as exc:
        raise TLEValidationError("INVALID_ELEMENTS", f"Malformed numeric orbital element in Line 2: {exc}", line_number=2, field="elements") from exc

    if not (0.0 <= inc <= 180.0):
        raise TLEValidationError("INVALID_INCLINATION", f"Inclination out of [0, 180]: {inc}", line_number=2, field="inclination")
    if not (0.0 <= ecc < 1.0):
        raise TLEValidationError("INVALID_ECCENTRICITY", f"Eccentricity out of [0, 1): {ecc}", line_number=2, field="eccentricity")
    if mm <= 0.0:
        raise TLEValidationError("INVALID_MEAN_MOTION", f"Mean motion must be positive: {mm}", line_number=2, field="mean_motion")

    sat = Satrec.twoline2rv(l1, l2)
    if getattr(sat, "error", 0) != 0:
        raise TLEValidationError("SGP4_INIT_ERROR", f"SGP4 init error code {sat.error}", field="satrec")

    period_min = 1440.0 / mm
    n_rad_s = (mm * 2.0 * math.pi) / 86400.0
    sma_km = (MU_EARTH_KM3_S2 / (n_rad_s * n_rad_s)) ** (1.0 / 3.0)
    apogee_km = sma_km * (1.0 + ecc) - RE_EARTH_KM
    perigee_km = sma_km * (1.0 - ecc) - RE_EARTH_KM

    return ParsedTLE(
        name=clean_name,
        norad_id=cat1,
        norad_raw=cat1_raw,
        intl_designator=intl_designator,
        classification=classification,
        line1=l1,
        line2=l2,
        epoch_utc=epoch_utc,
        inclination_deg=inc,
        raan_deg=raan,
        eccentricity=ecc,
        argp_deg=argp,
        mean_anomaly_deg=ma,
        mean_motion_rev_day=mm,
        orbital_period_min=round(period_min, 3),
        semi_major_axis_km=round(sma_km, 3),
        apogee_km=round(apogee_km, 3),
        perigee_km=round(perigee_km, 3),
        bstar=float(sat.bstar),
        satrec=sat,
    )


def parse_tle_catalog(raw_text: str) -> list[ParsedTLE]:
    """Parse multi-object TLE text (3-line or 2-line entries) with strict validation."""
    lines = [ln.rstrip("\r\n") for ln in raw_text.splitlines() if ln.strip()]
    if not lines:
        raise TLEValidationError("EMPTY_INPUT", "TLE input text is empty")

    parsed: list[ParsedTLE] = []
    i = 0
    while i < len(lines):
        curr = lines[i]
        if curr.startswith("1 "):
            if i + 1 >= len(lines):
                raise TLEValidationError("TRUNCATED_PAIR", "Line 1 missing matching Line 2", line_number=i + 1)
            parsed.append(validate_and_parse_tle(curr, lines[i + 1], name=f"OBJECT {curr[2:7].strip()}"))
            i += 2
        else:
            if i + 2 >= len(lines):
                raise TLEValidationError("TRUNCATED_TRIPLET", f"Incomplete 3-line TLE block for {curr!r}", line_number=i + 1)
            parsed.append(validate_and_parse_tle(lines[i + 1], lines[i + 2], name=curr))
            i += 3
    return parsed


def datetime_to_jday(dt: datetime) -> tuple[float, float]:
    """Convert timezone-aware UTC datetime to SGP4 (jd, fr)."""
    utc = dt.astimezone(timezone.utc)
    sec = utc.second + utc.microsecond / 1e6
    return jday(utc.year, utc.month, utc.day, utc.hour, utc.minute, sec)


def sgp4_state_teme(sat: Satrec, dt: datetime, object_name: str = "OBJECT") -> tuple[tuple[float, float, float], tuple[float, float, float]]:
    """Evaluate SGP4 position (km) and velocity (km/s) in TEME at UTC datetime."""
    jd, fr = datetime_to_jday(dt)
    err, r, v = sat.sgp4(jd, fr)
    if err != 0:
        raise SGP4PropagationError(err, object_name, dt.astimezone(timezone.utc).isoformat())
    return (float(r[0]), float(r[1]), float(r[2])), (float(v[0]), float(v[1]), float(v[2]))
