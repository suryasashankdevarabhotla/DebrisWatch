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


def _explain_delta_v_rtn(dv_vec: np.ndarray, is_baseline: bool) -> str:
    """Plain-language summary of whether the simulated delta-v speeds up, slows down, or changes direction."""
    if is_baseline or float(np.linalg.norm(dv_vec)) < 1e-6:
        return "No velocity change applied; maintains baseline trajectory."
    r_ms, t_ms, n_ms = float(dv_vec[0]), float(dv_vec[1]), float(dv_vec[2])
    parts: list[str] = []
    if t_ms > 0.02:
        parts.append(f"speeds up along-track (+{t_ms:.2f} m/s T, prograde phasing)")
    elif t_ms < -0.02:
        parts.append(f"slows down along-track ({t_ms:.2f} m/s T, retrograde phasing)")
    if abs(r_ms) > 0.02:
        direction = "outward" if r_ms > 0 else "inward"
        parts.append(f"nudges radially {direction} ({r_ms:+.2f} m/s R)")
    if abs(n_ms) > 0.02:
        direction = "normal (+N)" if n_ms > 0 else "anti-normal (-N)"
        parts.append(f"changes orbital plane direction {direction} ({n_ms:+.2f} m/s N)")
    if not parts:
        return "Minimal micro-impulse adjustment."
    text = "; ".join(parts)
    return text[0].upper() + text[1:] + "."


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
    target_tca_offset_s: float | None = None,
    baseline_min_sep_km: float | None = None,
    external_catalog_objects: list[dict] | None = None,
    external_frame: str = "J2000",
    max_epoch_skew_days: float = 30.0,
) -> AvoidanceAnalysis:
    """Compare No Action against simulated maneuver alternatives with scenario + optional external catalogue re-screening.

    All positions are compared in a common inertial frame (J2000 ECI) at identical UTC epochs.
    Incompatible frames or stale/divergent epochs are explicitly excluded and never reported as all-clear.
    """
    window_end_utc = window_start_utc + timedelta(seconds=duration_s)
    target_meta = secondary_objects[target_secondary_id]
    target_prop: OrbitPropagator = target_meta["propagator"]

    # Validate optional external catalogue objects for common frame & epoch compatibility
    compatible_ext: list[dict] = []
    ext_excluded_reasons: list[str] = []
    if external_catalog_objects is not None:
        if external_frame.upper() not in ("J2000", "EME2000", "GCRS", "ICRF"):
            ext_excluded_reasons.append(
                f"External catalogue frame '{external_frame}' is incompatible with J2000 ECI comparison without transformation."
            )
        else:
            for ext in external_catalog_objects:
                ext_id = str(ext.get("object_id") or ext.get("norad") or "UNKNOWN")
                ext_name = str(ext.get("name") or ext_id)
                ext_prop = ext.get("propagator")
                ext_ep = ext.get("epoch")
                if ext_prop is None:
                    ext_excluded_reasons.append(f"{ext_name} ({ext_id}): missing propagator.")
                    continue
                if isinstance(ext_ep, datetime):
                    skew_days = abs((window_start_utc - ext_ep).total_seconds()) / 86400.0
                    if skew_days > max_epoch_skew_days:
                        ext_excluded_reasons.append(
                            f"{ext_name} ({ext_id}): epoch skew {skew_days:.1f} d exceeds ±{max_epoch_skew_days:.0f} d compatibility limit."
                        )
                        continue
                compatible_ext.append({"object_id": ext_id, "name": ext_name, "propagator": ext_prop})

    # Order baseline first so separation_delta_km and original TCA are known deterministically
    ordered_specs = sorted(burn_specs, key=lambda s: (0 if s.is_baseline else 1))
    orig_tca_off = target_tca_offset_s
    orig_min_sep = baseline_min_sep_km

    evaluated: list[ManeuverOption] = []

    for spec in ordered_specs:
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

        # Primary target conjunction re-evaluation (localize around target TCA if target object has multiple passes)
        if target_tca_offset_s is not None:
            local_lo = max(0.0, target_tca_offset_s - 1200.0)
            local_hi = min(duration_s, target_tca_offset_s + 1200.0)
            local_start = window_start_utc + timedelta(seconds=local_lo)
            local_ca = global_minimum_separation(
                primary=prop,
                secondary=target_prop,
                window_start_utc=local_start,
                duration_s=max(60.0, local_hi - local_lo),
                coarse_step_s=20.0,
            )
            # Re-express offset relative to window_start_utc
            from .screening import CloseApproach
            post_ca = CloseApproach(
                tca_utc=local_ca.tca_utc,
                tca_offset_s=(local_ca.tca_utc - window_start_utc).total_seconds(),
                min_separation_km=local_ca.min_separation_km,
                relative_speed_km_s=local_ca.relative_speed_km_s,
                primary_eci_km=local_ca.primary_eci_km,
                primary_vel_eci_km_s=local_ca.primary_vel_eci_km_s,
                secondary_eci_km=local_ca.secondary_eci_km,
                secondary_vel_eci_km_s=local_ca.secondary_vel_eci_km_s,
            )
        else:
            post_ca = global_minimum_separation(
                primary=prop,
                secondary=target_prop,
                window_start_utc=window_start_utc,
                duration_s=duration_s,
                coarse_step_s=20.0,
            )

        if spec.is_baseline:
            if orig_tca_off is None:
                orig_tca_off = post_ca.tca_offset_s
            if orig_min_sep is None:
                orig_min_sep = post_ca.min_separation_km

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

        # Optional post-maneuver screening against compatible external catalogue objects (common J2000 frame & UTC epochs)
        for ext in compatible_ext:
            try:
                ext_hits = screen_pair(
                    primary=prop,
                    secondary=ext["propagator"],
                    window_start_utc=window_start_utc,
                    duration_s=duration_s,
                    threshold_km=10.0,
                    coarse_step_s=30.0,
                )
            except Exception as exc:
                if not any(ext["object_id"] in r for r in ext_excluded_reasons):
                    ext_excluded_reasons.append(f"{ext['name']} ({ext['object_id']}): screening failed ({exc}).")
                continue
            for hit in ext_hits:
                violates = hit.min_separation_km < constraints.secondary_min_sep_km
                secondary_checks.append(
                    SecondaryEncounterCheck(
                        object_id=ext["object_id"],
                        object_name=ext["name"],
                        tca_utc=hit.tca_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                        min_separation_km=round(hit.min_separation_km, 4),
                        pc=None,
                        pc_status="UNAVAILABLE",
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

        lead_time_s = (
            round(float(orig_tca_off - spec.burn_offset_s), 2)
            if (not spec.is_baseline and spec.burn_offset_s is not None and orig_tca_off is not None)
            else None
        )
        sep_delta = round(
            float(post_ca.min_separation_km - (orig_min_sep if orig_min_sep is not None else post_ca.min_separation_km)),
            4,
        )

        color_role: str = "yellow" if spec.is_baseline else ("red" if status == "REJECTED" else "cyan")
        orb_dev_km = round(
            float(dv_mag * max(0.0, (orig_tca_off - spec.burn_offset_s)) / 1000.0)
            if (not spec.is_baseline and spec.burn_offset_s is not None and orig_tca_off is not None)
            else 0.0,
            3,
        )
        downtime_min = 0.0 if spec.is_baseline else (1.5 if spec.mission_impact_acceptable else 12.0)

        evaluated.append(
            ManeuverOption(
                option_id=spec.option_id,
                label=spec.label,
                description=spec.description,
                is_baseline=spec.is_baseline,
                burn_offset_s=spec.burn_offset_s,
                burn_utc=burn_dt.strftime("%Y-%m-%dT%H:%M:%SZ") if burn_dt else None,
                lead_time_before_tca_s=lead_time_s,
                delta_v_rtn_m_s=[round(float(x), 4) for x in dv_vec],
                delta_v_magnitude_m_s=round(dv_mag, 4),
                delta_v_explanation=_explain_delta_v_rtn(dv_vec, spec.is_baseline),
                fuel_proxy_pct=round((dv_mag / constraints.max_delta_v_m_s) * 100.0, 1),
                mission_impact=spec.mission_impact,
                mission_impact_acceptable=spec.mission_impact_acceptable,
                post_tca_utc=post_ca.tca_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                post_tca_offset_s=round(post_ca.tca_offset_s, 3),
                post_min_separation_km=round(post_ca.min_separation_km, 4),
                separation_delta_km=sep_delta,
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
                trajectory_color_role=color_role,
                orbital_deviation_km=orb_dev_km,
                operational_downtime_min=downtime_min,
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
        best.trajectory_color_role = "green"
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

    included_sec = sum(1 for oid in secondary_objects if oid != target_secondary_id)
    excluded_notes = [f"{target_secondary_id}: primary encounter target verified directly, not double-counted as secondary."]
    excluded_notes.extend(ext_excluded_reasons)

    if external_catalog_objects is None:
        ver_cov = "scenario-only"
        residual_note = (
            "Secondary check covered scenario objects only; full external catalogue was NOT screened. "
            "Do not interpret zero secondary alerts as global all-clear."
        )
    elif len(ext_excluded_reasons) > 0:
        ver_cov = "partial"
        residual_note = (
            f"External catalogue check was partial ({len(compatible_ext)} compatible checked, "
            f"{len(ext_excluded_reasons)} excluded). Missing coverage is never an all-clear."
        )
    else:
        ver_cov = "complete"
        residual_note = (
            f"Checked scenario objects plus all {len(compatible_ext)} compatible external catalogue objects "
            "in common J2000 ECI frame over the evaluation window. Remaining risk reflects unmodeled perturbations and public element uncertainty."
        )

    return AvoidanceAnalysis(
        supported=True,
        target_alert_id=target_alert_id,
        recommended_option_id=recommended_id,
        recommendation_summary=summary,
        criterion_summary=criterion_summary,
        options=evaluated,
        verification_included_objects=included_sec + len(compatible_ext),
        verification_excluded_reasons=excluded_notes,
        verification_coverage=ver_cov,
        verification_window_utc=f"{window_start_utc.strftime('%Y-%m-%dT%H:%M:%SZ')} / {window_end_utc.strftime('%Y-%m-%dT%H:%M:%SZ')}",
        catalogue_secondary_checked=len(compatible_ext),
        catalogue_secondary_excluded=len(ext_excluded_reasons),
        residual_risk_note=residual_note,
    )
