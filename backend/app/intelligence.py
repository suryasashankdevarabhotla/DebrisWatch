"""Explainable AI (XAI) layer: seeded Isolation Forest telemetry anomaly scoring & structured rationales."""

from __future__ import annotations

import math
from typing import Any, Literal, Optional

import numpy as np
from pydantic import BaseModel, Field

Severity5 = Literal["GREEN", "YELLOW", "ORANGE", "RED", "PURPLE"]


class TelemetryAnomalyRequest(BaseModel):
    satellite_name: str
    norad_id: Optional[int] = None
    subsystem: Literal[
        "Battery",
        "Power",
        "Solar Array",
        "Communications",
        "Thermal",
        "Sensor",
        "Attitude",
        "Orbit Deviation",
        "Propulsion",
        "Debris Warning",
        "Re-entry Warning",
    ]
    parameter_name: str
    unit: str
    measured_value: Optional[float] = None
    normal_min: Optional[float] = None
    normal_max: Optional[float] = None
    history_values: list[float] = Field(default_factory=list)
    data_age_minutes: float = Field(default=0.5, ge=0.0)
    telemetry_connected: bool = True
    seed: int = 2027301


class XAIExplanation(BaseModel):
    what_happened: str
    why_flagged: str
    influencing_parameters: list[str]
    supporting_evidence: str
    input_reliability: str
    remaining_uncertainty: str
    alternatives_compared: str
    recommendation_rationale: str


class TelemetryAnomalyResponse(BaseModel):
    satellite_name: str
    norad_id: Optional[int] = None
    subsystem: str
    severity: Severity5
    severity_label: str
    isolation_forest_score: Optional[float] = None
    z_score: Optional[float] = None
    ewma_residual: Optional[float] = None
    physics_rule_triggered: bool
    ml_advisory_flagged: bool
    recovery_alternatives: list[dict[str, Any]] = Field(default_factory=list)
    explanation: XAIExplanation


class IsolationTreeNode:
    def __init__(self, size: int, feat: int = -1, split: float = 0.0, left=None, right=None):
        self.size = size
        self.feat = feat
        self.split = split
        self.left = left
        self.right = right


def _c_factor(n: int) -> float:
    if n <= 1:
        return 0.0
    if n == 2:
        return 1.0
    return 2.0 * (math.log(n - 1) + 0.5772156649) - (2.0 * (n - 1) / n)


def _build_itree(x: np.ndarray, depth: int, max_depth: int, rng: np.random.Generator) -> IsolationTreeNode:
    n, d = x.shape
    if depth >= max_depth or n <= 1:
        return IsolationTreeNode(size=n)
    cols = [c for c in range(d) if float(np.ptp(x[:, c])) > 1e-12]
    if not cols:
        return IsolationTreeNode(size=n)
    feat = int(rng.choice(cols))
    lo = float(np.min(x[:, feat]))
    hi = float(np.max(x[:, feat]))
    split = float(rng.uniform(lo, hi))
    mask = x[:, feat] < split
    return IsolationTreeNode(
        size=n,
        feat=feat,
        split=split,
        left=_build_itree(x[mask], depth + 1, max_depth, rng),
        right=_build_itree(x[~mask], depth + 1, max_depth, rng),
    )


def _path_len(node: IsolationTreeNode, pt: np.ndarray, depth: int) -> float:
    if node.feat < 0 or node.left is None or node.right is None:
        return depth + _c_factor(node.size)
    if pt[node.feat] < node.split:
        return _path_len(node.left, pt, depth + 1)
    return _path_len(node.right, pt, depth + 1)


