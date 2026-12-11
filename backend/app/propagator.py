"""Orbital propagators: SGP4 for public TLE catalog and DOP853 J2+Drag numerical propagator."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Protocol

import numpy as np
from scipy.integrate import solve_ivp

from .frames import j2000_to_itrf, rtn_basis, teme_to_itrf, teme_to_j2000, teme_to_j2000_matrix
from .tle import ParsedTLE, sgp4_state_teme

MU_EARTH_KM3_S2 = 398600.4418
RE_EARTH_KM = 6378.137
J2_EARTH = 1.08262668e-3
OMEGA_ATM_RAD_S = 7.292115146706979e-5

# Vallado Table 8-4 piecewise exponential atmospheric density model:
# (h0_km, rho0_kg_m3, scale_height_km)
_ATMOS_LAYERS: list[tuple[float, float, float]] = [
    (0.0, 1.225, 7.249),
    (100.0, 5.297e-7, 5.877),
    (150.0, 2.070e-9, 26.82),
    (200.0, 2.789e-10, 37.105),
    (250.0, 7.248e-11, 45.546),
    (300.0, 2.418e-11, 53.628),
    (350.0, 9.518e-12, 53.298),
    (400.0, 3.725e-12, 58.515),
    (450.0, 1.585e-12, 60.828),
    (500.0, 6.967e-13, 63.822),
    (600.0, 1.454e-13, 71.835),
    (700.0, 3.614e-14, 88.667),
    (800.0, 1.170e-14, 124.64),
    (900.0, 5.245e-15, 181.05),
    (1000.0, 3.019e-15, 268.00),
]


def atmospheric_density_kg_m3(alt_km: float) -> float:
    """Piecewise exponential atmospheric mass density (Vallado Table 8-4)."""
    if alt_km > 2500.0:
        return 0.0
    h0, rho0, scale_h = _ATMOS_LAYERS[0]
    for layer_h0, layer_rho0, layer_scale in _ATMOS_LAYERS:
        if alt_km >= layer_h0:
            h0, rho0, scale_h = layer_h0, layer_rho0, layer_scale
        else:
            break
    return rho0 * float(np.exp(-(alt_km - h0) / scale_h))


def _j2_drag_rhs(
    _t_s: float,
    y: np.ndarray,
    bc_m2_kg: float,
) -> np.ndarray:
    """Equations of motion in J2000 ECI (km, km/s) with central gravity, J2, and drag."""
    rx, ry, rz, vx, vy, vz = y
    r2 = rx * rx + ry * ry + rz * rz
    r = float(np.sqrt(r2))
    inv_r3 = 1.0 / (r2 * r)
    inv_r5 = inv_r3 / r2

    # Central two-body
    a_grav_scale = -MU_EARTH_KM3_S2 * inv_r3
    ax = a_grav_scale * rx
    ay = a_grav_scale * ry
    az = a_grav_scale * rz

    # J2 oblateness perturbation
    z2_r2 = (rz * rz) / r2
    j2_factor = 1.5 * J2_EARTH * MU_EARTH_KM3_S2 * (RE_EARTH_KM**2) * inv_r5
    ax += j2_factor * rx * (5.0 * z2_r2 - 1.0)
    ay += j2_factor * ry * (5.0 * z2_r2 - 1.0)
    az += j2_factor * rz * (5.0 * z2_r2 - 3.0)

    # Atmospheric drag (km/s^2): 0.5 * rho(kg/m^3) * bc(m^2/kg) * v_rel^2(m^2/s^2) / 1000 -> km/s^2
    # Simplified: rho * 1e3 * bc * |v_rel_km_s| * v_rel_km_s
    if bc_m2_kg > 0.0:
        alt_km = r - RE_EARTH_KM
        rho = atmospheric_density_kg_m3(alt_km)
        if rho > 0.0:
            v_rel_x = vx + OMEGA_ATM_RAD_S * ry
            v_rel_y = vy - OMEGA_ATM_RAD_S * rx
            v_rel_z = vz
            v_rel = float(np.sqrt(v_rel_x * v_rel_x + v_rel_y * v_rel_y + v_rel_z * v_rel_z))
            drag_coeff = -0.5 * rho * 1000.0 * bc_m2_kg * v_rel
            ax += drag_coeff * v_rel_x
            ay += drag_coeff * v_rel_y
            az += drag_coeff * v_rel_z

    return np.array([vx, vy, vz, ax, ay, az], dtype=np.float64)


class OrbitPropagator(Protocol):
    """Common interface for continuous UTC state evaluation in J2000 ECI and ITRF."""

    def state_eci(self, dt_utc: datetime) -> tuple[np.ndarray, np.ndarray]:
        ...

    def state_ecef(self, dt_utc: datetime) -> tuple[np.ndarray, np.ndarray]:
        ...

    def states_eci_batch(
        self, window_start_utc: datetime, offsets_s: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray]:
        ...


@dataclass
class SGP4Propagator:
    """Propagator backed by SGP4/SDP4 public Two-Line Element sets."""

    parsed_tle: ParsedTLE

    def state_eci(self, dt_utc: datetime) -> tuple[np.ndarray, np.ndarray]:
        r_teme, v_teme = sgp4_state_teme(self.parsed_tle.satrec, dt_utc, self.parsed_tle.name)
        return teme_to_j2000(r_teme, v_teme, dt_utc)

    def state_ecef(self, dt_utc: datetime) -> tuple[np.ndarray, np.ndarray]:
        r_teme, v_teme = sgp4_state_teme(self.parsed_tle.satrec, dt_utc, self.parsed_tle.name)
        return teme_to_itrf(r_teme, v_teme, dt_utc)

    def states_eci_batch(
        self, window_start_utc: datetime, offsets_s: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray]:
        from .tle import SGP4PropagationError, datetime_to_jday

        jd0, fr0 = datetime_to_jday(window_start_utc)
        fr_arr = fr0 + np.asarray(offsets_s, dtype=np.float64) / 86400.0
        jd_arr = np.full_like(fr_arr, jd0, dtype=np.float64)
        errs, r_teme, v_teme = self.parsed_tle.satrec.sgp4_array(jd_arr, fr_arr)
        bad = np.nonzero(errs != 0)[0]
        if len(bad) > 0:
            idx = int(bad[0])
            dt_bad = window_start_utc + timedelta(seconds=float(offsets_s[idx]))
            raise SGP4PropagationError(int(errs[idx]), self.parsed_tle.name, dt_bad.isoformat())
        # Batch-rotate TEME -> J2000 using midpoint precession/nutation matrix (varies < 2e-7 rad over 24h)
        mid_off = float(offsets_s[len(offsets_s) // 2]) if len(offsets_s) > 0 else 0.0
        q_mid = teme_to_j2000_matrix(window_start_utc + timedelta(seconds=mid_off))
        r_out = np.asarray(r_teme, dtype=np.float64) @ q_mid.T
        v_out = np.asarray(v_teme, dtype=np.float64) @ q_mid.T
        return r_out, v_out


class NumericalJ2DragPropagator:
    """Documented RK8(5,3) DOP853 numerical propagator with J2 oblateness and exponential drag.

    Supports forward/backward integration from an epoch state and piecewise impulsive
    delta-v maneuvers without touching or editing any TLE.
    """

    def __init__(
        self,
        epoch_utc: datetime,
        r0_eci_km: np.ndarray,
        v0_eci_km_s: np.ndarray,
        window_start_utc: datetime,
        window_end_utc: datetime,
        bc_m2_kg: float = 0.022,
        burn_utc: datetime | None = None,
        delta_v_rtn_m_s: np.ndarray | None = None,
    ) -> None:
        self.epoch_utc = epoch_utc.astimezone(timezone.utc)
        self.r0_eci_km = np.asarray(r0_eci_km, dtype=np.float64)
        self.v0_eci_km_s = np.asarray(v0_eci_km_s, dtype=np.float64)
        self.bc_m2_kg = float(bc_m2_kg)
        self.window_start_utc = window_start_utc.astimezone(timezone.utc)
        self.window_end_utc = window_end_utc.astimezone(timezone.utc)
        self.burn_utc = burn_utc.astimezone(timezone.utc) if burn_utc is not None else None
        self.delta_v_rtn_m_s = (
            np.asarray(delta_v_rtn_m_s, dtype=np.float64) if delta_v_rtn_m_s is not None else None
        )

        self._segments: list[tuple[float, float, object]] = []
        self._build_segments()

    def _integrate_span(self, t_start_s: float, t_end_s: float, y0: np.ndarray) -> object:
        if abs(t_end_s - t_start_s) < 1e-9:
            return lambda _t: y0
        sol = solve_ivp(
            fun=lambda t, y: _j2_drag_rhs(t, y, self.bc_m2_kg),
            t_span=(t_start_s, t_end_s),
            y0=y0,
            method="DOP853",
            rtol=1e-9,
            atol=1e-11,
            dense_output=True,
        )
        if not sol.success:
            raise RuntimeError(f"DOP853 propagation failed: {sol.message}")
        return sol.sol

    def _build_segments(self) -> None:
        t0 = 0.0
        t_win_start = (self.window_start_utc - self.epoch_utc).total_seconds()
        t_win_end = (self.window_end_utc - self.epoch_utc).total_seconds()
        y_epoch = np.concatenate([self.r0_eci_km, self.v0_eci_km_s])

        # Determine minimum and maximum integration times from epoch
        if self.burn_utc is None or self.delta_v_rtn_m_s is None or np.linalg.norm(self.delta_v_rtn_m_s) == 0.0:
            t_min = min(t_win_start, t0) - 60.0
            t_max = max(t_win_end, t0) + 60.0
            if t_min < t0:
                seg_back = self._integrate_span(t0, t_min, y_epoch)
                self._segments.append((t_min, t0, seg_back))
            if t_max > t0:
                seg_fwd = self._integrate_span(t0, t_max, y_epoch)
                self._segments.append((t0, t_max, seg_fwd))
            return

        t_burn = (self.burn_utc - self.epoch_utc).total_seconds()
        if t_burn < t0:
            raise ValueError("Maneuver burn time cannot precede state epoch")

        t_min = min(t_win_start, t0) - 60.0
        if t_min < t0:
            seg_back = self._integrate_span(t0, t_min, y_epoch)
            self._segments.append((t_min, t0, seg_back))

        # Pre-burn forward leg from epoch to burn_utc
        seg_pre = self._integrate_span(t0, t_burn, y_epoch)
        self._segments.append((t0, t_burn, seg_pre))

        y_burn = np.asarray(seg_pre(t_burn), dtype=np.float64)
        r_burn = y_burn[:3]
        v_burn = y_burn[3:]
        dv_eci_km_s = rtn_basis(r_burn, v_burn) @ (self.delta_v_rtn_m_s / 1000.0)
        y_post = np.concatenate([r_burn, v_burn + dv_eci_km_s])

        t_max = max(t_win_end, t_burn) + 60.0
        seg_post = self._integrate_span(t_burn, t_max, y_post)
        self._segments.append((t_burn, t_max, seg_post))

    def state_eci(self, dt_utc: datetime) -> tuple[np.ndarray, np.ndarray]:
        t_s = (dt_utc.astimezone(timezone.utc) - self.epoch_utc).total_seconds()
        for t_lo, t_hi, sol in self._segments:
            lo = min(t_lo, t_hi) - 1e-6
            hi = max(t_lo, t_hi) + 1e-6
            if lo <= t_s <= hi:
                y = np.asarray(sol(t_s), dtype=np.float64)
                return y[:3], y[3:]
        raise ValueError(f"Requested time {dt_utc.isoformat()} outside propagated span")

    def state_ecef(self, dt_utc: datetime) -> tuple[np.ndarray, np.ndarray]:
        r_eci, v_eci = self.state_eci(dt_utc)
        return j2000_to_itrf(r_eci, v_eci, dt_utc)

    def states_eci_batch(
        self, window_start_utc: datetime, offsets_s: np.ndarray
    ) -> tuple[np.ndarray, np.ndarray]:
        offsets = np.asarray(offsets_s, dtype=np.float64)
        base_s = (window_start_utc.astimezone(timezone.utc) - self.epoch_utc).total_seconds()
        t_arr = base_s + offsets
        r_out = np.empty((len(t_arr), 3), dtype=np.float64)
        v_out = np.empty((len(t_arr), 3), dtype=np.float64)
        assigned = np.zeros(len(t_arr), dtype=bool)
        for t_lo, t_hi, sol in self._segments:
            lo = min(t_lo, t_hi) - 1e-6
            hi = max(t_lo, t_hi) + 1e-6
            mask = (~assigned) & (t_arr >= lo) & (t_arr <= hi)
            if np.any(mask):
                y = np.asarray(sol(t_arr[mask]), dtype=np.float64)
                if y.ndim == 1:
                    y = y[:, None]
                r_out[mask] = y[:3].T
                v_out[mask] = y[3:].T
                assigned |= mask
        if not np.all(assigned):
            raise ValueError("One or more batch timestamps fall outside propagated span")
        return r_out, v_out


def keplerian_to_eci(
    sma_km: float,
    ecc: float,
    inc_deg: float,
    raan_deg: float,
    argp_deg: float,
    true_anom_deg: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Convert classical Keplerian orbital elements to J2000 ECI (km, km/s)."""
    p = sma_km * (1.0 - ecc * ecc)
    nu = np.radians(true_anom_deg)
    r_pf = np.array(
        [
            p * np.cos(nu) / (1.0 + ecc * np.cos(nu)),
            p * np.sin(nu) / (1.0 + ecc * np.cos(nu)),
            0.0,
        ],
        dtype=np.float64,
    )
    v_scale = float(np.sqrt(MU_EARTH_KM3_S2 / p))
    v_pf = np.array(
        [
            -v_scale * np.sin(nu),
            v_scale * (ecc + np.cos(nu)),
            0.0,
        ],
        dtype=np.float64,
    )

    inc = np.radians(inc_deg)
    raan = np.radians(raan_deg)
    argp = np.radians(argp_deg)

    cO, sO = np.cos(raan), np.sin(raan)
    co, so = np.cos(argp), np.sin(argp)
    ci, si = np.cos(inc), np.sin(inc)

    rot = np.array(
        [
            [cO * co - sO * so * ci, -cO * so - sO * co * ci, sO * si],
            [sO * co + cO * so * ci, -sO * so + cO * co * ci, -cO * si],
            [so * si, co * si, ci],
        ],
        dtype=np.float64,
    )
    return rot @ r_pf, rot @ v_pf


