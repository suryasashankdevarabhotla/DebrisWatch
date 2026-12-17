"""Full 6x6 state-covariance propagation (STM), CCSDS CDM/OEM/OPM validation, and Monte Carlo checks."""

from __future__ import annotations

from datetime import datetime, timezone
import math
import re
from typing import Any, Literal, Optional

import numpy as np
from pydantic import BaseModel, Field

from .frames import rtn_basis
from .propagator import MU_EARTH_KM3_S2

UncertaintyLabel = Literal[
    "Measured Uncertainty",
    "Estimated Uncertainty",
    "Simulated Uncertainty",
    "Uncertainty Unavailable",
]


class UncertaintyPropagateRequest(BaseModel):
    object_id: str
    object_name: str
    epoch_utc: str
    r_eci_km: list[float] = Field(min_length=3, max_length=3)
    v_eci_km_s: list[float] = Field(min_length=3, max_length=3)
    cov_6x6_rtn: Optional[list[list[float]]] = None  # km^2, km*km/s, (km/s)^2
    cov_6x6_eci: Optional[list[list[float]]] = None
    horizon_hours: float = Field(default=6.0, ge=0.0, le=72.0)
    data_age_hours: float = Field(default=0.5, ge=0.0, le=240.0)
    uncertainty_label: UncertaintyLabel = "Simulated Uncertainty"
    source: str = "Simulated 6x6 RTN Covariance"
    mc_samples: int = Field(default=400, ge=50, le=2000)
    seed: int = 2027201


class UncertaintyStateSummary(BaseModel):
    object_id: str
    object_name: str
    epoch_utc: str
    horizon_hours: float
    data_age_hours: float
    data_quality: Literal["HIGH", "MEDIUM", "LOW", "MISSING_UNCERTAINTY"]
    uncertainty_label: UncertaintyLabel
    source: str
    position_sigma_rtn_km: Optional[list[float]] = None
    position_sigma_rtn_m: Optional[list[float]] = None
    velocity_sigma_rtn_m_s: Optional[list[float]] = None
    sigma_1d_total_pos_km: Optional[float] = None
    sigma_1d_total_vel_m_s: Optional[float] = None
    cross_corr_r_vt: Optional[float] = None
    cross_corr_t_vn: Optional[float] = None
    cov_6x6_propagated_rtn: Optional[list[list[float]]] = None
    sigma_levels_m: Optional[dict[str, list[float]]] = None
    mc_validation: Optional[dict[str, Any]] = None
    growth_curve: list[dict[str, float]] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)


class CCSDSParseResponse(BaseModel):
    valid: bool
    message_type: Literal["CDM", "OEM", "OPM", "OPERATOR_JSON", "UNKNOWN"]
    reference_frame: Optional[str] = None
    epoch_utc: Optional[str] = None
    object_name: Optional[str] = None
    object_id: Optional[str] = None
    uncertainty_label: UncertaintyLabel
    has_full_6x6_covariance: bool
    cov_6x6_rtn: Optional[list[list[float]]] = None
    position_sigma_m: Optional[list[float]] = None
    velocity_sigma_m_s: Optional[list[float]] = None
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)


def _check_utc(raw: str) -> datetime:
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _is_valid_6x6(mat: np.ndarray) -> tuple[bool, Optional[str]]:
    if mat.shape != (6, 6):
        return False, f"Expected 6x6 covariance, got {mat.shape}."
    if not np.all(np.isfinite(mat)):
        return False, "Covariance contains NaN or Inf."
    if not np.allclose(mat, mat.T, atol=1e-9, rtol=1e-5):
        return False, "Covariance matrix is asymmetric."
    sym = 0.5 * (mat + mat.T)
    eigs = np.linalg.eigvalsh(sym)
    if float(np.min(eigs)) <= 0.0:
        return False, f"Covariance matrix is not positive definite (min eigenvalue {float(np.min(eigs)):.3e})."
    return True, None


def block_rtn_to_eci_6x6(r_eci_km: np.ndarray, v_eci_km_s: np.ndarray) -> np.ndarray:
    """6x6 orthogonal frame transform mapping RTN pos/vel covariance -> J2000 ECI."""
    m = rtn_basis(r_eci_km, v_eci_km_s)
    t = np.zeros((6, 6), dtype=np.float64)
    t[:3, :3] = m
    t[3:, 3:] = m
    return t