def score_telemetry_isolation_forest(
    value: float,
    mean_ref: float,
    std_ref: float,
    slope: float,
    seed: int = 2027301,
) -> float:
    """Pure-NumPy seeded Isolation Forest anomaly score s in [0, 1] trained on nominal manifold."""
    rng = np.random.default_rng(seed)
    n_train = 128
    # Nominal standardized multivariate distribution [norm_dev, abs_norm_dev, norm_slope]
    z_samples = rng.normal(0.0, 1.0, size=n_train)
    slope_samples = rng.normal(0.0, 0.35, size=n_train)
    train_x = np.column_stack([z_samples, np.abs(z_samples), slope_samples])

    n_trees = 48
    max_depth = 7
    pt = np.array([
        (value - mean_ref) / max(1e-6, std_ref),
        abs(value - mean_ref) / max(1e-6, std_ref),
        slope / max(1e-6, std_ref),
    ])

    lengths = []
    for _ in range(n_trees):
        sub_idx = rng.choice(n_train, size=min(64, n_train), replace=False)
        tree = _build_itree(train_x[sub_idx], 0, max_depth, rng)
        lengths.append(_path_len(tree, pt, 0))
    mean_len = float(np.mean(lengths))
    c_n = _c_factor(min(64, n_train))
    return float(min(1.0, max(0.0, 2.0 ** (-mean_len / max(1e-6, c_n)))))


