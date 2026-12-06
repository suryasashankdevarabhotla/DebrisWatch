"""Robustness tracking variants: Nominal, Stale, Incomplete, and Noisy input transformations.

Every variant modifies the underlying physical orbital inputs (epoch/drag drift, missing
covariance, or seeded measurement noise) and triggers full re-propagation, re-screening,
Pc recomputation, risk re-ranking, and avoidance re-evaluation.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import numpy as np

from .frames import rtn_basis
from .propagator import NumericalJ2DragPropagator
from .schemas import DataConfidence, TrackingVariant


NOISY_DEFAULT_SEED = 2027042


@dataclass(frozen=True)
class PerturbedSecondaryInput:
    epoch_utc: datetime
    r_epoch_eci_km: np.ndarray
    v_epoch_eci_km_s: np.ndarray
    bc_m2_kg: float
    cov_rtn_km2: np.ndarray | None
    hbr_m: float | None
    epoch_age_hours: float
    freshness_label: str
    data_confidence: DataConfidence
    seed_used: int | None = None


def apply_tracking_variant(
    variant: TrackingVariant,
    object_id: str,
    nominal_epoch_utc: datetime,
    nominal_r_eci_km: np.ndarray,
    nominal_v_eci_km_s: np.ndarray,
    nominal_bc_m2_kg: float,
    nominal_cov_rtn_km2: np.ndarray | None,
    nominal_hbr_m: float | None,
    window_start_utc: datetime,
    window_end_utc: datetime,
    seed: int = NOISY_DEFAULT_SEED,
    apply_stale_drift: bool = False,
) -> PerturbedSecondaryInput:
    """Transform nominal object inputs according to the selected tracking quality variant."""
    if variant == "nominal":
        return PerturbedSecondaryInput(
            epoch_utc=nominal_epoch_utc,
            r_epoch_eci_km=np.asarray(nominal_r_eci_km, dtype=np.float64),
            v_epoch_eci_km_s=np.asarray(nominal_v_eci_km_s, dtype=np.float64),
            bc_m2_kg=nominal_bc_m2_kg,
            cov_rtn_km2=np.asarray(nominal_cov_rtn_km2, dtype=np.float64)
            if nominal_cov_rtn_km2 is not None
            else None,
            hbr_m=nominal_hbr_m,
            epoch_age_hours=0.5,
            freshness_label="Nominal (0.5 h old)",
            data_confidence="HIGH",
            seed_used=None,
        )

    if variant == "incomplete":
        # Missing values stay strictly missing (None), never fabricated or zeroed
        return PerturbedSecondaryInput(
            epoch_utc=nominal_epoch_utc,
            r_epoch_eci_km=np.asarray(nominal_r_eci_km, dtype=np.float64),
            v_epoch_eci_km_s=np.asarray(nominal_v_eci_km_s, dtype=np.float64),
            bc_m2_kg=nominal_bc_m2_kg,
            cov_rtn_km2=None,
            hbr_m=nominal_hbr_m,
            epoch_age_hours=6.0,
            freshness_label="Incomplete (Covariance Missing)",
            data_confidence="MISSING_UNCERTAINTY",
            seed_used=None,
        )

    if variant == "stale":
        stale_age_hours = 42.0
        stale_epoch = nominal_epoch_utc - timedelta(hours=stale_age_hours)
        # Rewind exact state to 42h earlier under truth ballistic coefficient
        rewind_prop = NumericalJ2DragPropagator(
            epoch_utc=nominal_epoch_utc,
            r0_eci_km=nominal_r_eci_km,
            v0_eci_km_s=nominal_v_eci_km_s,
            window_start_utc=stale_epoch,
            window_end_utc=window_end_utc,
            bc_m2_kg=nominal_bc_m2_kg,
        )
        r_old, v_old = rewind_prop.state_eci(stale_epoch)

        # For primary threat object (or objects flagged for stale drag drift), introduce
        # realistic unmodeled solar-flux/drag coefficient mismatch + slight epoch velocity residual
        if apply_stale_drift:
            stale_bc = nominal_bc_m2_kg + 0.0004
            m_rtn = rtn_basis(r_old, v_old)
            # Subtle 0.3 mm/s along-track velocity residual + solar-flux drag error over 42h -> ~1.3 km drift
            v_old = v_old + m_rtn @ np.array([0.0, 3.0e-7, 0.0], dtype=np.float64)
            # Propagate forward using stale model back to window_start so solver works on stale solution
            stale_fwd = NumericalJ2DragPropagator(
                epoch_utc=stale_epoch,
                r0_eci_km=r_old,
                v0_eci_km_s=v_old,
                window_start_utc=stale_epoch,
                window_end_utc=window_start_utc,
                bc_m2_kg=stale_bc,
            )
            r_win, v_win = stale_fwd.state_eci(window_start_utc)
            bc_out = stale_bc
            epoch_out = window_start_utc
        else:
            r_win, v_win = nominal_r_eci_km, nominal_v_eci_km_s
            bc_out = nominal_bc_m2_kg
            epoch_out = nominal_epoch_utc

        # Covariance grows realistically, predominantly along-track (T) due to unmodeled drag
        if nominal_cov_rtn_km2 is not None:
            sig_base = np.sqrt(np.diag(nominal_cov_rtn_km2))
            sig_r = float(np.hypot(sig_base[0], 0.24))
            sig_t = float(np.hypot(sig_base[1], 7.40))
            sig_n = float(np.hypot(sig_base[2], 0.28))
            stale_cov = np.diag([sig_r**2, sig_t**2, sig_n**2])
        else:
            stale_cov = None

        return PerturbedSecondaryInput(
            epoch_utc=epoch_out,
            r_epoch_eci_km=np.asarray(r_win, dtype=np.float64),
            v_epoch_eci_km_s=np.asarray(v_win, dtype=np.float64),
            bc_m2_kg=bc_out,
            cov_rtn_km2=stale_cov,
            hbr_m=nominal_hbr_m,
            epoch_age_hours=stale_age_hours,
            freshness_label=f"Stale ({stale_age_hours:.0f} h old)",
            data_confidence="LOW",
            seed_used=None,
        )

    if variant == "noisy":
        # Deterministic per-object RNG derived cleanly from fixed seed + object_id
        obj_offset = sum((idx + 1) * ord(ch) for idx, ch in enumerate(object_id))
        rng = np.random.default_rng(int(seed) + obj_offset)

        m_rtn = rtn_basis(nominal_r_eci_km, nominal_v_eci_km_s)
        pos_noise_sig_rtn = np.array([0.05, 0.14, 0.05], dtype=np.float64)  # km
        vel_noise_sig_rtn = np.array([0.000005, 0.000008, 0.000005], dtype=np.float64)  # km/s

        dr_rtn = rng.normal(0.0, pos_noise_sig_rtn)
        dv_rtn = rng.normal(0.0, vel_noise_sig_rtn)

        r_noisy = np.asarray(nominal_r_eci_km, dtype=np.float64) + m_rtn @ dr_rtn
        v_noisy = np.asarray(nominal_v_eci_km_s, dtype=np.float64) + m_rtn @ dv_rtn

        if nominal_cov_rtn_km2 is not None:
            noisy_cov = np.asarray(nominal_cov_rtn_km2, dtype=np.float64) + np.diag(
                [0.45**2, 1.15**2, 0.42**2]
            )
        else:
            noisy_cov = None

        return PerturbedSecondaryInput(
            epoch_utc=nominal_epoch_utc,
            r_epoch_eci_km=r_noisy,
            v_epoch_eci_km_s=v_noisy,
            bc_m2_kg=nominal_bc_m2_kg,
            cov_rtn_km2=noisy_cov,
            hbr_m=nominal_hbr_m,
            epoch_age_hours=2.0,
            freshness_label=f"Noisy (Seed {seed})",
            data_confidence="LOW",
            seed_used=seed,
        )

    raise ValueError(f"Unsupported tracking variant: {variant}")