def cw_state_transition_6x6(n_rad_s: float, dt_s: float) -> np.ndarray:
    """Analytical Hill-Clohessy-Wiltshire 6x6 State Transition Matrix Phi(dt) in RTN (km, km/s)."""
    if abs(dt_s) < 1e-9:
        return np.eye(6, dtype=np.float64)
    n = max(1e-6, float(n_rad_s))
    nt = n * dt_s
    s = math.sin(nt)
    c = math.cos(nt)

    phi = np.zeros((6, 6), dtype=np.float64)
    # Position wrt initial position (Phi_rr)
    phi[0, 0] = 4.0 - 3.0 * c
    phi[1, 0] = 6.0 * (s - nt)
    phi[1, 1] = 1.0
    phi[2, 2] = c

    # Position wrt initial velocity (Phi_rv)
    phi[0, 3] = s / n
    phi[0, 4] = 2.0 * (1.0 - c) / n
    phi[1, 3] = -2.0 * (1.0 - c) / n
    phi[1, 4] = (4.0 * s - 3.0 * nt) / n
    phi[2, 5] = s / n

    # Velocity wrt initial position (Phi_vr)
    phi[3, 0] = 3.0 * n * s
    phi[4, 0] = 6.0 * n * (c - 1.0)
    phi[5, 2] = -n * s

    # Velocity wrt initial velocity (Phi_vv)
    phi[3, 3] = c
    phi[3, 4] = 2.0 * s
    phi[4, 3] = -2.0 * s
    phi[4, 4] = 4.0 * c - 3.0
    phi[5, 5] = c
    return phi


def propagate_6x6_covariance_rtn(
    p0_rtn: np.ndarray,
    r_km: np.ndarray,
    v_km_s: np.ndarray,
    dt_s: float,
    drag_accel_sigma_km_s2: float = 2.5e-8,
) -> np.ndarray:
    """Propagate 6x6 RTN covariance using CW STM plus continuous along-track process noise Q."""
    r_mag = max(6450.0, float(np.linalg.norm(r_km)))
    n = math.sqrt(MU_EARTH_KM3_S2 / (r_mag ** 3))
    phi = cw_state_transition_6x6(n, dt_s)

    # Continuous white-noise acceleration process Q primarily in along-track & radial directions
    dt = max(0.0, float(dt_s))
    q_diag_pos = np.array([
        (0.08 * dt / 3600.0) ** 2,
        (0.45 * dt / 3600.0) ** 2,
        (0.06 * dt / 3600.0) ** 2,
    ]) * 1e-3  # subtle stochastic diffusion scaled by drag residuals
    q_a = np.array([
        (0.25 * drag_accel_sigma_km_s2) ** 2,
        (1.0 * drag_accel_sigma_km_s2) ** 2,
        (0.20 * drag_accel_sigma_km_s2) ** 2,
    ])
    q_mat = np.zeros((6, 6), dtype=np.float64)
    if dt > 0.0:
        for ax in range(3):
            q_mat[ax, ax] = q_a[ax] * (dt ** 3) / 3.0 + q_diag_pos[ax]
            q_mat[ax, ax + 3] = q_a[ax] * (dt ** 2) / 2.0
            q_mat[ax + 3, ax] = q_a[ax] * (dt ** 2) / 2.0
            q_mat[ax + 3, ax + 3] = q_a[ax] * dt

    p_prop = phi @ p0_rtn @ phi.T + q_mat
    return 0.5 * (p_prop + p_prop.T)