def assess_telemetry_with_xai(req: TelemetryAnomalyRequest) -> TelemetryAnomalyResponse:
    """Combine physics bounds checking with Isolation Forest & EWMA telemetry scoring and XAI."""
    if not req.telemetry_connected or req.measured_value is None:
        return TelemetryAnomalyResponse(
            satellite_name=req.satellite_name,
            norad_id=req.norad_id,
            subsystem=req.subsystem,
            severity="PURPLE",
            severity_label="Insufficient Tracking / Disconnected Telemetry",
            physics_rule_triggered=False,
            ml_advisory_flagged=False,
            explanation=XAIExplanation(
                what_happened=f"{req.subsystem} parameter '{req.parameter_name}' has no connected live measurement.",
                why_flagged="Telemetry disconnected or measurement missing — classified as Insufficient Tracking Information (Purple), NEVER healthy.",
                influencing_parameters=[f"{req.parameter_name} availability", f"data_age={req.data_age_minutes:.1f}m"],
                supporting_evidence="Missing or stale observation channel.",
                input_reliability="Unavailable (no verified live operator sample).",
                remaining_uncertainty="Subsystem thermal/power health cannot be bounded without verified readings.",
                alternatives_compared="Wait for verified beacon vs query operator ground station.",
                recommendation_rationale="Verify telemetry feed connection before clearing watch status; send no spacecraft commands.",
            ),
        )

    val = float(req.measured_value)
    lo = req.normal_min
    hi = req.normal_max
    if lo is not None and hi is not None and hi > lo:
        mean_ref = 0.5 * (lo + hi)
        std_ref = (hi - lo) / 4.0  # normal range spans ~ +/- 2 sigma
    elif len(req.history_values) >= 3:
        mean_ref = float(np.mean(req.history_values))
        std_ref = max(1e-3, float(np.std(req.history_values)))
    else:
        mean_ref = val
        std_ref = 1.0

    hist = req.history_values if req.history_values else [mean_ref]
    slope = (val - float(hist[-1])) if len(hist) >= 1 else 0.0
    if len(hist) >= 2:
        slope = (val - float(hist[0])) / max(1.0, float(len(hist)))

    ewma = float(hist[0])
    for h in hist[1:]:
        ewma = 0.35 * float(h) + 0.65 * ewma
    ewma_residual = val - ewma
    z_val = (val - mean_ref) / max(1e-6, std_ref)
    if_score = score_telemetry_isolation_forest(val, mean_ref, std_ref, slope, seed=req.seed)

    above = hi is not None and val > hi
    below = lo is not None and val < lo
    physics_breach = above or below
    if hi is not None and val > hi:
        margin_pct = ((val - hi) / max(1e-6, (hi - lo) if lo is not None else abs(hi))) * 100.0
    elif lo is not None and val < lo:
        margin_pct = ((lo - val) / max(1e-6, (hi - lo) if hi is not None else abs(lo))) * 100.0
    else:
        margin_pct = 0.0

    ml_flagged = if_score >= 0.63

    if physics_breach and margin_pct >= 20.0:
        sev: Severity5 = "RED"
        sev_label = "Critical"
    elif physics_breach:
        sev = "ORANGE"
        sev_label = "Warning"
    elif ml_flagged or abs(z_val) >= 2.0:
        sev = "YELLOW"
        sev_label = "Advisory"
    else:
        sev = "GREEN"
        sev_label = "Normal"

    # Educational fictional recovery comparison options (when anomalous)
    alts = []
    if sev != "GREEN":
        delta_to_safe = (
            val - hi if hi is not None and val > hi else (lo - val if lo is not None and val < lo else abs(val - mean_ref))
        )
        alts = [
            {
                "option_id": "no-action",
                "label": "No Intervention (Baseline Trend)",
                "residual_risk": "High — parameter stays outside limit or worsens along observed trend",
                "recovery_min": None,
                "mission_impact": "None initially; rising failure risk if fault persists.",
                "recommended": False,
            },
            {
                "option_id": "duty-cycle",
                "label": "Simulated Non-Essential Load Shedding (-35% Duty Cycle)",
                "residual_risk": "Low — projected return inside nominal corridor",
                "recovery_min": round(max(2.0, abs(delta_to_safe) * 0.55), 1),
                "mission_impact": "Temporary payload pause (~15–20 min); telemetry & station-keeping preserved.",
                "recommended": True,
            },
            {
                "option_id": "sun-safe",
                "label": "Simulated Safe-Mode Attitude Hold",
                "residual_risk": "Minimal — maximizes thermal/power margin",
                "recovery_min": round(max(4.0, abs(delta_to_safe) * 0.4), 1),
                "mission_impact": "Full science payload suspension until operator review.",
                "recommended": False,
            },
        ]

    bound_text = f"[{lo}, {hi}] {req.unit}" if (lo is not None and hi is not None) else f"historical baseline {mean_ref:.2f} {req.unit}"
    return TelemetryAnomalyResponse(
        satellite_name=req.satellite_name,
        norad_id=req.norad_id,
        subsystem=req.subsystem,
        severity=sev,
        severity_label=sev_label,
        isolation_forest_score=round(if_score, 3),
        z_score=round(z_val, 2),
        ewma_residual=round(ewma_residual, 3),
        physics_rule_triggered=physics_breach,
        ml_advisory_flagged=ml_flagged,
        recovery_alternatives=alts,
        explanation=XAIExplanation(
            what_happened=f"{req.subsystem} '{req.parameter_name}' measured {val:.2f} {req.unit} vs normal band {bound_text}.",
            why_flagged=(
                f"Exceeded supplied physical threshold ({margin_pct:.1f}% past limit) with Isolation Forest score {if_score:.2f}."
                if physics_breach
                else (
                    f"Within static threshold but statistical anomaly (IF={if_score:.2f}, Z={z_val:+.2f}) detected deviation from recent baseline."
                    if ml_flagged
                    else "Measured value sits cleanly inside normal bounds and Isolation Forest nominal manifold."
                )
            ),
            influencing_parameters=[
                f"{req.parameter_name}={val:.2f} {req.unit}",
                f"Z-score={z_val:+.2f}",
                f"EWMA residual={ewma_residual:+.2f} {req.unit}",
                f"Isolation Forest score={if_score:.3f}",
            ],
            supporting_evidence=f"{len(hist)} prior sample(s); age {req.data_age_minutes:.1f} min.",
            input_reliability="Fresh observation channel (<5 min)" if req.data_age_minutes <= 5 else f"Aged sample ({req.data_age_minutes:.1f} min old)",
            remaining_uncertainty="Statistical anomaly score highlights unusual behavior; physical cause remains under investigation until corroborated.",
            alternatives_compared="Baseline continuation vs Load-Shedding duty-cycle adjustment vs Full Safe-Mode hold.",
            recommendation_rationale=(
                "Load shedding minimizes mission disruption while stabilizing nominal margin in educational simulation."
                if sev != "GREEN"
                else "Continue routine monitoring; zero intervention indicated."
            ),
        ),
    )
