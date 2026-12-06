"""Tests for Challenge B: 2D B-plane Pc reference checks, missing covariance, and dilution."""

from __future__ import annotations

import math
import numpy as np
from scipy.integrate import dblquad

from backend.app.probability import compute_b_plane_pc


def test_isotropic_centered_pc_matches_exact_analytical_formula() -> None:
    """For centered isotropic 2D Gaussian, Pc = 1 - exp(-R^2 / (2 * sigma^2))."""
    r_rel = np.array([0.0, 0.0, 0.0])
    v_rel = np.array([0.0, 12.0, 0.0])
    sigma = 0.05  # km (50 m)
    cov1 = np.diag([sigma**2 / 2.0, sigma**2 / 2.0, sigma**2 / 2.0])
    cov2 = np.diag([sigma**2 / 2.0, sigma**2 / 2.0, sigma**2 / 2.0])
    hbr1_m, hbr2_m = 6.0, 4.0  # R = 10 m = 0.01 km
    r_km = (hbr1_m + hbr2_m) / 1000.0

    res = compute_b_plane_pc(r_rel, v_rel, cov1, cov2, hbr1_m, hbr2_m, is_fictional=True)
    expected = 1.0 - math.exp(-(r_km**2) / (2.0 * sigma**2))

    assert res.pc_status == "SIMULATED"
    assert res.pc_label.startswith("Simulated Pc:")
    assert res.pc is not None
    assert abs(res.pc - expected) < 1e-12


def test_anisotropic_offcenter_pc_matches_2d_scipy_dblquad() -> None:
    """Verify general anisotropic off-center B-plane Pc against direct 2D quadrature."""
    r_rel = np.array([0.14, 0.0, -0.09])
    v_rel = np.array([0.0, 10.5, 0.0])
    cov1 = np.diag([0.08**2, 0.25**2, 0.06**2])
    cov2 = np.diag([0.06**2, 0.15**2, 0.10**2])
    hbr1_m, hbr2_m = 8.0, 7.0  # R = 0.015 km
    r_km = 0.015

    res = compute_b_plane_pc(r_rel, v_rel, cov1, cov2, hbr1_m, hbr2_m)
    assert res.pc is not None

    sx = math.sqrt(0.08**2 + 0.06**2)
    sz = math.sqrt(0.06**2 + 0.10**2)
    xm, zm = 0.14, -0.09

    ref_pc, _ = dblquad(
        lambda y, x: (
            1.0
            / (2.0 * math.pi * sx * sz)
            * math.exp(-0.5 * (((x - xm) / sx) ** 2 + ((y - zm) / sz) ** 2))
        ),
        -r_km,
        r_km,
        lambda x: -math.sqrt(max(0.0, r_km**2 - x**2)),
        lambda x: math.sqrt(max(0.0, r_km**2 - x**2)),
        epsabs=1e-14,
        epsrel=1e-10,
    )
    assert abs(res.pc - ref_pc) < 1e-10


def test_missing_uncertainty_or_size_returns_pc_unavailable() -> None:
    r_rel = np.array([0.1, 0.0, 0.0])
    v_rel = np.array([0.0, 10.0, 0.0])
    cov = np.diag([0.1**2, 0.2**2, 0.1**2])

    res_no_cov = compute_b_plane_pc(r_rel, v_rel, cov, None, 4.0, 2.0)
    assert res_no_cov.pc is None
    assert res_no_cov.pc_status == "UNAVAILABLE"
    assert res_no_cov.pc_label == "Pc unavailable"

    res_no_size = compute_b_plane_pc(r_rel, v_rel, cov, cov, None, 2.0)
    assert res_no_size.pc is None
    assert res_no_size.pc_status == "UNAVAILABLE"
    assert res_no_size.pc_label == "Pc unavailable"


def test_probability_dilution_larger_covariance_does_not_force_higher_pc() -> None:
    """Enlarging stale covariance at fixed small miss distance dilutes Pc lower (older != higher Pc)."""
    r_rel = np.array([0.12, 0.0, 0.08])
    v_rel = np.array([0.0, 11.5, 0.0])
    fresh_cov = np.diag([0.05**2, 0.18**2, 0.06**2])
    stale_cov = np.diag([0.25**2, 7.40**2, 0.28**2])

    pc_fresh = compute_b_plane_pc(r_rel, v_rel, fresh_cov, fresh_cov, 6.0, 4.0)
    pc_stale = compute_b_plane_pc(r_rel, v_rel, fresh_cov, stale_cov, 6.0, 4.0)
    assert pc_fresh.pc is not None and pc_stale.pc is not None
    assert pc_stale.pc < pc_fresh.pc