def evaluate_uncertainty_6x6(req: UncertaintyPropagateRequest) -> UncertaintyStateSummary:
    """Evaluate 6x6 uncertainty propagation, freshness quality, growth curve & Monte Carlo check."""
    r = np.asarray(req.r_eci_km, dtype=np.float64)
    v = np.asarray(req.v_eci_km_s, dtype=np.float64)

    p0_rtn: Optional[np.ndarray] = None
    notes: list[str] = []

    if req.cov_6x6_rtn is not None:
        cand = np.asarray(req.cov_6x6_rtn, dtype=np.float64)
        ok, err = _is_valid_6x6(cand)
        if not ok:
            return UncertaintyStateSummary(
                object_id=req.object_id,
                object_name=req.object_name,
                epoch_utc=req.epoch_utc,
                horizon_hours=req.horizon_hours,
                data_age_hours=req.data_age_hours,
                data_quality="MISSING_UNCERTAINTY",
                uncertainty_label="Uncertainty Unavailable",
                source=req.source,
                notes=[err or "Invalid 6x6 RTN covariance."],
            )
        p0_rtn = 0.5 * (cand + cand.T)
    elif req.cov_6x6_eci is not None:
        cand = np.asarray(req.cov_6x6_eci, dtype=np.float64)
        ok, err = _is_valid_6x6(cand)
        if not ok:
            return UncertaintyStateSummary(
                object_id=req.object_id,
                object_name=req.object_name,
                epoch_utc=req.epoch_utc,
                horizon_hours=req.horizon_hours,
                data_age_hours=req.data_age_hours,
                data_quality="MISSING_UNCERTAINTY",
                uncertainty_label="Uncertainty Unavailable",
                source=req.source,
                notes=[err or "Invalid 6x6 ECI covariance."],
            )
        t6 = block_rtn_to_eci_6x6(r, v)
        p0_rtn = t6.T @ cand @ t6
        p0_rtn = 0.5 * (p0_rtn + p0_rtn.T)
    else:
        return UncertaintyStateSummary(
            object_id=req.object_id,
            object_name=req.object_name,
            epoch_utc=req.epoch_utc,
            horizon_hours=req.horizon_hours,
            data_age_hours=req.data_age_hours,
            data_quality="MISSING_UNCERTAINTY",
            uncertainty_label="Uncertainty Unavailable",
            source=req.source,
            notes=[
                "No 6x6 covariance or CDM/OEM covariance block supplied. Never presents assumed data as measured."
            ],
        )

    if req.data_age_hours <= 6.0:
        quality = "HIGH"
    elif req.data_age_hours <= 24.0:
        quality = "MEDIUM"
    else:
        quality = "LOW"
        notes.append(f"Element/observation age ({req.data_age_hours:.1f} h) increases along-track uncertainty growth.")

    dt_s = req.horizon_hours * 3600.0
    p_end = propagate_6x6_covariance_rtn(p0_rtn, r, v, dt_s)
    sig_pos_km = [float(math.sqrt(max(0.0, p_end[i, i]))) for i in range(3)]
    sig_vel_ms = [float(math.sqrt(max(0.0, p_end[i + 3, i + 3])) * 1000.0) for i in range(3)]
    pos_m = [round(x * 1000.0, 2) for x in sig_pos_km]

    corr_rvt = float(p_end[0, 4] / max(1e-12, math.sqrt(p_end[0, 0] * p_end[4, 4])))
    corr_tvn = float(p_end[1, 5] / max(1e-12, math.sqrt(p_end[1, 1] * p_end[5, 5])))

    # Growth curve across horizon steps
    growth = []
    for h_step in (0.0, 0.25, 0.5, 0.75, 1.0):
        hh = req.horizon_hours * h_step
        ph = propagate_6x6_covariance_rtn(p0_rtn, r, v, hh * 3600.0)
        tot_p = float(math.sqrt(max(0.0, ph[0, 0] + ph[1, 1] + ph[2, 2])))
        tot_v = float(math.sqrt(max(0.0, ph[3, 3] + ph[4, 4] + ph[5, 5])) * 1000.0)
        growth.append({
            "horizon_h": round(hh, 2),
            "pos_sigma_km": round(tot_p, 4),
            "along_track_sigma_km": round(float(math.sqrt(max(0.0, ph[1, 1]))), 4),
            "vel_sigma_m_s": round(tot_v, 4),
        })

    # Seeded Monte Carlo sampling verification
    rng = np.random.default_rng(req.seed)
    samples = rng.multivariate_normal(np.zeros(6), p_end, size=req.mc_samples)
    pos_inv = np.linalg.pinv(p_end[:3, :3])
    pos_s = samples[:, :3]
    d2_3d = np.einsum("ij,jk,ik->i", pos_s, pos_inv, pos_s)
    # 3-DOF chi-squared theoretical reference: P(chi2_3 <= 1) ~ 0.1987, P(<=4) ~ 0.7385, P(<=9) ~ 0.9707
    # Along single axis (1-DOF): 68.27%, 95.45%, 99.73%
    t_std = pos_s[:, 1] / max(1e-9, sig_pos_km[1])
    mc_val = {
        "samples": req.mc_samples,
        "seed": req.seed,
        "along_track_1sigma_pct": round(float(np.mean(np.abs(t_std) <= 1.0)) * 100.0, 2),
        "along_track_2sigma_pct": round(float(np.mean(np.abs(t_std) <= 2.0)) * 100.0, 2),
        "along_track_3sigma_pct": round(float(np.mean(np.abs(t_std) <= 3.0)) * 100.0, 2),
        "ellipsoid_3d_9sigma_pct": round(float(np.mean(d2_3d <= 9.0)) * 100.0, 2),
        "reference_1d_gaussian_pct": [68.27, 95.45, 99.73],
    }

    return UncertaintyStateSummary(
        object_id=req.object_id,
        object_name=req.object_name,
        epoch_utc=req.epoch_utc,
        horizon_hours=req.horizon_hours,
        data_age_hours=req.data_age_hours,
        data_quality=quality,
        uncertainty_label=req.uncertainty_label,
        source=req.source,
        position_sigma_rtn_km=[round(x, 5) for x in sig_pos_km],
        position_sigma_rtn_m=pos_m,
        velocity_sigma_rtn_m_s=[round(x, 4) for x in sig_vel_ms],
        sigma_1d_total_pos_km=round(float(math.sqrt(sum(x * x for x in sig_pos_km))), 4),
        sigma_1d_total_vel_m_s=round(float(math.sqrt(sum(x * x for x in sig_vel_ms))), 4),
        cross_corr_r_vt=round(corr_rvt, 4),
        cross_corr_t_vn=round(corr_tvn, 4),
        cov_6x6_propagated_rtn=[[round(float(v_), 9) for v_ in row] for row in p_end],
        sigma_levels_m={
            "1sigma": pos_m,
            "2sigma": [round(x * 2.0, 2) for x in pos_m],
            "3sigma": [round(x * 3.0, 2) for x in pos_m],
        },
        mc_validation=mc_val,
        growth_curve=growth,
        notes=notes,
    )


