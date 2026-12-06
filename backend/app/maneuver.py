"""Simulated collision-avoidance maneuver analysis and catalog re-screening.

All maneuvers apply impulsive RTN delta-v directly to the spacecraft's osculating ECI
state vector and propagate using the same documented DOP853 J2+Drag model over the
same evaluation window. TLEs are never edited to simulate maneuvers.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import numpy as np

from .frames import rtn_cov_to_eci
from .probability import compute_b_plane_pc
from .propagator import NumericalJ2DragPropagator, OrbitPropagator, sample_trajectory
from .schemas import AvoidanceAnalysis, ManeuverOption, SecondaryEncounterCheck
from .screening import compute_separation_series, global_minimum_separation, screen_pair


@dataclass(frozen=True)
class AvoidanceConstraints:
    max_delta_v_m_s: float = 1.50
    max_pc: float = 1e-4
    min_separation_km: float = 1.50
    min_sigma_clearance: float = 2.50
    secondary_min_sep_km: float = 1.00


@dataclass(frozen=True)
class CandidateBurnSpec:
    option_id: str
    label: str
    description: str
    is_baseline: bool
    burn_offset_s: float | None
    delta_v_rtn_m_s: tuple[float, float, float]
    mission_impact: str
    mission_impact_acceptable: bool


def evaluate_avoidance_options(
    primary_id: str,
    primary_epoch_utc: datetime,
    primary_r0_eci_km: np.ndarray,
    primary_v0_eci_km_s: np.ndarray,
    primary_bc_m2_kg: float,
    primary_cov_rtn_km2: np.ndarray | None,
    primary_hbr_m: float | None,
    target_alert_id: str,
    target_secondary_id: str,
    secondary_objects: dict[str, dict],
    burn_specs: list[CandidateBurnSpec],
    window_start_utc: datetime,
    duration_s: float,
    constraints: AvoidanceConstraints = AvoidanceConstraints(),
    is_fictional: bool = True,
) -> AvoidanceAnalysis:
    """Compare No Action against simulated maneuver alternatives with full catalog re-screening."""
    window_end_utc = window_start_utc + timedelta(seconds=duration_s)
    target_meta = secondary_objects[target_secondary_id]
    target_prop: OrbitPropagator = target_meta["propagator"]

    evaluated: list[ManeuverOption] = []

    for spec in burn_specs:
        dv_vec = np.asarray(spec.delta_v_rtn_m_s, dtype=np.float64)
        dv_mag = float(np.linalg.norm(dv_vec))
        burn_dt = (
            window_start_utc + timedelta(seconds=spec.burn_offset_s)
            if spec.burn_offset_s is not None
            else None
        )

        prop = NumericalJ2DragPropagator(
            epoch_utc=primary_epoch_utc,
            r0_eci_km=primary_r0_eci_km,
            v0_eci_km_s=primary_v0_eci_km_s,
            window_start_utc=window_start_utc,
            window_end_utc=window_end_utc,
            bc_m2_kg=primary_bc_m2_kg,
            burn_utc=burn_dt,
            delta_v_rtn_m_s=dv_vec if not spec.is_baseline else None,
        )

        # Primary target conjunction re-evaluation
        post_ca = global_minimum_separation(
            primary=prop,
            secondary=target_prop,
            window_start_utc=window_start_utc,
            duration_s=duration_s,
            coarse_step_s=20.0,
        )

        # Rotate RTN covariance into ECI at post-TCA
        cov1_eci = (
            rtn_cov_to_eci(primary_cov_rtn_km2, post_ca.primary_eci_km, post_ca.primary_vel_eci_km_s)
            if primary_cov_rtn_km2 is not None
            else None
        )
        cov2_rtn = target_meta.get("cov_rtn_km2")
        cov2_eci = (
            rtn_cov_to_eci(cov2_rtn, post_ca.secondary_eci_km, post_ca.secondary_vel_eci_km_s)
            if cov2_rtn is not None
            else None
        )

        pc_eval = compute_b_plane_pc(
            r_rel_eci_km=post_ca.secondary_eci_km - post_ca.primary_eci_km,
            v_rel_eci_km_s=post_ca.secondary_vel_eci_km_s - post_ca.primary_vel_eci_km_s,
            cov1_eci_km2=cov1_eci,
            cov2_eci_km2=cov2_eci,
            hbr1_m=primary_hbr_m,
            hbr2_m=target_meta.get("hbr_m"),
            is_fictional=is_fictional,
        )

        # Re-screen against ALL other catalog objects in the scenario
        secondary_checks: list[SecondaryEncounterCheck] = []
        for other_id, other_meta in secondary_objects.items():
            if other_id == target_secondary_id:
                continue
            hits = screen_pair(
                primary=prop,
                secondary=other_meta["propagator"],
                window_start_utc=window_start_utc,
                duration_s=duration_s,
                threshold_km=10.0,
                coarse_step_s=20.0,
            )
            for hit in hits:
                oc1 = (
                    rtn_cov_to_eci(primary_cov_rtn_km2, hit.primary_eci_km, hit.primary_vel_eci_km_s)
                    if primary_cov_rtn_km2 is not None
                    else None
                )
                oc2_rtn = other_meta.get("cov_rtn_km2")
                oc2 = (
                    rtn_cov_to_eci(oc2_rtn, hit.secondary_eci_km, hit.secondary_vel_eci_km_s)
                    if oc2_rtn is not None
                    else None
                )
                opc = compute_b_plane_pc(
                    r_rel_eci_km=hit.secondary_eci_km - hit.primary_eci_km,
                    v_rel_eci_km_s=hit.secondary_vel_eci_km_s - hit.primary_vel_eci_km_s,
                    cov1_eci_km2=oc1,
                    cov2_eci_km2=oc2,
                    hbr1_m=primary_hbr_m,
                    hbr2_m=other_meta.get("hbr_m"),
                    is_fictional=is_fictional,
                )
                violates = (hit.min_separation_km < constraints.secondary_min_sep_km) or (
                    opc.pc is not None and opc.pc > constraints.max_pc
                )
                secondary_checks.append(
                    SecondaryEncounterCheck(
                        object_id=other_id,
                        object_name=other_meta["name"],
                        tca_utc=hit.tca_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                        min_separation_km=round(hit.min_separation_km, 4),
                        pc=opc.pc,
                        pc_status=opc.pc_status,
                        violates_safety_threshold=violates,
                    )
                )

        # Evaluate acceptance rules
        rejections: list[str] = []
        if dv_mag > constraints.max_delta_v_m_s:
            rejections.append(
                f"Exceeds fuel-use proxy budget ({dv_mag:.2f} m/s > {constraints.max_delta_v_m_s:.2f} m/s max)."
            )
        if not spec.mission_impact_acceptable:
            rejections.append(f"Mission constraint violated: {spec.mission_impact}")
        violating_secs = [s for s in secondary_checks if s.violates_safety_threshold]
        if violating_secs:
            sec_desc = ", ".join(
                f"{s.object_name} ({s.min_separation_km:.3f} km)" for s in violating_secs
            )
            rejections.append(
                f"Secondary re-screening failed: introduces unsafe close approach with {sec_desc}."
            )

        if pc_eval.pc_status == "UNAVAILABLE" or pc_eval.pc is None:
            rejections.append(
                "Cannot certify Simulated Pc <= 1.0e-4 because covariance is missing (Pc unavailable)."
            )
        else:
            if pc_eval.pc > constraints.max_pc:
                rejections.append(
                    f"Post-maneuver Simulated Pc ({pc_eval.pc:.2e}) remains above {constraints.max_pc:.1e} ceiling."
                )
            if post_ca.min_separation_km < constraints.min_separation_km:
                rejections.append(
                    f"Post-maneuver separation ({post_ca.min_separation_km:.3f} km) below {constraints.min_separation_km:.2f} km floor."
                )
            if (
                pc_eval.mahalanobis_distance is not None
                and pc_eval.mahalanobis_distance < constraints.min_sigma_clearance
            ):
                rejections.append(
                    f"Insufficient uncertainty clearance ({pc_eval.mahalanobis_distance:.2f}-sigma < {constraints.min_sigma_clearance:.1f}-sigma required under current covariance)."
                )

        if spec.is_baseline:
            status = "REJECTED" if rejections else "QUALIFIES"
            rationale = (
                "Baseline No Action fails collision risk threshold."
                if rejections
                else "Baseline already meets risk criteria."
            )
        else:
            status = "REJECTED" if rejections else "QUALIFIES"
            rationale = (
                "Rejected: " + " ".join(rejections)
                if rejections
                else (
                    f"Qualifies: achieves {post_ca.min_separation_km:.3f} km separation "
                    f"({pc_eval.mahalanobis_distance:.1f}-sigma clearance, {pc_eval.pc_label}) at {dv_mag:.2f} m/s delta-v."
                )
            )

        traj_pts = sample_trajectory(prop, window_start_utc, duration_s, step_s=90.0)
        sep_series = compute_separation_series(
            primary=prop,
            secondary=target_prop,
            window_start_utc=window_start_utc,
            duration_s=duration_s,
            step_s=60.0,
            focus_tca_offset_s=post_ca.tca_offset_s,
        )

        evaluated.append(
            ManeuverOption(
                option_id=spec.option_id,
                label=spec.label,
                description=spec.description,
                is_baseline=spec.is_baseline,
                burn_offset_s=spec.burn_offset_s,
                burn_utc=burn_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if burn_dt else None,
                delta_v_rtn_m_s=[round(float(x), 4) for x in dv_vec],
                delta_v_magnitude_m_s=round(dv_mag, 4),
                fuel_proxy_pct=round((dv_mag / constraints.max_delta_v_m_s) * 100.0, 1),
                mission_impact=spec.mission_impact,
                mission_impact_acceptable=spec.mission_impact_acceptable,
                post_tca_utc=post_ca.tca_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                post_tca_offset_s=round(post_ca.tca_offset_s, 3),
                post_min_separation_km=round(post_ca.min_separation_km, 4),
                post_relative_speed_km_s=round(post_ca.relative_speed_km_s, 4),
                post_pc=pc_eval.pc,
                post_pc_status=pc_eval.pc_status,
                post_pc_label=pc_eval.pc_label,
                sigma_clearance_ratio=(
                    round(pc_eval.mahalanobis_distance, 2)
                    if pc_eval.mahalanobis_distance is not None
                    else None
                ),
                secondary_encounters=secondary_checks,
                status=status,
                rejection_reasons=rejections,
                selection_rationale=rationale,
                post_trajectory_points=traj_pts,
                post_separation_series=sep_series,
            )
        )

    qualifying = [opt for opt in evaluated if not opt.is_baseline and opt.status == "QUALIFIES"]
    recommended_id: str | None = None
    if qualifying:
        best = min(
            qualifying,
            key=lambda opt: (opt.delta_v_magnitude_m_s, -opt.post_min_separation_km, opt.option_id),
        )
        recommended_id = best.option_id
        best.status = "RECOMMENDED"
        best.selection_rationale = (
            f"Recommended (lowest-cost qualifying option at {best.delta_v_magnitude_m_s:.2f} m/s delta-v): "
            f"raises separation to {best.post_min_separation_km:.3f} km ({best.post_pc_label}, "
            f"{best.sigma_clearance_ratio:.1f}-sigma clearance) with zero secondary conflicts."
        )
        summary = (
            f"Recommend {best.label} ({best.delta_v_magnitude_m_s:.2f} m/s delta-v fuel proxy): "
            f"lowest-cost option meeting Simulated Pc <= {constraints.max_pc:.1e}, "
            f"{constraints.min_sigma_clearance:.1f}-sigma uncertainty clearance, and secondary re-screening."
        )
    else:
        if any(opt.post_pc_status == "UNAVAILABLE" for opt in evaluated):
            summary = (
                "No simulated option can be certified: uncertainty covariance is missing (Pc unavailable). "
                "Acquire fresh tracking data before committing a maneuver; review geometric separations below."
            )
        else:
            summary = (
                "No tested maneuver qualifies under current fuel, mission, secondary-conjunction, "
                "and uncertainty-clearance constraints. Re-plan burn epoch or request tracking refinement."
            )

    criterion_summary = (
        f"Qualifying rule: Simulated Pc <= {constraints.max_pc:.1e}, "
        f"separation >= {constraints.min_separation_km:.2f} km, "
        f"uncertainty clearance >= {constraints.min_sigma_clearance:.1f}-sigma, "
        f"delta-v <= {constraints.max_delta_v_m_s:.2f} m/s, zero secondary violations; select lowest delta-v."
    )

    return AvoidanceAnalysis(
        supported=True,
        target_alert_id=target_alert_id,
        recommended_option_id=recommended_id,
        recommendation_summary=summary,
        criterion_summary=criterion_summary,
        options=evaluated,
    )