def sample_trajectory(
    propagator: OrbitPropagator,
    window_start_utc: datetime,
    duration_s: float,
    step_s: float = 60.0,
) -> list[dict]:
    """Sample inertial and Earth-fixed positions uniformly across the window."""
    n_steps = int(np.floor(duration_s / step_s)) + 1
    offsets = np.linspace(0.0, duration_s, n_steps)
    r_eci_all, v_eci_all = propagator.states_eci_batch(window_start_utc, offsets)
    points: list[dict] = []
    for idx, off in enumerate(offsets):
        t = window_start_utc + timedelta(seconds=float(off))
        r_eci = r_eci_all[idx]
        r_ecef, _ = j2000_to_itrf(r_eci, v_eci_all[idx], t)
        points.append(
            {
                "t_offset_s": round(float(off), 2),
                "utc": t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "eci_km": [round(float(x), 3) for x in r_eci],
                "ecef_km": [round(float(x), 3) for x in r_ecef],
            }
        )
    return points


def state_to_orbital_elements(r_eci_km: np.ndarray, v_eci_km_s: np.ndarray) -> dict[str, float]:
    """Compute osculating classical orbital elements from ECI state vector (km, km/s)."""
    r = np.asarray(r_eci_km, dtype=np.float64)
    v = np.asarray(v_eci_km_s, dtype=np.float64)
    r_norm = float(np.linalg.norm(r))
    v_norm = float(np.linalg.norm(v))
    h = np.cross(r, v)
    h_norm = float(np.linalg.norm(h))
    inc_deg = float(np.degrees(np.arccos(np.clip(h[2] / max(h_norm, 1e-12), -1.0, 1.0))))
    e_vec = ((v_norm * v_norm - MU_EARTH_KM3_S2 / r_norm) * r - float(np.dot(r, v)) * v) / MU_EARTH_KM3_S2
    ecc = float(np.linalg.norm(e_vec))
    energy = 0.5 * v_norm * v_norm - MU_EARTH_KM3_S2 / r_norm
    sma_km = -MU_EARTH_KM3_S2 / (2.0 * energy) if abs(energy) > 1e-9 else r_norm
    period_min = (2.0 * np.pi * np.sqrt(abs(sma_km) ** 3 / MU_EARTH_KM3_S2)) / 60.0
    apogee_km = sma_km * (1.0 + ecc) - RE_EARTH_KM
    perigee_km = sma_km * (1.0 - ecc) - RE_EARTH_KM
    return {
        "inclination_deg": round(inc_deg, 4),
        "eccentricity": round(ecc, 6),
        "orbital_period_min": round(float(period_min), 3),
        "apogee_km": round(float(apogee_km), 3),
        "perigee_km": round(float(perigee_km), 3),
    }