_CDM_COV_KEYS = [
    ("CR_R", 0, 0),
    ("CT_R", 1, 0), ("CT_T", 1, 1),
    ("CN_R", 2, 0), ("CN_T", 2, 1), ("CN_N", 2, 2),
    ("CRDOT_R", 3, 0), ("CRDOT_T", 3, 1), ("CRDOT_N", 3, 2), ("CRDOT_RDOT", 3, 3),
    ("CTDOT_R", 4, 0), ("CTDOT_T", 4, 1), ("CTDOT_N", 4, 2), ("CTDOT_RDOT", 4, 3), ("CTDOT_TDOT", 4, 4),
    ("CNDOT_R", 5, 0), ("CNDOT_T", 5, 1), ("CNDOT_N", 5, 2), ("CNDOT_RDOT", 5, 3), ("CNDOT_TDOT", 5, 4), ("CNDOT_NDOT", 5, 5),
]


def parse_ccsds_or_covariance(raw_text: str) -> CCSDSParseResponse:
    """Validate and parse CCSDS CDM, OEM, OPM (KVN/JSON) or operator 6x6 covariance JSON."""
    text = raw_text.strip()
    if not text:
        return CCSDSParseResponse(
            valid=False,
            message_type="UNKNOWN",
            uncertainty_label="Uncertainty Unavailable",
            has_full_6x6_covariance=False,
            errors=["Empty message provided."],
        )

    # Support structured JSON operator / CCSDS JSON payload
    if text.startswith("{"):
        import json
        try:
            obj = json.loads(text)
            msg_kind = str(obj.get("message_type") or "OPERATOR_JSON").upper()
            if msg_kind not in ("CDM", "OEM", "OPM", "OPERATOR_JSON"):
                msg_kind = "OPERATOR_JSON"
            frame = str(obj.get("ref_frame") or obj.get("REF_FRAME") or "RTN").upper()
            epoch = str(obj.get("epoch_utc") or obj.get("EPOCH") or obj.get("TCA") or "")
            if epoch:
                _check_utc(epoch)
            mat_raw = obj.get("cov_6x6_rtn") or obj.get("cov_6x6")
            if mat_raw is None:
                return CCSDSParseResponse(
                    valid=False,
                    message_type=msg_kind,  # type: ignore[arg-type]
                    reference_frame=frame,
                    epoch_utc=epoch or None,
                    uncertainty_label="Uncertainty Unavailable",
                    has_full_6x6_covariance=False,
                    errors=["Missing cov_6x6_rtn or cov_6x6 matrix in JSON payload."],
                )
            mat = np.asarray(mat_raw, dtype=np.float64)
            ok, err = _is_valid_6x6(mat)
            if not ok:
                return CCSDSParseResponse(
                    valid=False,
                    message_type=msg_kind,  # type: ignore[arg-type]
                    reference_frame=frame,
                    epoch_utc=epoch or None,
                    uncertainty_label="Uncertainty Unavailable",
                    has_full_6x6_covariance=False,
                    errors=[err or "Invalid 6x6 covariance."],
                )
            pos_m = [round(math.sqrt(mat[i, i]) * 1000.0, 2) for i in range(3)]
            vel_ms = [round(math.sqrt(mat[i + 3, i + 3]) * 1000.0, 4) for i in range(3)]
            label: UncertaintyLabel = (
                "Measured Uncertainty"
                if str(obj.get("provenance") or "").lower() == "measured"
                else "Estimated Uncertainty"
            )
            return CCSDSParseResponse(
                valid=True,
                message_type=msg_kind,  # type: ignore[arg-type]
                reference_frame=frame,
                epoch_utc=epoch or None,
                object_name=obj.get("object_name"),
                object_id=obj.get("object_id"),
                uncertainty_label=label,
                has_full_6x6_covariance=True,
                cov_6x6_rtn=[[round(float(x), 9) for x in r] for r in mat],
                position_sigma_m=pos_m,
                velocity_sigma_m_s=vel_ms,
            )
        except Exception as exc:
            return CCSDSParseResponse(
                valid=False,
                message_type="OPERATOR_JSON",
                uncertainty_label="Uncertainty Unavailable",
                has_full_6x6_covariance=False,
                errors=[f"Invalid covariance JSON: {exc}"],
            )

    # KVN parsing for CCSDS CDM / OEM / OPM
    kv: dict[str, str] = {}
    warnings: list[str] = []
    errors: list[str] = []
    for line in text.splitlines():
        clean = line.strip()
        if not clean or clean.startswith("COMMENT") or "=" not in clean:
            continue
        k, v = clean.split("=", 1)
        k = k.strip().upper()
        # Capture optional unit annotation like [m**2]
        v_clean = re.sub(r"\[[^\]]+\]", "", v).strip()
        if k not in kv:
            kv[k] = v_clean

    if "CCSDS_CDM_VERS" in kv or "TCA" in kv or "CR_R" in kv:
        msg_type = "CDM"
    elif "CCSDS_OEM_VERS" in kv or "CX_X" in kv:
        msg_type = "OEM"
    elif "CCSDS_OPM_VERS" in kv or "SEMI_MAJOR_AXIS" in kv:
        msg_type = "OPM"
    else:
        return CCSDSParseResponse(
            valid=False,
            message_type="UNKNOWN",
            uncertainty_label="Uncertainty Unavailable",
            has_full_6x6_covariance=False,
            errors=["Unrecognized CCSDS format. Expected CCSDS_CDM_VERS, CCSDS_OEM_VERS, CCSDS_OPM_VERS, or JSON."],
        )

    frame = kv.get("REF_FRAME") or kv.get("COV_REFERENCE_FRAME") or "RTN"
    if frame not in ("RTN", "EME2000", "J2000", "GCRS", "ITRF", "ICRF"):
        errors.append(f"Unsupported CCSDS reference frame '{frame}'.")

    epoch_raw = kv.get("TCA") or kv.get("EPOCH") or kv.get("CREATION_DATE")
    if not epoch_raw:
        errors.append("Missing required UTC epoch (TCA / EPOCH / CREATION_DATE).")
    else:
        try:
            _check_utc(epoch_raw)
        except Exception:
            errors.append(f"Invalid UTC timestamp '{epoch_raw}'.")

    if errors:
        return CCSDSParseResponse(
            valid=False,
            message_type=msg_type,  # type: ignore[arg-type]
            reference_frame=frame,
            epoch_utc=epoch_raw,
            uncertainty_label="Uncertainty Unavailable",
            has_full_6x6_covariance=False,
            errors=errors,
        )

    # Extract 6x6 RTN CDM covariance (standard CCSDS CDM uses m**2, m**2/s, m**2/s**2 -> scale to km)
    mat = np.zeros((6, 6), dtype=np.float64)
    found_terms = 0
    for key, i, j in _CDM_COV_KEYS:
        if key in kv:
            try:
                val = float(kv[key])
                # Convert m^2 -> km^2 (* 1e-6), m^2/s -> km*km/s (* 1e-6), m^2/s^2 -> (km/s)^2 (* 1e-6)
                scale = 1e-6
                mat[i, j] = val * scale
                mat[j, i] = val * scale
                found_terms += 1
            except ValueError:
                errors.append(f"Non-numeric covariance field {key}={kv[key]}")

    # Handle OEM/OPM CX_X..CZDOT_ZDOT names cleanly as fallback
    if found_terms == 0:
        oem_keys = [
            ("CX_X", 0, 0), ("CY_X", 1, 0), ("CY_Y", 1, 1), ("CZ_X", 2, 0), ("CZ_Y", 2, 1), ("CZ_Z", 2, 2),
            ("CXDOT_X", 3, 0), ("CXDOT_Y", 3, 1), ("CXDOT_Z", 3, 2), ("CXDOT_XDOT", 3, 3),
            ("CYDOT_X", 4, 0), ("CYDOT_Y", 4, 1), ("CYDOT_Z", 4, 2), ("CYDOT_XDOT", 4, 3), ("CYDOT_YDOT", 4, 4),
            ("CZDOT_X", 5, 0), ("CZDOT_Y", 5, 1), ("CZDOT_Z", 5, 2), ("CZDOT_XDOT", 5, 3), ("CZDOT_YDOT", 5, 4), ("CZDOT_ZDOT", 5, 5),
        ]
        for key, i, j in oem_keys:
            if key in kv:
                try:
                    val = float(kv[key])
                    # OEM standard covariance in km^2, km^2/s, km^2/s^2
                    mat[i, j] = val
                    mat[j, i] = val
                    found_terms += 1
                except ValueError:
                    errors.append(f"Non-numeric covariance field {key}={kv[key]}")

    if found_terms == 0:
        return CCSDSParseResponse(
            valid=True,
            message_type=msg_type,  # type: ignore[arg-type]
            reference_frame=frame,
            epoch_utc=epoch_raw,
            object_name=kv.get("OBJECT1_NAME") or kv.get("OBJECT_NAME"),
            object_id=kv.get("OBJECT1_DESIGNATOR") or kv.get("OBJECT_ID"),
            uncertainty_label="Uncertainty Unavailable",
            has_full_6x6_covariance=False,
            warnings=["Valid CCSDS header without a 6x6 covariance block; uncertainty stays unavailable."],
        )

    ok, err = _is_valid_6x6(mat)
    if not ok:
        return CCSDSParseResponse(
            valid=False,
            message_type=msg_type,  # type: ignore[arg-type]
            reference_frame=frame,
            epoch_utc=epoch_raw,
            uncertainty_label="Uncertainty Unavailable",
            has_full_6x6_covariance=False,
            errors=[err or "Parsed covariance failed positive-definite consistency check."],
        )

    pos_m = [round(math.sqrt(mat[i, i]) * 1000.0, 2) for i in range(3)]
    vel_ms = [round(math.sqrt(mat[i + 3, i + 3]) * 1000.0, 4) for i in range(3)]
    return CCSDSParseResponse(
        valid=True,
        message_type=msg_type,  # type: ignore[arg-type]
        reference_frame=frame,
        epoch_utc=epoch_raw,
        object_name=kv.get("OBJECT1_NAME") or kv.get("OBJECT_NAME"),
        object_id=kv.get("OBJECT1_DESIGNATOR") or kv.get("OBJECT_ID"),
        uncertainty_label="Measured Uncertainty",
        has_full_6x6_covariance=True,
        cov_6x6_rtn=[[round(float(x), 9) for x in r] for r in mat],
        position_sigma_m=pos_m,
        velocity_sigma_m_s=vel_ms,
        warnings=warnings,
    )
