"""Coordinate reference frame transformations for orbital screening and Earth-fixed 3D rendering.

Conventions (Vallado, Fundamentals of Astrodynamics and Applications, 4th ed.):
- Common inertial screening frame: J2000 / GCRS-aligned ECI (km, km/s) or TEME (SGP4 native).
- All pairwise conjunction screening compares positions at identical UTC timestamps in the
  same inertial frame (J2000 ECI).
- Earth-fixed 3D rendering uses Pseudo-Earth-Fixed / ITRF (ECEF) via GMST + Earth rotation rate.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone
import numpy as np
from sgp4.propagation import gstime
from .tle import datetime_to_jday

OMEGA_EARTH_RAD_S = 7.292115146706979e-5
ARCSEC_TO_RAD = math.pi / (180.0 * 3600.0)
DEG_TO_RAD = math.pi / 180.0
# Terrestrial Time offset from UTC (TAI-UTC = 37s + 32.184s = 69.184s for 2017-2026+)
TT_MINUS_UTC_SECONDS = 69.184


def rot_x(angle_rad: float) -> np.ndarray:
    c, s = math.cos(angle_rad), math.sin(angle_rad)
    return np.array([[1.0, 0.0, 0.0], [0.0, c, s], [0.0, -s, c]], dtype=np.float64)


def rot_y(angle_rad: float) -> np.ndarray:
    c, s = math.cos(angle_rad), math.sin(angle_rad)
    return np.array([[c, 0.0, -s], [0.0, 1.0, 0.0], [s, 0.0, c]], dtype=np.float64)


def rot_z(angle_rad: float) -> np.ndarray:
    c, s = math.cos(angle_rad), math.sin(angle_rad)
    return np.array([[c, s, 0.0], [-s, c, 0.0], [0.0, 0.0, 1.0]], dtype=np.float64)


def gmst_rad(dt_utc: datetime) -> float:
    """Greenwich Mean Sidereal Time (radians) matching SGP4/IAU-1982."""
    jd, fr = datetime_to_jday(dt_utc)
    return float(gstime(jd + fr))


def _julian_centuries_tt(dt_utc: datetime) -> float:
    jd, fr = datetime_to_jday(dt_utc)
    jd_tt = jd + fr + TT_MINUS_UTC_SECONDS / 86400.0
    return (jd_tt - 2451545.0) / 36525.0


def iau76_precession_matrix(t_tt: float) -> np.ndarray:
    """IAU 1976 Precession matrix mapping J2000 -> MOD (Mean of Date)."""
    zeta = (2306.2181 * t_tt + 0.30188 * t_tt**2 + 0.017998 * t_tt**3) * ARCSEC_TO_RAD
    theta = (2004.3109 * t_tt - 0.42665 * t_tt**2 - 0.041833 * t_tt**3) * ARCSEC_TO_RAD
    z = (2306.2181 * t_tt + 1.09468 * t_tt**2 + 0.018203 * t_tt**3) * ARCSEC_TO_RAD
    return rot_z(-z) @ rot_y(theta) @ rot_z(-zeta)


def iau80_nutation_angles(t_tt: float) -> tuple[float, float, float, float]:
    """Leading IAU 1980 nutation terms (dpsi, deps, eps_bar, eq_equinoxes) in radians."""
    # Fundamental Delaunay arguments (Vallado Eq. 3-82, degrees -> rad)
    moon_asc = math.radians((125.0445222 - 1934.1362608 * t_tt + 0.0020708 * t_tt**2) % 360.0)
    sun_mean_anom = math.radians((357.5277233 + 35999.05034 * t_tt - 0.0001603 * t_tt**2) % 360.0)
    moon_mean_anom = math.radians((134.9629814 + 477198.867398 * t_tt + 0.0086972 * t_tt**2) % 360.0)
    moon_arg_lat = math.radians((93.2719103 + 483202.017538 * t_tt - 0.0036825 * t_tt**2) % 360.0)
    moon_elong = math.radians((297.8503631 + 445267.111480 * t_tt - 0.0019142 * t_tt**2) % 360.0)

    # Leading nutation series (arcsec * 1e-4 coefficients, Vallado Table 3-3 top terms)
    dpsi_01mas = (
        (-171996.0 - 174.2 * t_tt) * math.sin(moon_asc)
        + (-13187.0 - 1.6 * t_tt) * math.sin(-2.0 * moon_elong + 2.0 * moon_arg_lat + 2.0 * moon_asc)
        + (-2274.0 - 0.2 * t_tt) * math.sin(2.0 * moon_arg_lat + 2.0 * moon_asc)
        + (2062.0 + 0.2 * t_tt) * math.sin(2.0 * moon_asc)
        + (1426.0 - 3.4 * t_tt) * math.sin(sun_mean_anom)
        + 712.0 * math.sin(moon_mean_anom)
        + (-517.0 + 1.2 * t_tt) * math.sin(-2.0 * moon_elong + sun_mean_anom + 2.0 * moon_arg_lat + 2.0 * moon_asc)
        - 386.0 * math.sin(2.0 * moon_arg_lat + moon_asc)
        - 301.0 * math.sin(moon_mean_anom + 2.0 * moon_arg_lat + 2.0 * moon_asc)
    )
    deps_01mas = (
        (92025.0 + 8.9 * t_tt) * math.cos(moon_asc)
        + (5736.0 - 3.1 * t_tt) * math.cos(-2.0 * moon_elong + 2.0 * moon_arg_lat + 2.0 * moon_asc)
        + (977.0 - 0.5 * t_tt) * math.cos(2.0 * moon_arg_lat + 2.0 * moon_asc)
        + (-895.0 + 0.5 * t_tt) * math.cos(2.0 * moon_asc)
        + 224.0 * math.cos(-2.0 * moon_elong + sun_mean_anom + 2.0 * moon_arg_lat + 2.0 * moon_asc)
        + 200.0 * math.cos(2.0 * moon_arg_lat + moon_asc)
        + 129.0 * math.cos(moon_mean_anom + 2.0 * moon_arg_lat + 2.0 * moon_asc)
    )

    dpsi = dpsi_01mas * 1e-4 * ARCSEC_TO_RAD
    deps = deps_01mas * 1e-4 * ARCSEC_TO_RAD
    eps_bar = (84381.448 - 46.8150 * t_tt - 0.00059 * t_tt**2 + 0.001813 * t_tt**3) * ARCSEC_TO_RAD
    # Equation of the equinoxes (including dominant complementary term)
    eq_eq = dpsi * math.cos(eps_bar) + 0.00264 * ARCSEC_TO_RAD * math.sin(moon_asc)
    return dpsi, deps, eps_bar, eq_eq


def teme_to_j2000_matrix(dt_utc: datetime) -> np.ndarray:
    """Orthogonal rotation matrix mapping TEME vectors -> J2000 (MOD/J2000 ECI)."""
    t_tt = _julian_centuries_tt(dt_utc)
    p = iau76_precession_matrix(t_tt)
    dpsi, deps, eps_bar, eq_eq = iau80_nutation_angles(t_tt)
    eps_true = eps_bar + deps
    # TOD = N * MOD; TEME = R_z(-eq_eq) * TOD => J2000 = P^T * N^T * R_z(eq_eq) * TEME
    n = rot_x(-eps_true) @ rot_z(-dpsi) @ rot_x(eps_bar)
    return p.T @ n.T @ rot_z(eq_eq)


def teme_to_j2000(
    r_teme: np.ndarray | tuple[float, float, float],
    v_teme: np.ndarray | tuple[float, float, float],
    dt_utc: datetime,
) -> tuple[np.ndarray, np.ndarray]:
    """Transform state from TEME to J2000 inertial frame (negligible frame rotation rate)."""
    q = teme_to_j2000_matrix(dt_utc)
    r_arr = np.asarray(r_teme, dtype=np.float64)
    v_arr = np.asarray(v_teme, dtype=np.float64)
    return q @ r_arr, q @ v_arr


def j2000_to_teme(
    r_j2000: np.ndarray | tuple[float, float, float],
    v_j2000: np.ndarray | tuple[float, float, float],
    dt_utc: datetime,
) -> tuple[np.ndarray, np.ndarray]:
    """Transform state from J2000 inertial frame back to TEME."""
    q = teme_to_j2000_matrix(dt_utc).T
    r_arr = np.asarray(r_j2000, dtype=np.float64)
    v_arr = np.asarray(v_j2000, dtype=np.float64)
    return q @ r_arr, q @ v_arr


def teme_to_itrf(
    r_teme: np.ndarray | tuple[float, float, float],
    v_teme: np.ndarray | tuple[float, float, float],
    dt_utc: datetime,
) -> tuple[np.ndarray, np.ndarray]:
    """Transform TEME state to Earth-fixed PEF/ITRF (ECEF) via GMST + Earth rotation."""
    theta = gmst_rad(dt_utc)
    r_z = rot_z(theta)
    r_arr = np.asarray(r_teme, dtype=np.float64)
    v_arr = np.asarray(v_teme, dtype=np.float64)
    r_ecef = r_z @ r_arr
    omega_vec = np.array([0.0, 0.0, OMEGA_EARTH_RAD_S], dtype=np.float64)
    v_ecef = r_z @ v_arr - np.cross(omega_vec, r_ecef)
    return r_ecef, v_ecef


def j2000_to_itrf(
    r_j2000: np.ndarray | tuple[float, float, float],
    v_j2000: np.ndarray | tuple[float, float, float],
    dt_utc: datetime,
) -> tuple[np.ndarray, np.ndarray]:
    """Transform J2000 inertial state to Earth-fixed PEF/ITRF (ECEF) consistently."""
    r_teme, v_teme = j2000_to_teme(r_j2000, v_j2000, dt_utc)
    return teme_to_itrf(r_teme, v_teme, dt_utc)


def rtn_basis(r_eci: np.ndarray, v_eci: np.ndarray) -> np.ndarray:
    """Return 3x3 column basis [R_hat, T_hat, N_hat] mapping RTN -> ECI."""
    r = np.asarray(r_eci, dtype=np.float64)
    v = np.asarray(v_eci, dtype=np.float64)
    r_norm = float(np.linalg.norm(r))
    if r_norm == 0.0:
        raise ValueError("Zero position vector cannot define RTN basis")
    r_hat = r / r_norm
    h = np.cross(r, v)
    h_norm = float(np.linalg.norm(h))
    if h_norm == 0.0:
        raise ValueError("Collinear position/velocity cannot define RTN normal axis")
    n_hat = h / h_norm
    t_hat = np.cross(n_hat, r_hat)
    return np.column_stack([r_hat, t_hat, n_hat])


def rtn_cov_to_eci(cov_rtn: np.ndarray, r_eci: np.ndarray, v_eci: np.ndarray) -> np.ndarray:
    """Rotate 3x3 RTN covariance matrix (km^2) into ECI frame."""
    m = rtn_basis(r_eci, v_eci)
    return m @ np.asarray(cov_rtn, dtype=np.float64) @ m.T
