"""Deterministic, inspectable adaptive risk ranking and screening priority engine."""

from __future__ import annotations

from dataclasses import dataclass
import math

from .schemas import DataConfidence, RiskTier, ScreeningPriority


@dataclass(frozen=True)
class RiskAssessment:
    risk_tier: RiskTier
    screening_priority: ScreeningPriority
    adaptive_score: float
    rank_drivers: list[str]


def assess_conjunction_risk(
    min_separation_km: float,
    time_to_tca_hours: float,
    relative_speed_km_s: float,
    pc: float | None,
    pc_status: str,
    data_confidence: DataConfidence,
    epoch_age_hours: float,
    sigma_rtn_km: list[float] | None = None,
    is_harmless_crossing: bool = False,
) -> RiskAssessment:
    """Compute adaptive risk tier, separate screening priority, and explicit rank drivers.

    Distinguishes clearly between:
    - Proven High Risk (high Simulated Pc with valid/fresh covariance)
    - Uncertain Review Required (diluted Pc under stale/noisy tracking or missing uncertainty)
    - Public TLE-only Screening Priority (no Pc invented when covariance/size unavailable)
    """
    if is_harmless_crossing:
        return RiskAssessment(
            risk_tier="SAFE_CROSSING",
            screening_priority="NOT_APPLICABLE",
            adaptive_score=0.05,
            rank_drivers=[
                f"Orbital paths cross geometrically, but equal-UTC separation remains {min_separation_km:.1f} km.",
                "Phasing separation prevents any true close approach in the evaluation window.",
            ],
        )

    drivers: list[str] = []

    # Time urgency factor: peaks as TCA approaches within 6h
    urgency = 1.0 / (1.0 + max(0.0, time_to_tca_hours) / 4.0)
    if time_to_tca_hours <= 3.0:
        drivers.append(f"Imminent TCA in {time_to_tca_hours:.2f} h increases operational urgency.")
    elif time_to_tca_hours <= 12.0:
        drivers.append(f"Near-term TCA in {time_to_tca_hours:.2f} h keeps decision window tight.")
    else:
        drivers.append(f"TCA is {time_to_tca_hours:.2f} h away, allowing additional tracking passes.")

    # Geometry proximity score (0..40)
    proximity_score = 40.0 * math.exp(-min_separation_km / 2.5)
    drivers.append(
        f"Minimum separation {min_separation_km:.3f} km at {relative_speed_km_s:.2f} km/s relative speed."
    )

    # Check uncertainty envelope overlap when covariance exists
    max_sigma_km = max(sigma_rtn_km) if sigma_rtn_km else None
    within_3sigma = (
        max_sigma_km is not None and min_separation_km <= 3.0 * max_sigma_km
    )

    # Case 1: Pc unavailable (Incomplete tracking or public TLE-only)
    if pc_status == "UNAVAILABLE" or pc is None:
        if min_separation_km <= 1.5 or (min_separation_km <= 5.0 and time_to_tca_hours <= 6.0):
            priority: ScreeningPriority = "CRITICAL_REVIEW"
            priority_boost = 45.0
        elif min_separation_km <= 10.0:
            priority = "ELEVATED_REVIEW"
            priority_boost = 28.0
        else:
            priority = "ROUTINE_WATCH"
            priority_boost = 12.0

        freshness_penalty = min(15.0, max(0.0, epoch_age_hours) * 0.25)
        score = priority_boost + proximity_score + 20.0 * urgency + freshness_penalty

        drivers.append("Simulated Pc unavailable (missing covariance or HBR); ranked by Screening Priority instead.")
        if data_confidence == "MISSING_UNCERTAINTY":
            drivers.append("Missing uncertainty covariance requires tracking update — do not assume low risk.")
        if epoch_age_hours > 12.0:
            drivers.append(f"Tracking epoch age ({epoch_age_hours:.1f} h) elevates review priority.")

        return RiskAssessment(
            risk_tier="UNCERTAIN_REVIEW",
            screening_priority=priority,
            adaptive_score=round(score, 3),
            rank_drivers=drivers,
        )

    # Case 2: Valid Simulated Pc available
    # Log-Pc score normalized cleanly: 1e-2 -> ~55, 1e-4 -> ~35, 1e-7 -> ~5
    pc_clamped = max(pc, 1e-12)
    pc_score = max(0.0, (math.log10(pc_clamped) + 9.0) * 7.5)

    if pc >= 1e-4 and data_confidence == "HIGH":
        tier: RiskTier = "PROVEN_HIGH_RISK"
        priority = "NOT_APPLICABLE"
        score = 50.0 + pc_score + 20.0 * urgency + 0.35 * proximity_score
        drivers.append(f"Proven High Risk: Simulated Pc {pc:.2e} exceeds 1.0e-4 red threshold with High data confidence.")
    elif pc >= 1e-4 and data_confidence in ("MEDIUM", "LOW"):
        tier = "PROVEN_HIGH_RISK"
        priority = "CRITICAL_REVIEW"
        score = 48.0 + pc_score + 20.0 * urgency + 0.35 * proximity_score + 6.0
        drivers.append(
            f"Simulated Pc {pc:.2e} exceeds 1.0e-4 under {data_confidence.lower()} confidence; burn & tracking check advised."
        )
    elif within_3sigma and data_confidence in ("LOW", "MEDIUM"):
        # Classic probability dilution case: Pc < 1e-4 ONLY because covariance grew large!
        tier = "UNCERTAIN_REVIEW"
        priority = "CRITICAL_REVIEW" if min_separation_km <= 5.0 else "ELEVATED_REVIEW"
        # Ensure uncertain diluted events stay visibly flagged above calm low-risk passes
        score = 42.0 + 0.6 * pc_score + 22.0 * urgency + 0.75 * proximity_score
        drivers.append(
            f"Probability dilution warning: Simulated Pc ({pc:.2e}) dropped due to enlarged uncertainty "
            f"(max 1-sigma {max_sigma_km:.2f} km), while miss distance remains within 3-sigma envelope."
        )
        drivers.append("Classified as Uncertain — Review Required rather than safe.")
    elif pc >= 1e-5 or min_separation_km <= 3.0:
        tier = "ELEVATED"
        priority = "ELEVATED_REVIEW" if data_confidence != "HIGH" else "NOT_APPLICABLE"
        score = 22.0 + pc_score + 15.0 * urgency + 0.4 * proximity_score
        drivers.append(f"Elevated watch: Simulated Pc {pc:.2e} in yellow band (1e-5 to 1e-4) or close geometry.")
    else:
        tier = "LOW_RISK"
        priority = "ROUTINE_WATCH" if data_confidence != "HIGH" else "NOT_APPLICABLE"
        score = pc_score + 10.0 * urgency + 0.25 * proximity_score
        drivers.append(f"Low simulated Pc ({pc:.2e}) with separation outside critical uncertainty envelope.")

    return RiskAssessment(
        risk_tier=tier,
        screening_priority=priority,
        adaptive_score=round(score, 3),
        rank_drivers=drivers,
    )


def assign_ranks(alerts_raw: list[dict]) -> list[dict]:
    """Assign deterministic adaptive_rank and distance_baseline_rank in place."""
    if not alerts_raw:
        return alerts_raw

    # Distance-only baseline: smallest min_separation_km gets rank 1
    by_dist = sorted(
        range(len(alerts_raw)),
        key=lambda idx: (alerts_raw[idx]["min_separation_km"], alerts_raw[idx]["tca_offset_s"]),
    )
    for rank_idx, item_idx in enumerate(by_dist, start=1):
        alerts_raw[item_idx]["distance_baseline_rank"] = rank_idx

    # Adaptive rank: highest adaptive_score gets rank 1 (harmless crossings always bottom)
    by_adaptive = sorted(
        range(len(alerts_raw)),
        key=lambda idx: (
            -alerts_raw[idx]["adaptive_score"],
            alerts_raw[idx]["min_separation_km"],
            alerts_raw[idx]["tca_offset_s"],
        ),
    )
    for rank_idx, item_idx in enumerate(by_adaptive, start=1):
        alerts_raw[item_idx]["adaptive_rank"] = rank_idx

    return [alerts_raw[idx] for idx in by_adaptive]
