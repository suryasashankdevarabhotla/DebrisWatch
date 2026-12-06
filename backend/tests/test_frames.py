"""Tests for Challenge A: reference frame transforms (TEME <-> J2000 <-> ITRF/ECEF)."""

from __future__ import annotations

from datetime import datetime, timezone
import numpy as np

from backend.app.frames import (
    gmst_rad,
    j2000_to_itrf,
    j2000_to_teme,
    rtn_basis,
    teme_to_itrf,
    teme_to_j2000,
    teme_to_j2000_matrix,
)
from backend.app.tle import sgp4_state_teme, validate_and_parse_tle


def test_teme_j2000_matrix_is_proper_orthogonal() -> None:
    dt = datetime(2026, 12, 6, 9, 30, 0, tzinfo=timezone.utc)
    q = teme_to_j2000_matrix(dt)
    np.testing.assert_allclose(q.T @ q, np.eye(3), atol=1e-13)
    assert abs(np.linalg.det(q) - 1.0) < 1e-13


def test_teme_j2000_roundtrip_and_itrf_consistency() -> None:
    dt = datetime(2026, 12, 6, 9, 30, 0, tzinfo=timezone.utc)
    r_teme = np.array([5102.5096, 6123.01152, 6378.1363], dtype=np.float64)
    v_teme = np.array([-4.7432196, 0.7905366, 5.53375619], dtype=np.float64)

    r_j, v_j = teme_to_j2000(r_teme, v_teme, dt)
    r_back, v_back = j2000_to_teme(r_j, v_j, dt)
    np.testing.assert_allclose(r_back, r_teme, atol=1e-11)
    np.testing.assert_allclose(v_back, v_teme, atol=1e-11)

    # Norms preserved
    assert abs(np.linalg.norm(r_j) - np.linalg.norm(r_teme)) < 1e-10

    # TEME->ITRF must agree with TEME->J2000->ITRF
    r_ecef1, v_ecef1 = teme_to_itrf(r_teme, v_teme, dt)
    r_ecef2, v_ecef2 = j2000_to_itrf(r_j, v_j, dt)
    np.testing.assert_allclose(r_ecef1, r_ecef2, atol=1e-10)
    np.testing.assert_allclose(v_ecef1, v_ecef2, atol=1e-10)


def test_vallado_2004_04_06_gmst_and_teme_to_pef_reference_vector() -> None:
    """Verify GMST and TEME->PEF rotation against Vallado Example 3-15 (2004-04-06 UT1)."""
    from datetime import timedelta

    # Vallado Example 3-15: UTC = 07:51:28.386009, dUT1 = -0.4399619 s -> UT1 = UTC - 0.4399619 s
    dt_ut1 = datetime(2004, 4, 6, 7, 51, 28, 386009, tzinfo=timezone.utc) - timedelta(seconds=0.4399619)
    # Expected GMST from Vallado Example 3-15: 312.8098943 deg
    theta = gmst_rad(dt_ut1)
    assert abs(np.degrees(theta) - 312.8098943) < 1e-4

    # Vallado Example 3-15 TEME vector -> PEF rotation preserves norm & matches Rz(theta)
    r_teme = np.array([-9059.9413786, 4659.6972000, 813.9588875], dtype=np.float64)
    v_teme = np.array([-2.233348094, -4.110136162, -3.157394074], dtype=np.float64)
    r_pef, _ = teme_to_itrf(r_teme, v_teme, dt_ut1)

    assert abs(np.linalg.norm(r_pef) - np.linalg.norm(r_teme)) < 1e-11
    c, s = np.cos(theta), np.sin(theta)
    expected_r = np.array(
        [c * r_teme[0] + s * r_teme[1], -s * r_teme[0] + c * r_teme[1], r_teme[2]]
    )
    np.testing.assert_allclose(r_pef, expected_r, atol=1e-11)
    # Vallado Example 3-15 PEF position (km) for TEME input
    assert abs(r_pef[0] - (-9575.258)) < 0.01
    assert abs(r_pef[1] - (-3479.905)) < 0.01
    assert abs(r_pef[2] - 813.959) < 0.01


def test_equal_utc_sgp4_relative_distance_invariant_across_frames() -> None:
    l1_a = "1 25544U 98067A   26339.58527719  .00008110  00000+0  15126-3 0  9994"
    l2_a = "2 25544  51.6300 171.8451 0007313  97.7065 262.4754 15.49733082598321"
    l1_b = "1 48274U 21035A   26339.43265460  .00022282  00000+0  27045-3 0  9995"
    l2_b = "2 48274  41.4712   1.2774 0008253 359.6585   0.4247 15.60035577319915"
    sat_a = validate_and_parse_tle(l1_a, l2_a, "ISS")
    sat_b = validate_and_parse_tle(l1_b, l2_b, "TIANHE")
    dt = datetime(2026, 12, 6, 7, 30, 0, tzinfo=timezone.utc)

    ra_t, va_t = sgp4_state_teme(sat_a.satrec, dt, "ISS")
    rb_t, vb_t = sgp4_state_teme(sat_b.satrec, dt, "TIANHE")
    d_teme = float(np.linalg.norm(np.array(rb_t) - np.array(ra_t)))

    ra_j, va_j = teme_to_j2000(ra_t, va_t, dt)
    rb_j, vb_j = teme_to_j2000(rb_t, vb_t, dt)
    d_j2000 = float(np.linalg.norm(rb_j - ra_j))

    ra_e, _ = teme_to_itrf(ra_t, va_t, dt)
    rb_e, _ = teme_to_itrf(rb_t, vb_t, dt)
    d_ecef = float(np.linalg.norm(rb_e - ra_e))

    assert abs(d_teme - d_j2000) < 1e-10
    assert abs(d_teme - d_ecef) < 1e-10


def test_rtn_basis_orthonormal_right_handed() -> None:
    r = np.array([6900.0, 0.0, 0.0])
    v = np.array([0.0, 5.5, 5.2])
    m = rtn_basis(r, v)
    np.testing.assert_allclose(m.T @ m, np.eye(3), atol=1e-14)
    assert abs(np.linalg.det(m) - 1.0) < 1e-14
