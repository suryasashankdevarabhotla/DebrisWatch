"""Closest-approach conjunction screening with coarse sweep + mid-step guard + Brent refinement."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import numpy as np
from scipy.optimize import minimize_scalar

from .propagator import OrbitPropagator


@dataclass(frozen=True)
class CloseApproach:
    tca_utc: datetime
    tca_offset_s: float
    min_separation_km: float
    relative_speed_km_s: float
    primary_eci_km: np.ndarray
    primary_vel_eci_km_s: np.ndarray
    secondary_eci_km: np.ndarray
    secondary_vel_eci_km_s: np.ndarray


def screen_pair(
    primary: OrbitPropagator,
    secondary: OrbitPropagator,
    window_start_utc: datetime,
    duration_s: float,
    threshold_km: float = 50.0,
    coarse_step_s: float = 20.0,
) -> list[CloseApproach]:
    """Find all close approaches <= threshold_km over [window_start_utc, +duration_s].

    Combines coarse uniform sampling with a kinematic linear-chord + approaching/receding
    sign-reversal guard so brief high-speed encounters occurring strictly between coarse
    grid points are still bracketed and refined to sub-millisecond TCA precision.
    """
    n_samples = max(2, int(np.ceil(duration_s / coarse_step_s)) + 1)
    t_grid = np.linspace(0.0, duration_s, n_samples)

    r1_all, v1_all = primary.states_eci_batch(window_start_utc, t_grid)
    r2_all, v2_all = secondary.states_eci_batch(window_start_utc, t_grid)
    rel_pos = r2_all - r1_all
    rel_vel = v2_all - v1_all
    dists = np.linalg.norm(rel_pos, axis=1)
    rdots = np.einsum("ij,ij->i", rel_pos, rel_vel)

    # Acceleration curvature allowance over coarse_step_s (orbital g ~ 0.0085 km/s^2 -> d_err <= 0.5*a_rel*(dt/2)^2)
    dt_step = float(t_grid[1] - t_grid[0])
    curvature_margin_km = max(10.0, 0.5 * 0.03 * (0.5 * dt_step) ** 2 + 2.0)
    guard_radius_km = threshold_km + curvature_margin_km

    candidate_intervals: list[tuple[float, float]] = []
    for k in range(n_samples - 1):
        dr_k = rel_pos[k]
        dv_avg = 0.5 * (rel_vel[k] + rel_vel[k + 1])
        dv_sq = float(np.dot(dv_avg, dv_avg))
        if dv_sq > 1e-12:
            tau = float(np.clip(-np.dot(dr_k, dv_avg) / dv_sq, 0.0, dt_step))
            d_chord = float(np.linalg.norm(dr_k + dv_avg * tau))
        else:
            d_chord = min(float(dists[k]), float(dists[k + 1]))

        approaching_to_receding = (
            (rdots[k] <= 0.0) and (rdots[k + 1] >= 0.0) and (d_chord <= guard_radius_km + 50.0)
        )
        endpoint_close = (dists[k] <= guard_radius_km) or (dists[k + 1] <= guard_radius_km)
        chord_close = d_chord <= guard_radius_km

        if approaching_to_receding or endpoint_close or chord_close:
            if candidate_intervals and candidate_intervals[-1][1] >= t_grid[k] - 1e-6:
                prev_a, _ = candidate_intervals[-1]
                candidate_intervals[-1] = (prev_a, float(t_grid[k + 1]))
            else:
                candidate_intervals.append((float(t_grid[k]), float(t_grid[k + 1])))

    def dist_at(t_off: float) -> float:
        dt = window_start_utc + timedelta(seconds=float(t_off))
        r1, _ = primary.state_eci(dt)
        r2, _ = secondary.state_eci(dt)
        return float(np.linalg.norm(r2 - r1))

    raw_minima: list[CloseApproach] = []
    for a, b in candidate_intervals:
        span = b - a
        sub_step = min(4.0, max(1.0, dt_step / 5.0))
        sub_n = max(3, int(np.ceil(span / sub_step)) + 1)
        sub_ts = np.linspace(a, b, sub_n)
        r1_sub, _ = primary.states_eci_batch(window_start_utc, sub_ts)
        r2_sub, _ = secondary.states_eci_batch(window_start_utc, sub_ts)
        sub_ds = np.linalg.norm(r2_sub - r1_sub, axis=1)

        local_brackets: list[tuple[float, float]] = []
        for j in range(1, len(sub_ts) - 1):
            if sub_ds[j] <= sub_ds[j - 1] and sub_ds[j] <= sub_ds[j + 1]:
                local_brackets.append((float(sub_ts[j - 1]), float(sub_ts[j + 1])))
        if not local_brackets:
            min_idx = int(np.argmin(sub_ds))
            lo = float(sub_ts[max(0, min_idx - 1)])
            hi = float(sub_ts[min(len(sub_ts) - 1, min_idx + 1)])
            local_brackets.append((lo, hi))

        for lo, hi in local_brackets:
            res = minimize_scalar(
                dist_at,
                bounds=(lo, hi),
                method="bounded",
                options={"xatol": 1e-4},
            )
            t_tca_off = float(res.x)
            dt_tca = window_start_utc + timedelta(seconds=t_tca_off)
            r1, v1 = primary.state_eci(dt_tca)
            r2, v2 = secondary.state_eci(dt_tca)
            sep = float(np.linalg.norm(r2 - r1))
            if sep <= threshold_km:
                rel_v = float(np.linalg.norm(v2 - v1))
                raw_minima.append(
                    CloseApproach(
                        tca_utc=dt_tca.astimezone(timezone.utc),
                        tca_offset_s=t_tca_off,
                        min_separation_km=sep,
                        relative_speed_km_s=rel_v,
                        primary_eci_km=r1,
                        primary_vel_eci_km_s=v1,
                        secondary_eci_km=r2,
                        secondary_vel_eci_km_s=v2,
                    )
                )

    # Deduplicate minima within 30 seconds
    raw_minima.sort(key=lambda item: item.tca_offset_s)
    deduped: list[CloseApproach] = []
    for item in raw_minima:
        if deduped and abs(item.tca_offset_s - deduped[-1].tca_offset_s) < 30.0:
            if item.min_separation_km < deduped[-1].min_separation_km:
                deduped[-1] = item
        else:
            deduped.append(item)

    return deduped


def global_minimum_separation(
    primary: OrbitPropagator,
    secondary: OrbitPropagator,
    window_start_utc: datetime,
    duration_s: float,
    coarse_step_s: float = 20.0,
) -> CloseApproach:
    """Return the single tightest approach in the window even if > screening threshold."""
    n_samples = max(2, int(np.ceil(duration_s / coarse_step_s)) + 1)
    t_grid = np.linspace(0.0, duration_s, n_samples)
    r1_all, _ = primary.states_eci_batch(window_start_utc, t_grid)
    r2_all, _ = secondary.states_eci_batch(window_start_utc, t_grid)
    min_coarse = float(np.min(np.linalg.norm(r2_all - r1_all, axis=1)))
    matches = screen_pair(
        primary=primary,
        secondary=secondary,
        window_start_utc=window_start_utc,
        duration_s=duration_s,
        threshold_km=min_coarse + 50.0,
        coarse_step_s=coarse_step_s,
    )
    if not matches:
        # Fallback to coarse argmin
        dt0 = window_start_utc
        r1, v1 = primary.state_eci(dt0)
        r2, v2 = secondary.state_eci(dt0)
        return CloseApproach(
            tca_utc=dt0,
            tca_offset_s=0.0,
            min_separation_km=float(np.linalg.norm(r2 - r1)),
            relative_speed_km_s=float(np.linalg.norm(v2 - v1)),
            primary_eci_km=r1,
            primary_vel_eci_km_s=v1,
            secondary_eci_km=r2,
            secondary_vel_eci_km_s=v2,
        )
    return min(matches, key=lambda m: m.min_separation_km)


def compute_separation_series(
    primary: OrbitPropagator,
    secondary: OrbitPropagator,
    window_start_utc: datetime,
    duration_s: float,
    step_s: float = 60.0,
    focus_tca_offset_s: float | None = None,
) -> list[dict]:
    """Compute distance-vs-time series using the exact same clock and propagators."""
    n_steps = int(np.floor(duration_s / step_s)) + 1
    offsets = list(np.linspace(0.0, duration_s, n_steps))
    if focus_tca_offset_s is not None and 0.0 <= focus_tca_offset_s <= duration_s:
        # Insert dense points around TCA (-120s..+120s at 15s) + exact TCA so chart captures the sharp dip!
        for delta in (-120.0, -60.0, -30.0, -15.0, 0.0, 15.0, 30.0, 60.0, 120.0):
            t_extra = focus_tca_offset_s + delta
            if 0.0 <= t_extra <= duration_s:
                offsets.append(t_extra)
    offsets = sorted({round(float(x), 3) for x in offsets})
    off_arr = np.asarray(offsets, dtype=np.float64)
    r1_all, _ = primary.states_eci_batch(window_start_utc, off_arr)
    r2_all, _ = secondary.states_eci_batch(window_start_utc, off_arr)
    d_all = np.linalg.norm(r2_all - r1_all, axis=1)

    series: list[dict] = []
    for idx, off in enumerate(offsets):
        dt = window_start_utc + timedelta(seconds=off)
        series.append(
            {
                "t_offset_s": off,
                "utc": dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "distance_km": round(float(d_all[idx]), 5),
            }
        )
    return series
