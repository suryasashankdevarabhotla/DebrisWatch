"""Alfano (2005) / Foster (1992) 2D encounter-plane collision probability (Pc)."""

from __future__ import annotations

from dataclasses import dataclass
import math
import numpy as np
from scipy.integrate import quad
from scipy.special import erf


@dataclass(frozen=True)
class PcEvaluation:
    pc: float | None
    pc_status: str  # "SIMULATED" | "UNAVAILABLE"
    pc_label: str
    b_plane_sigma_major_km: float | None = None
    b_plane_sigma_minor_km: float | None = None
    b_plane_miss_km: float | None = None
    mahalanobis_distance: float | None = None
    unavailable_reason: str | None = None


def _is_valid_covariance(cov: np.ndarray | None) -> bool:
    if cov is None:
        return False
    arr = np.asarray(cov, dtype=np.float64)
    if arr.shape != (3, 3) or not np.all(np.isfinite(arr)):
        return False
    sym = 0.5 * (arr + arr.T)
    eigvals = np.linalg.eigvalsh(sym)
    return bool(np.all(eigvals > 1e-14))


def compute_b_plane_pc(
    r_rel_eci_km: np.ndarray,
    v_rel_eci_km_s: np.ndarray,
    cov1_eci_km2: np.ndarray | None,
    cov2_eci_km2: np.ndarray | None,
    hbr1_m: float | None,
    hbr2_m: float | None,
    is_fictional: bool = True,
) -> PcEvaluation:
    """Compute 2D B-plane collision probability when valid covariance and size exist.

    Never returns 0 or a fabricated number when covariance or hard-body radius is absent.
    Labels valid fictional scenario estimates as 'Simulated Pc'.
    """
    if cov1_eci_km2 is None or cov2_eci_km2 is None:
        return PcEvaluation(
            pc=None,
            pc_status="UNAVAILABLE",
            pc_label="Pc unavailable",
            unavailable_reason="Position uncertainty covariance is missing.",
        )

    if not (_is_valid_covariance(cov1_eci_km2) and _is_valid_covariance(cov2_eci_km2)):
        return PcEvaluation(
            pc=None,
            pc_status="UNAVAILABLE",
            pc_label="Pc unavailable",
            unavailable_reason="Covariance matrix is malformed or not positive definite.",
        )

    if hbr1_m is None or hbr2_m is None or hbr1_m <= 0.0 or hbr2_m <= 0.0:
        return PcEvaluation(
            pc=None,
            pc_status="UNAVAILABLE",
            pc_label="Pc unavailable",
            unavailable_reason="Combined hard-body radius assumption is missing.",
        )

    r_rel = np.asarray(r_rel_eci_km, dtype=np.float64)
    v_rel = np.asarray(v_rel_eci_km_s, dtype=np.float64)
    v_mag = float(np.linalg.norm(v_rel))
    if v_mag < 0.05:
        return PcEvaluation(
            pc=None,
            pc_status="UNAVAILABLE",
            pc_label="Pc unavailable",
            unavailable_reason="Relative velocity too low for short-term linear B-plane assumption.",
        )

    r_hbr_km = (float(hbr1_m) + float(hbr2_m)) / 1000.0

    # Construct orthonormal B-plane basis (i_hat, j_hat) perpendicular to v_rel
    k_hat = v_rel / v_mag
    r_perp = r_rel - float(np.dot(r_rel, k_hat)) * k_hat
    r_perp_norm = float(np.linalg.norm(r_perp))
    if r_perp_norm > 1e-12:
        i_hat = r_perp / r_perp_norm
    else:
        trial = np.array([1.0, 0.0, 0.0]) if abs(k_hat[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
        i_hat = np.cross(k_hat, trial)
        i_hat /= float(np.linalg.norm(i_hat))
    j_hat = np.cross(k_hat, i_hat)

    proj = np.vstack([i_hat, j_hat])  # 2x3
    cov_tot = 0.5 * (
        (np.asarray(cov1_eci_km2, dtype=np.float64) + np.asarray(cov1_eci_km2, dtype=np.float64).T)
        + (np.asarray(cov2_eci_km2, dtype=np.float64) + np.asarray(cov2_eci_km2, dtype=np.float64).T)
    )
    cov_2d = proj @ cov_tot @ proj.T
    mu_2d = proj @ r_rel

    eigvals, eigvecs = np.linalg.eigh(cov_2d)
    order = np.argsort(eigvals)[::-1]
    eigvals = np.maximum(eigvals[order], 1e-15)
    eigvecs = eigvecs[:, order]

    sigma_major = float(np.sqrt(eigvals[0]))
    sigma_minor = float(np.sqrt(eigvals[1]))
    mu_rot = eigvecs.T @ mu_2d
    xm = float(mu_rot[0])
    ym = float(mu_rot[1])

    mahalanobis = float(np.sqrt((xm / sigma_major) ** 2 + (ym / sigma_minor) ** 2))
    b_miss = float(np.linalg.norm(mu_2d))

    # Exact 1D Gauss-erf integral over x = R * sin(theta), theta in [-pi/2, pi/2]
    inv_sqrt2_sig_y = 1.0 / (math.sqrt(2.0) * sigma_minor)
    inv_sqrt2pi_sig_x = 1.0 / (math.sqrt(2.0 * math.pi) * sigma_major)

    def integrand(theta: float) -> float:
        cos_t = math.cos(theta)
        x = r_hbr_km * math.sin(theta)
        y_bound = r_hbr_km * cos_t
        gx = inv_sqrt2pi_sig_x * math.exp(-0.5 * ((x - xm) / sigma_major) ** 2)
        py = 0.5 * (
            erf((y_bound - ym) * inv_sqrt2_sig_y) - erf((-y_bound - ym) * inv_sqrt2_sig_y)
        )
        return gx * py * y_bound  # dx = R * cos(theta) * dtheta = y_bound * dtheta

    split_pts = []
    if abs(xm) < r_hbr_km:
        split_pts.append(math.asin(xm / r_hbr_km))

    pc_val, _ = quad(
        integrand,
        -0.5 * math.pi,
        0.5 * math.pi,
        points=split_pts if split_pts else None,
        epsabs=1e-16,
        epsrel=1e-12,
        limit=120,
    )
    pc_val = float(np.clip(pc_val, 0.0, 1.0))

    prefix = "Simulated Pc" if is_fictional else "Pc"
    label = f"{prefix}: {pc_val:.2e}" if pc_val > 0.0 else f"{prefix}: <1.00e-16"

    return PcEvaluation(
        pc=pc_val,
        pc_status="SIMULATED",
        pc_label=label,
        b_plane_sigma_major_km=sigma_major,
        b_plane_sigma_minor_km=sigma_minor,
        b_plane_miss_km=b_miss,
        mahalanobis_distance=mahalanobis,
    )
