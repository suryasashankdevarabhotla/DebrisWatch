"""Scenario definitions, replay presets, public TLE playback, and custom TLE screening."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import json
from pathlib import Path
import numpy as np

from .frames import j2000_to_itrf, rtn_basis, rtn_cov_to_eci
from .maneuver import AvoidanceConstraints, CandidateBurnSpec, evaluate_avoidance_options
from .probability import compute_b_plane_pc
from .propagator import (
    NumericalJ2DragPropagator,
    SGP4Propagator,
    keplerian_to_eci,
    sample_trajectory,
)
from .ranking import assess_conjunction_risk, assign_ranks
from .robustness import NOISY_DEFAULT_SEED, apply_tracking_variant
from .schemas import (
    AvoidanceAnalysis,
    CatalogObject,
    ConjunctionAlert,
    CustomTLEScreenRequest,
    OfflineBundle,
    ScenarioSimulationResult,
    ScenarioSummary,
    TrackingVariant,
    UncertaintyEllipsoid,
    VariantComparisonRow,
)
from .screening import compute_separation_series, global_minimum_separation, screen_pair
from .tle import parse_tle_catalog

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
WINDOW_START_UTC = datetime(2026, 12, 6, 6, 0, 0, tzinfo=timezone.utc)


@dataclass(frozen=True)
class SecondaryTemplate:
    object_id: str
    name: str
    object_type: str
    source: str
    r_win_start_eci_km: np.ndarray
    v_win_start_eci_km_s: np.ndarray
    bc_m2_kg: float
    cov_rtn_km2: np.ndarray | None
    hbr_m: float
    apply_stale_drift: bool = False
    is_harmless_crossing: bool = False
    crossing_note: str | None = None


def _build_encounter_state_at_win_start(
    primary_prop_nom: NumericalJ2DragPropagator,
    tca_offset_s: float,
    miss_rtn_km: np.ndarray,
    crossing_inc_deg: float,
    retrograde_flip: bool = False,
    bc_m2_kg: float = 0.028,
    speed_scale: float = 1.022,
    radial_climb_deg: float = 3.5,
) -> tuple[np.ndarray, np.ndarray]:
    """Construct exact secondary state at TCA and propagate backward to WINDOW_START_UTC."""
    t_tca = WINDOW_START_UTC + timedelta(seconds=tca_offset_s)
    r1, v1 = primary_prop_nom.state_eci(t_tca)
    m_rtn = rtn_basis(r1, v1)
    r2_tca = r1 + m_rtn @ miss_rtn_km

    # Construct crossing orbit velocity vector on an elliptical crossing plane so object enters
    # CIVSAT-1's 540 km altitude shell cleanly once at TCA without harmonic multi-orbit echoes
    v_mag = float(np.linalg.norm(v1)) * speed_scale
    r2_hat = r2_tca / float(np.linalg.norm(r2_tca))
    inc_rad = np.radians(crossing_inc_deg)
    climb_rad = np.radians(radial_climb_deg)
    east_approx = np.cross(np.array([0.0, 0.0, 1.0]), r2_hat)
    if float(np.linalg.norm(east_approx)) < 1e-6:
        east_approx = np.array([1.0, 0.0, 0.0])
    east_hat = east_approx / float(np.linalg.norm(east_approx))
    north_hat = np.cross(r2_hat, east_hat)
    sign = -1.0 if retrograde_flip else 1.0
    horiz_dir = sign * np.cos(inc_rad) * east_hat + np.sin(inc_rad) * north_hat
    v_dir = np.cos(climb_rad) * horiz_dir + np.sin(climb_rad) * r2_hat
    v_dir /= float(np.linalg.norm(v_dir))
    v2_tca = v_mag * v_dir

    back_prop = NumericalJ2DragPropagator(
        epoch_utc=t_tca,
        r0_eci_km=r2_tca,
        v0_eci_km_s=v2_tca,
        window_start_utc=WINDOW_START_UTC,
        window_end_utc=t_tca,
        bc_m2_kg=bc_m2_kg,
    )
    return back_prop.state_eci(WINDOW_START_UTC)


@lru_cache(maxsize=1)
def _load_public_tle_catalog() -> tuple[list[dict], str]:
    tle_path = DATA_DIR / "public_tle_snapshot.tle"
    meta_path = DATA_DIR / "public_tle_metadata.json"
    parsed_list = parse_tle_catalog(tle_path.read_text(encoding="utf-8"))
    meta_json = json.loads(meta_path.read_text(encoding="utf-8"))
    meta_by_id = {int(item["norad_id"]): item for item in meta_json["objects"]}
    records = []
    for p in parsed_list:
        meta = meta_by_id.get(p.norad_id, {})
        records.append(
            {
                "parsed": p,
                "object_type": meta.get("object_type", "PAYLOAD"),
                "source": meta.get("source", "CelesTrak GP Public Snapshot"),
            }
        )
    return records, meta_json["attribution"]


@lru_cache(maxsize=1)
def _build_conjunction_templates() -> dict:
    """Build deterministic initial states for Replay 2 & Replay 3 at WINDOW_START_UTC."""
    duration_s = 6.0 * 3600.0
    window_end = WINDOW_START_UTC + timedelta(seconds=duration_s)

    # CIVSAT-1 (TerraWatch): 540 km Sun-Synchronous Civilian Earth Observation Satellite
    r_prim_0, v_prim_0 = keplerian_to_eci(
        sma_km=6918.137,
        ecc=0.0012,
        inc_deg=97.6,
        raan_deg=45.0,
        argp_deg=15.0,
        true_anom_deg=0.0,
    )
    prim_bc = 0.022
    prim_cov_rtn = np.diag([0.045**2, 0.14**2, 0.055**2])
    prim_hbr_m = 6.0

    prim_prop = NumericalJ2DragPropagator(
        epoch_utc=WINDOW_START_UTC,
        r0_eci_km=r_prim_0,
        v0_eci_km_s=v_prim_0,
        window_start_utc=WINDOW_START_UTC,
        window_end_utc=window_end,
        bc_m2_kg=prim_bc,
    )

    # 1. DEBRIS-ALPHA: primary critical threat at t = 3.50h (12600s), ~0.12 km miss, high Pc
    r_a, v_a = _build_encounter_state_at_win_start(
        primary_prop_nom=prim_prop,
        tca_offset_s=3.50 * 3600.0,
        miss_rtn_km=np.array([0.085, 0.012, 0.085], dtype=np.float64),
        crossing_inc_deg=48.0,
        retrograde_flip=True,
        bc_m2_kg=0.036,
        speed_scale=1.028,
        radial_climb_deg=4.0,
    )
    alpha = SecondaryTemplate(
        object_id="DEBRIS-ALPHA",
        name="DEBRIS-ALPHA (FENGYUN-SIM)",
        object_type="DEBRIS",
        source="DebrisWatch Fictional Safety Scenario (Synthetic State + Covariance)",
        r_win_start_eci_km=r_a,
        v_win_start_eci_km_s=v_a,
        bc_m2_kg=0.036,
        cov_rtn_km2=np.diag([0.06**2, 0.18**2, 0.07**2]),
        hbr_m=4.0,
        apply_stale_drift=True,
    )

    # 2. DEBRIS-BETA: imminent tight encounter at t = 1.15h (4140s), 1.24 km miss, high Pc -> Adaptive Rank #2, Dist Rank #3
    r_b, v_b = _build_encounter_state_at_win_start(
        primary_prop_nom=prim_prop,
        tca_offset_s=1.15 * 3600.0,
        miss_rtn_km=np.array([0.85, 0.02, 0.90], dtype=np.float64),
        crossing_inc_deg=35.0,
        retrograde_flip=False,
        bc_m2_kg=0.025,
        speed_scale=1.025,
        radial_climb_deg=-4.2,
    )
    beta = SecondaryTemplate(
        object_id="DEBRIS-BETA",
        name="DEBRIS-BETA (SL16-FRAG-SIM)",
        object_type="DEBRIS",
        source="DebrisWatch Fictional Safety Scenario (Synthetic State + Covariance)",
        r_win_start_eci_km=r_b,
        v_win_start_eci_km_s=v_b,
        bc_m2_kg=0.025,
        cov_rtn_km2=np.diag([0.36**2, 0.42**2, 0.36**2]),
        hbr_m=4.0,
        apply_stale_drift=False,
    )

    # 3. DEBRIS-GAMMA: later pass at t = 5.45h (19620s), closer geometry 1.07 km, tight low-Pc uncertainty -> Adaptive Rank #3, Dist Rank #2
    r_g, v_g = _build_encounter_state_at_win_start(
        primary_prop_nom=prim_prop,
        tca_offset_s=5.45 * 3600.0,
        miss_rtn_km=np.array([0.75, 0.01, 0.76], dtype=np.float64),
        crossing_inc_deg=62.0,
        retrograde_flip=False,
        bc_m2_kg=0.020,
        speed_scale=1.030,
        radial_climb_deg=4.5,
    )
    gamma = SecondaryTemplate(
        object_id="DEBRIS-GAMMA",
        name="DEBRIS-GAMMA (COSMOS-SIM)",
        object_type="DEBRIS",
        source="DebrisWatch Fictional Safety Scenario (Synthetic State + Covariance)",
        r_win_start_eci_km=r_g,
        v_win_start_eci_km_s=v_g,
        bc_m2_kg=0.020,
        cov_rtn_km2=np.diag([0.10**2, 0.20**2, 0.10**2]),
        hbr_m=2.0,
        apply_stale_drift=False,
    )

    # 4. DEBRIS-DELTA: safe on baseline (> 15 km away), BUT directly in the path of Option C (-0.65 m/s retrograde at t=1.40h) at t=4.65h!
    burn_c_dt = WINDOW_START_UTC + timedelta(seconds=1.40 * 3600.0)
    prop_c = NumericalJ2DragPropagator(
        epoch_utc=WINDOW_START_UTC,
        r0_eci_km=r_prim_0,
        v0_eci_km_s=v_prim_0,
        window_start_utc=WINDOW_START_UTC,
        window_end_utc=window_end,
        bc_m2_kg=prim_bc,
        burn_utc=burn_c_dt,
        delta_v_rtn_m_s=np.array([0.0, -0.65, 0.0], dtype=np.float64),
    )
    r_d, v_d = _build_encounter_state_at_win_start(
        primary_prop_nom=prop_c,
        tca_offset_s=4.65 * 3600.0,
        miss_rtn_km=np.array([0.24, 0.01, 0.22], dtype=np.float64),
        crossing_inc_deg=40.0,
        retrograde_flip=True,
        bc_m2_kg=0.026,
        speed_scale=1.026,
        radial_climb_deg=-3.8,
    )
    delta = SecondaryTemplate(
        object_id="DEBRIS-DELTA",
        name="DEBRIS-DELTA (CZ2C-FRAG-SIM)",
        object_type="ROCKET BODY",
        source="DebrisWatch Fictional Safety Scenario (Synthetic State + Covariance)",
        r_win_start_eci_km=r_d,
        v_win_start_eci_km_s=v_d,
        bc_m2_kg=0.026,
        cov_rtn_km2=np.diag([0.08**2, 0.22**2, 0.08**2]),
        hbr_m=3.0,
        apply_stale_drift=False,
    )

    burn_specs = [
        CandidateBurnSpec(
            option_id="no_action",
            label="No Action (Baseline)",
            description="Maintain nominal trajectory with no thruster firing.",
            is_baseline=True,
            burn_offset_s=None,
            delta_v_rtn_m_s=(0.0, 0.0, 0.0),
            mission_impact="No maneuver fuel cost; nominal imaging schedule.",
            mission_impact_acceptable=True,
        ),
        CandidateBurnSpec(
            option_id="burn_prograde_a",
            label="Option A · Early Prograde Phasing",
            description="Impulsive +0.36 m/s transverse burn at TCA - 2.15 h to shift along-track arrival phase.",
            is_baseline=False,
            burn_offset_s=1.35 * 3600.0,
            delta_v_rtn_m_s=(0.0, 0.36, 0.0),
            mission_impact="Minimal (+1.8 s pass shift; Earth-observation swath preserved).",
            mission_impact_acceptable=True,
        ),
        CandidateBurnSpec(
            option_id="burn_radial_normal_b",
            label="Option B · Radial + Normal Clearance",
            description="Impulsive +0.55 m/s radial and +0.74 m/s out-of-plane burn at TCA - 1.00 h.",
            is_baseline=False,
            burn_offset_s=2.50 * 3600.0,
            delta_v_rtn_m_s=(0.55, 0.0, 0.74),
            mission_impact="Moderate (0.4 deg roll slew; brief 90 s calibration pause, mission intact).",
            mission_impact_acceptable=True,
        ),
        CandidateBurnSpec(
            option_id="burn_retrograde_c",
            label="Option C · Retrograde Phasing Burn",
            description="Impulsive -0.65 m/s retrograde burn at TCA - 2.10 h.",
            is_baseline=False,
            burn_offset_s=1.40 * 3600.0,
            delta_v_rtn_m_s=(0.0, -0.65, 0.0),
            mission_impact="Moderate (-3.4 s pass shift; triggers catalog conflict).",
            mission_impact_acceptable=True,
        ),
        CandidateBurnSpec(
            option_id="burn_excess_d",
            label="Option D · High-Impulse Plane Change",
            description="Aggressive +1.85 m/s normal plane-change burn at TCA - 0.70 h.",
            is_baseline=False,
            burn_offset_s=2.80 * 3600.0,
            delta_v_rtn_m_s=(0.0, 0.0, 1.85),
            mission_impact="Severe (exceeds 1.50 m/s delta-v budget and interrupts primary payload downlink).",
            mission_impact_acceptable=False,
        ),
    ]

    return {
        "duration_s": duration_s,
        "window_end": window_end,
        "prim_r0": r_prim_0,
        "prim_v0": v_prim_0,
        "prim_bc": prim_bc,
        "prim_cov_rtn": prim_cov_rtn,
        "prim_hbr_m": prim_hbr_m,
        "secondaries": [alpha, beta, gamma, delta],
        "burn_specs": burn_specs,
    }


def _build_harmless_crossing_templates() -> dict:
    """Build Replay 1: geometric orbital intersection with 18-minute temporal separation."""
    duration_s = 3.0 * 3600.0
    window_end = WINDOW_START_UTC + timedelta(seconds=duration_s)

    r_prim_0, v_prim_0 = keplerian_to_eci(
        sma_km=6918.137,
        ecc=0.0005,
        inc_deg=97.6,
        raan_deg=0.0,
        argp_deg=0.0,
        true_anom_deg=0.0,  # Starts right at ascending node [6918.137, 0, 0]
    )
    # Crossing orbit shares the EXACT ascending node [6918.137, 0, 0] (0.0 km geometric MOID)
    # but is phased 65 degrees (~17.3 minutes) ahead so equal-UTC separation never falls below ~4,500 km!
    r_cross_0, v_cross_0 = keplerian_to_eci(
        sma_km=6918.137,
        ecc=0.0005,
        inc_deg=53.0,
        raan_deg=0.0,
        argp_deg=0.0,
        true_anom_deg=65.0,
    )
    cross_sec = SecondaryTemplate(
        object_id="CROSS-DEBRIS-A",
        name="CROSS-DEBRIS-A (PHASED-CROSSING-SIM)",
        object_type="DEBRIS",
        source="DebrisWatch Fictional Safety Scenario (Phased Crossing Demo)",
        r_win_start_eci_km=r_cross_0,
        v_win_start_eci_km_s=v_cross_0,
        bc_m2_kg=0.025,
        cov_rtn_km2=np.diag([0.08**2, 0.25**2, 0.08**2]),
        hbr_m=2.0,
        is_harmless_crossing=True,
        crossing_note=(
            "Geometric paths intersect within 0.1 km at the equatorial ascending node (RAAN = 0 deg), "
            "but CROSS-DEBRIS-A crosses 17.3 minutes ahead of CIVSAT-1. Equal-UTC comparison confirms safe separation."
        ),
    )
    return {
        "duration_s": duration_s,
        "window_end": window_end,
        "prim_r0": r_prim_0,
        "prim_v0": v_prim_0,
        "prim_bc": 0.022,
        "prim_cov_rtn": np.diag([0.05**2, 0.16**2, 0.06**2]),
        "prim_hbr_m": 4.0,
        "secondaries": [cross_sec],
    }


@lru_cache(maxsize=8)
def _compute_conjunction_variant_core(variant: TrackingVariant, seed: int) -> tuple[
    float,
    datetime,
    list[CatalogObject],
    dict[str, list],
    list[ConjunctionAlert],
    AvoidanceAnalysis,
]:
    tpl = _build_conjunction_templates()
    duration_s = tpl["duration_s"]
    window_end = tpl["window_end"]

    # Primary civilian satellite uses nominal baseline state (its own onboard GPS/GNSS is fresh)
    prim_cov = None if variant == "incomplete" else tpl["prim_cov_rtn"]
    prim_prop = NumericalJ2DragPropagator(
        epoch_utc=WINDOW_START_UTC,
        r0_eci_km=tpl["prim_r0"],
        v0_eci_km_s=tpl["prim_v0"],
        window_start_utc=WINDOW_START_UTC,
        window_end_utc=window_end,
        bc_m2_kg=tpl["prim_bc"],
    )

    objects: list[CatalogObject] = [
        CatalogObject(
            object_id="CIVSAT-1",
            norad_id=None,
            name="CIVSAT-1 (TerraWatch)",
            object_type="CIVILIAN_SATELLITE",
            source="DebrisWatch Fictional Civilian Earth-Observation Satellite",
            epoch_utc=WINDOW_START_UTC.strftime("%Y-%m-%dT%H:%M:%SZ"),
            propagation_model="RK45_J2_DRAG",
            is_fictional=True,
            hard_body_radius_m=tpl["prim_hbr_m"],
            orbital_regime="LEO 540 km SSO",
        )
    ]

    trajectories: dict[str, list] = {
        "CIVSAT-1": sample_trajectory(prim_prop, WINDOW_START_UTC, duration_s, step_s=60.0)
    }

    secondary_runtime: dict[str, dict] = {}
    raw_alerts: list[dict] = []

    for sec in tpl["secondaries"]:
        pert = apply_tracking_variant(
            variant=variant,
            object_id=sec.object_id,
            nominal_epoch_utc=WINDOW_START_UTC,
            nominal_r_eci_km=sec.r_win_start_eci_km,
            nominal_v_eci_km_s=sec.v_win_start_eci_km_s,
            nominal_bc_m2_kg=sec.bc_m2_kg,
            nominal_cov_rtn_km2=sec.cov_rtn_km2,
            nominal_hbr_m=sec.hbr_m,
            window_start_utc=WINDOW_START_UTC,
            window_end_utc=window_end,
            seed=seed,
            apply_stale_drift=sec.apply_stale_drift,
        )
        sec_prop = NumericalJ2DragPropagator(
            epoch_utc=pert.epoch_utc,
            r0_eci_km=pert.r_epoch_eci_km,
            v0_eci_km_s=pert.v_epoch_eci_km_s,
            window_start_utc=WINDOW_START_UTC,
            window_end_utc=window_end,
            bc_m2_kg=pert.bc_m2_kg,
        )

        objects.append(
            CatalogObject(
                object_id=sec.object_id,
                norad_id=None,
                name=sec.name,
                object_type=sec.object_type,  # type: ignore[arg-type]
                source=sec.source,
                epoch_utc=pert.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                propagation_model="RK45_J2_DRAG",
                is_fictional=True,
                hard_body_radius_m=pert.hbr_m,
                orbital_regime="LEO 540 km",
            )
        )
        trajectories[sec.object_id] = sample_trajectory(sec_prop, WINDOW_START_UTC, duration_s, step_s=60.0)
        secondary_runtime[sec.object_id] = {
            "name": sec.name,
            "propagator": sec_prop,
            "cov_rtn_km2": pert.cov_rtn_km2,
            "hbr_m": pert.hbr_m,
        }

        hits = screen_pair(
            primary=prim_prop,
            secondary=sec_prop,
            window_start_utc=WINDOW_START_UTC,
            duration_s=duration_s,
            threshold_km=25.0,
            coarse_step_s=20.0,
        )
        for hit in hits:
            cov1_eci = (
                rtn_cov_to_eci(prim_cov, hit.primary_eci_km, hit.primary_vel_eci_km_s)
                if prim_cov is not None
                else None
            )
            cov2_eci = (
                rtn_cov_to_eci(pert.cov_rtn_km2, hit.secondary_eci_km, hit.secondary_vel_eci_km_s)
                if pert.cov_rtn_km2 is not None
                else None
            )
            pc_eval = compute_b_plane_pc(
                r_rel_eci_km=hit.secondary_eci_km - hit.primary_eci_km,
                v_rel_eci_km_s=hit.secondary_vel_eci_km_s - hit.primary_vel_eci_km_s,
                cov1_eci_km2=cov1_eci,
                cov2_eci_km2=cov2_eci,
                hbr1_m=tpl["prim_hbr_m"],
                hbr2_m=pert.hbr_m,
                is_fictional=True,
            )

            sigma_rtn_combined = None
            ellipsoid = None
            if prim_cov is not None and pert.cov_rtn_km2 is not None:
                c_tot_eci = cov1_eci + cov2_eci
                m_p = rtn_basis(hit.primary_eci_km, hit.primary_vel_eci_km_s)
                c_tot_rtn = m_p.T @ c_tot_eci @ m_p
                sig_rtn = np.sqrt(np.maximum(np.diag(c_tot_rtn), 0.0))
                sigma_rtn_combined = [round(float(x), 4) for x in sig_rtn]
                ellipsoid = UncertaintyEllipsoid(
                    sigma_rtn_km=sigma_rtn_combined,
                    combined_covariance_eci_km2=[
                        [round(float(val), 6) for val in row] for row in c_tot_eci
                    ],
                    combined_hbr_m=float(tpl["prim_hbr_m"] + pert.hbr_m),
                    b_plane_sigma_major_km=round(pc_eval.b_plane_sigma_major_km, 4)
                    if pc_eval.b_plane_sigma_major_km
                    else None,
                    b_plane_sigma_minor_km=round(pc_eval.b_plane_sigma_minor_km, 4)
                    if pc_eval.b_plane_sigma_minor_km
                    else None,
                    b_plane_miss_km=round(pc_eval.b_plane_miss_km, 4)
                    if pc_eval.b_plane_miss_km
                    else None,
                    mahalanobis_distance=round(pc_eval.mahalanobis_distance, 3)
                    if pc_eval.mahalanobis_distance
                    else None,
                    exaggeration_note="Encounter view draws 3-sigma RTN uncertainty ellipsoid at 1x metric scale (labeled in km; spacecraft markers enlarged for visibility).",
                )
            else:
                ellipsoid = UncertaintyEllipsoid(
                    sigma_rtn_km=None,
                    combined_covariance_eci_km2=None,
                    combined_hbr_m=float(tpl["prim_hbr_m"] + pert.hbr_m),
                    exaggeration_note="Uncertainty covariance missing; uncertainty ellipsoid hidden.",
                )

            time_to_tca_h = hit.tca_offset_s / 3600.0
            risk = assess_conjunction_risk(
                min_separation_km=hit.min_separation_km,
                time_to_tca_hours=time_to_tca_h,
                relative_speed_km_s=hit.relative_speed_km_s,
                pc=pc_eval.pc,
                pc_status=pc_eval.pc_status,
                data_confidence=pert.data_confidence,
                epoch_age_hours=pert.epoch_age_hours,
                sigma_rtn_km=sigma_rtn_combined,
            )

            sep_series = compute_separation_series(
                primary=prim_prop,
                secondary=sec_prop,
                window_start_utc=WINDOW_START_UTC,
                duration_s=duration_s,
                step_s=60.0,
                focus_tca_offset_s=hit.tca_offset_s,
            )

            raw_alerts.append(
                {
                    "alert_id": f"{variant}-{sec.object_id.lower()}",
                    "primary_id": "CIVSAT-1",
                    "secondary_id": sec.object_id,
                    "secondary_name": sec.name,
                    "secondary_type": sec.object_type,
                    "source": sec.source,
                    "epoch_utc": pert.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "tca_utc": hit.tca_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "tca_offset_s": round(hit.tca_offset_s, 3),
                    "time_to_tca_hours": round(time_to_tca_h, 3),
                    "min_separation_km": round(hit.min_separation_km, 4),
                    "relative_speed_km_s": round(hit.relative_speed_km_s, 4),
                    "pc": pc_eval.pc,
                    "pc_status": pc_eval.pc_status,
                    "pc_label": pc_eval.pc_label,
                    "risk_tier": risk.risk_tier,
                    "screening_priority": risk.screening_priority,
                    "adaptive_rank": 0,
                    "distance_baseline_rank": 0,
                    "adaptive_score": risk.adaptive_score,
                    "data_freshness_label": pert.freshness_label,
                    "data_confidence": pert.data_confidence,
                    "rank_drivers": risk.rank_drivers,
                    "crossing_geometry_note": None,
                    "primary_tca_eci_km": [round(float(x), 5) for x in hit.primary_eci_km],
                    "secondary_tca_eci_km": [round(float(x), 5) for x in hit.secondary_eci_km],
                    "primary_tca_vel_eci_km_s": [round(float(x), 6) for x in hit.primary_vel_eci_km_s],
                    "secondary_tca_vel_eci_km_s": [round(float(x), 6) for x in hit.secondary_vel_eci_km_s],
                    "uncertainty": ellipsoid,
                    "separation_series": sep_series,
                }
            )

    tle_records, _ = _load_public_tle_catalog()
    for rec in tle_records[:4]:
        p = rec["parsed"]
        bg_id = f"TLE-{p.norad_id}"
        bg_prop = SGP4Propagator(p)
        objects.append(
            CatalogObject(
                object_id=bg_id,
                norad_id=p.norad_id,
                name=p.name,
                object_type=rec["object_type"],
                source=rec["source"],
                epoch_utc=p.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                propagation_model="SGP4",
                is_fictional=False,
                hard_body_radius_m=None,
                tle_line1=p.line1,
                tle_line2=p.line2,
                orbital_regime="LEO Public Catalog",
            )
        )
        trajectories[bg_id] = sample_trajectory(bg_prop, WINDOW_START_UTC, duration_s, step_s=120.0)

    ranked_raw = assign_ranks(raw_alerts)
    alerts = [ConjunctionAlert(**item) for item in ranked_raw]

    target_alert = next(
        (a for a in alerts if a.secondary_id == "DEBRIS-ALPHA"),
        alerts[0],
    )
    avoidance = evaluate_avoidance_options(
        primary_id="CIVSAT-1",
        primary_epoch_utc=WINDOW_START_UTC,
        primary_r0_eci_km=tpl["prim_r0"],
        primary_v0_eci_km_s=tpl["prim_v0"],
        primary_bc_m2_kg=tpl["prim_bc"],
        primary_cov_rtn_km2=prim_cov,
        primary_hbr_m=tpl["prim_hbr_m"],
        target_alert_id=target_alert.alert_id,
        target_secondary_id=target_alert.secondary_id,
        secondary_objects=secondary_runtime,
        burn_specs=tpl["burn_specs"],
        window_start_utc=WINDOW_START_UTC,
        duration_s=duration_s,
        constraints=AvoidanceConstraints(),
        is_fictional=True,
    )
    return duration_s, window_end, objects, trajectories, alerts, avoidance


def _run_conjunction_scenario(
    scenario_id: str,
    replay_preset_number: int | None,
    title: str,
    subtitle: str,
    description: str,
    variant: TrackingVariant,
    seed: int = NOISY_DEFAULT_SEED,
    include_variant_table: bool = True,
) -> ScenarioSimulationResult:
    duration_s, window_end, objects, trajectories, alerts, avoidance = _compute_conjunction_variant_core(
        variant, seed
    )
    target_alert = next((a for a in alerts if a.secondary_id == "DEBRIS-ALPHA"), alerts[0])

    variant_rows: list[VariantComparisonRow] = []
    if include_variant_table:
        for v_name in ("nominal", "stale", "incomplete", "noisy"):
            _, _, _, _, v_alerts, v_avoid = _compute_conjunction_variant_core(
                v_name, seed  # type: ignore[arg-type]
            )
            alpha_a = next(a for a in v_alerts if a.secondary_id == "DEBRIS-ALPHA")
            rec_opt = next(
                (o for o in v_avoid.options if o.option_id == v_avoid.recommended_option_id),
                None,
            )
            if v_name == "nominal":
                exp = "Baseline fresh state & full covariance: Option A (0.36 m/s) qualifies at lowest fuel."
            elif v_name == "stale":
                exp = (
                    "42 h stale epoch shifts TCA/miss & enlarges along-track uncertainty (diluting Simulated Pc); "
                    "Option A fails 2.5-sigma clearance, switching recommendation to Option B (0.92 m/s)."
                )
            elif v_name == "incomplete":
                exp = (
                    "Covariance missing (stays null -> Pc unavailable); switches to Screening Priority and holds "
                    "automated burn recommendation pending tracking update."
                )
            else:
                exp = f"Seeded measurement noise (seed {seed}) perturbs TCA, miss distance, Pc, and clearance margins."

            variant_rows.append(
                VariantComparisonRow(
                    variant=v_name,  # type: ignore[arg-type]
                    tca_utc=alpha_a.tca_utc,
                    min_separation_km=alpha_a.min_separation_km,
                    pc=alpha_a.pc,
                    pc_label=alpha_a.pc_label,
                    adaptive_rank=alpha_a.adaptive_rank,
                    risk_tier=alpha_a.risk_tier,
                    screening_priority=alpha_a.screening_priority,
                    data_confidence=alpha_a.data_confidence,
                    recommended_option_label=rec_opt.label if rec_opt else "Hold / None Certified",
                    recommended_delta_v_m_s=rec_opt.delta_v_magnitude_m_s if rec_opt else None,
                    change_explanation=exp,
                )
            )

    default_clock = WINDOW_START_UTC + timedelta(seconds=max(0.0, target_alert.tca_offset_s - 180.0))

    return ScenarioSimulationResult(
        scenario_id=scenario_id,
        replay_preset_number=replay_preset_number,
        title=title,
        subtitle=subtitle,
        description=description,
        is_fictional=True,
        tracking_variant=variant,
        random_seed=seed if variant == "noisy" else None,
        window_start_utc=WINDOW_START_UTC.strftime("%Y-%m-%dT%H:%M:%SZ"),
        window_end_utc=window_end.strftime("%Y-%m-%dT%H:%M:%SZ"),
        default_clock_utc=default_clock.strftime("%Y-%m-%dT%H:%M:%SZ"),
        duration_s=duration_s,
        primary_object_id="CIVSAT-1",
        objects=objects,
        trajectories=trajectories,
        alerts=alerts,
        avoidance=avoidance,
        variant_comparison=variant_rows,
        data_source_label="Fictional Civilian Orbital-Safety Simulation (DOP853 J2+Drag + CelesTrak Context)",
        computed_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )


def _run_harmless_crossing(variant: TrackingVariant, seed: int = NOISY_DEFAULT_SEED) -> ScenarioSimulationResult:
    tpl = _build_harmless_crossing_templates()
    duration_s = tpl["duration_s"]
    window_end = tpl["window_end"]

    prim_prop = NumericalJ2DragPropagator(
        epoch_utc=WINDOW_START_UTC,
        r0_eci_km=tpl["prim_r0"],
        v0_eci_km_s=tpl["prim_v0"],
        window_start_utc=WINDOW_START_UTC,
        window_end_utc=window_end,
        bc_m2_kg=tpl["prim_bc"],
    )
    sec = tpl["secondaries"][0]
    pert = apply_tracking_variant(
        variant=variant,
        object_id=sec.object_id,
        nominal_epoch_utc=WINDOW_START_UTC,
        nominal_r_eci_km=sec.r_win_start_eci_km,
        nominal_v_eci_km_s=sec.v_win_start_eci_km_s,
        nominal_bc_m2_kg=sec.bc_m2_kg,
        nominal_cov_rtn_km2=sec.cov_rtn_km2,
        nominal_hbr_m=sec.hbr_m,
        window_start_utc=WINDOW_START_UTC,
        window_end_utc=window_end,
        seed=seed,
    )
    sec_prop = NumericalJ2DragPropagator(
        epoch_utc=pert.epoch_utc,
        r0_eci_km=pert.r_epoch_eci_km,
        v0_eci_km_s=pert.v_epoch_eci_km_s,
        window_start_utc=WINDOW_START_UTC,
        window_end_utc=window_end,
        bc_m2_kg=pert.bc_m2_kg,
    )

    # Check strictly with threshold_km=50.0 -> returns ZERO collision alerts!
    true_alerts = screen_pair(prim_prop, sec_prop, WINDOW_START_UTC, duration_s, threshold_km=50.0)
    assert len(true_alerts) == 0, "Harmless crossing must not trigger false collision alert!"

    # Capture global minimum equal-UTC separation purely for informative Safe Crossing display
    closest = global_minimum_separation(prim_prop, sec_prop, WINDOW_START_UTC, duration_s)
    sep_series = compute_separation_series(
        prim_prop, sec_prop, WINDOW_START_UTC, duration_s, step_s=60.0, focus_tca_offset_s=closest.tca_offset_s
    )
    risk = assess_conjunction_risk(
        min_separation_km=closest.min_separation_km,
        time_to_tca_hours=closest.tca_offset_s / 3600.0,
        relative_speed_km_s=closest.relative_speed_km_s,
        pc=0.0 if variant != "incomplete" else None,
        pc_status="UNAVAILABLE" if variant == "incomplete" else "SIMULATED",
        data_confidence=pert.data_confidence,
        epoch_age_hours=pert.epoch_age_hours,
        is_harmless_crossing=True,
    )

    alert = ConjunctionAlert(
        alert_id="replay-1-safe-crossing",
        primary_id="CIVSAT-1",
        secondary_id=sec.object_id,
        secondary_name=sec.name,
        secondary_type=sec.object_type,  # type: ignore[arg-type]
        source=sec.source,
        epoch_utc=pert.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        tca_utc=closest.tca_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        tca_offset_s=round(closest.tca_offset_s, 3),
        time_to_tca_hours=round(closest.tca_offset_s / 3600.0, 3),
        min_separation_km=round(closest.min_separation_km, 3),
        relative_speed_km_s=round(closest.relative_speed_km_s, 3),
        pc=None if variant == "incomplete" else 0.0,
        pc_status="UNAVAILABLE" if variant == "incomplete" else "SIMULATED",
        pc_label="Pc unavailable" if variant == "incomplete" else "Simulated Pc: 0.00e+00 (No Alert)",
        risk_tier=risk.risk_tier,
        screening_priority=risk.screening_priority,
        adaptive_rank=1,
        distance_baseline_rank=1,
        adaptive_score=risk.adaptive_score,
        data_freshness_label=pert.freshness_label,
        data_confidence=pert.data_confidence,
        rank_drivers=risk.rank_drivers,
        crossing_geometry_note=sec.crossing_note,
        primary_tca_eci_km=[round(float(x), 5) for x in closest.primary_eci_km],
        secondary_tca_eci_km=[round(float(x), 5) for x in closest.secondary_eci_km],
        primary_tca_vel_eci_km_s=[round(float(x), 6) for x in closest.primary_vel_eci_km_s],
        secondary_tca_vel_eci_km_s=[round(float(x), 6) for x in closest.secondary_vel_eci_km_s],
        uncertainty=None,
        separation_series=sep_series,
    )

    objects = [
        CatalogObject(
            object_id="CIVSAT-1",
            name="CIVSAT-1 (TerraWatch)",
            object_type="CIVILIAN_SATELLITE",
            source="DebrisWatch Fictional Civilian Satellite",
            epoch_utc=WINDOW_START_UTC.strftime("%Y-%m-%dT%H:%M:%SZ"),
            propagation_model="RK45_J2_DRAG",
            is_fictional=True,
            hard_body_radius_m=tpl["prim_hbr_m"],
            orbital_regime="LEO 540 km SSO",
        ),
        CatalogObject(
            object_id=sec.object_id,
            name=sec.name,
            object_type=sec.object_type,  # type: ignore[arg-type]
            source=sec.source,
            epoch_utc=pert.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            propagation_model="RK45_J2_DRAG",
            is_fictional=True,
            hard_body_radius_m=pert.hbr_m,
            orbital_regime="LEO 540 km Crossing",
        ),
    ]
    trajectories = {
        "CIVSAT-1": sample_trajectory(prim_prop, WINDOW_START_UTC, duration_s, step_s=45.0),
        sec.object_id: sample_trajectory(sec_prop, WINDOW_START_UTC, duration_s, step_s=45.0),
    }

    return ScenarioSimulationResult(
        scenario_id="replay-1-harmless-crossing",
        replay_preset_number=1,
        title="Replay 1 · Harmless Crossing",
        subtitle="Intersecting 3D paths separated in time — zero false alert",
        description=(
            "Demonstrates equal-UTC orbital screening: both paths intersect geometrically at the equatorial node, "
            "but arrive ~17 minutes apart, preserving >4,000 km separation without triggering an avoidance burn."
        ),
        is_fictional=True,
        tracking_variant=variant,
        random_seed=seed if variant == "noisy" else None,
        window_start_utc=WINDOW_START_UTC.strftime("%Y-%m-%dT%H:%M:%SZ"),
        window_end_utc=window_end.strftime("%Y-%m-%dT%H:%M:%SZ"),
        default_clock_utc=WINDOW_START_UTC.strftime("%Y-%m-%dT%H:%M:%SZ"),
        duration_s=duration_s,
        primary_object_id="CIVSAT-1",
        objects=objects,
        trajectories=trajectories,
        alerts=[alert],
        avoidance=AvoidanceAnalysis(
            supported=False,
            target_alert_id=alert.alert_id,
            unavailable_reason="No avoidance maneuver required: phased crossing maintains safe separation.",
            recommended_option_id=None,
            recommendation_summary="No maneuver required — orbits cross at different UTC times.",
            criterion_summary="Screening threshold 50.0 km triggered 0 collision alerts.",
            options=[],
        ),
        variant_comparison=[],
        data_source_label="Fictional Civilian Orbital-Safety Simulation (DOP853 J2+Drag)",
        computed_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )


def _run_public_tle_catalog(variant: TrackingVariant, seed: int = NOISY_DEFAULT_SEED) -> ScenarioSimulationResult:
    """Replay public CelesTrak TLE snapshot with SGP4, strictly showing Pc unavailable."""
    tle_records, attribution = _load_public_tle_catalog()
    duration_s = 6.0 * 3600.0
    window_end = WINDOW_START_UTC + timedelta(seconds=duration_s)

    # Primary public satellite: SENTINEL-2B (42063) — has real ~57.6 km pass with IRIDIUM 33 DEB inside 6h!
    # Also include ISS (ZARYA) and all free-flying catalog objects (excluding co-located docked modules 49044, 53239)
    filtered = [r for r in tle_records if r["parsed"].norad_id not in (49044, 53239)]
    prim_rec = next(r for r in filtered if r["parsed"].norad_id == 42063)
    prim_parsed = prim_rec["parsed"]
    prim_id = f"TLE-{prim_parsed.norad_id}"
    prim_prop = SGP4Propagator(prim_parsed)

    objects: list[CatalogObject] = []
    trajectories: dict[str, list] = {}
    raw_alerts: list[dict] = []

    for rec in filtered:
        p = rec["parsed"]
        oid = f"TLE-{p.norad_id}"
        prop = SGP4Propagator(p)
        objects.append(
            CatalogObject(
                object_id=oid,
                norad_id=p.norad_id,
                name=p.name,
                object_type=rec["object_type"],
                source=rec["source"],
                epoch_utc=p.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                propagation_model="SGP4",
                is_fictional=False,
                hard_body_radius_m=None,
                tle_line1=p.line1,
                tle_line2=p.line2,
                orbital_regime="Public CelesTrak LEO",
            )
        )
        # Keep trajectory sampling lighter (120s) for 30 background catalog objects
        trajectories[oid] = sample_trajectory(prop, WINDOW_START_UTC, duration_s, step_s=120.0)

        if p.norad_id == prim_parsed.norad_id:
            continue

        hits = screen_pair(prim_prop, prop, WINDOW_START_UTC, duration_s, threshold_km=250.0, coarse_step_s=20.0)
        for hit in hits:
            age_h = max(0.0, (WINDOW_START_UTC - p.epoch_utc).total_seconds() / 3600.0)
            # Public TLEs have NO covariance and NO HBR -> strictly "Pc unavailable"
            risk = assess_conjunction_risk(
                min_separation_km=hit.min_separation_km,
                time_to_tca_hours=hit.tca_offset_s / 3600.0,
                relative_speed_km_s=hit.relative_speed_km_s,
                pc=None,
                pc_status="UNAVAILABLE",
                data_confidence="MISSING_UNCERTAINTY",
                epoch_age_hours=age_h,
            )
            sep_series = compute_separation_series(
                prim_prop, prop, WINDOW_START_UTC, duration_s, step_s=120.0, focus_tca_offset_s=hit.tca_offset_s
            )
            raw_alerts.append(
                {
                    "alert_id": f"public-{prim_parsed.norad_id}-{p.norad_id}",
                    "primary_id": prim_id,
                    "secondary_id": oid,
                    "secondary_name": p.name,
                    "secondary_type": rec["object_type"],
                    "source": rec["source"],
                    "epoch_utc": p.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "tca_utc": hit.tca_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "tca_offset_s": round(hit.tca_offset_s, 3),
                    "time_to_tca_hours": round(hit.tca_offset_s / 3600.0, 3),
                    "min_separation_km": round(hit.min_separation_km, 4),
                    "relative_speed_km_s": round(hit.relative_speed_km_s, 4),
                    "pc": None,
                    "pc_status": "UNAVAILABLE",
                    "pc_label": "Pc unavailable",
                    "risk_tier": risk.risk_tier,
                    "screening_priority": risk.screening_priority,
                    "adaptive_rank": 0,
                    "distance_baseline_rank": 0,
                    "adaptive_score": risk.adaptive_score,
                    "data_freshness_label": f"TLE Epoch ({age_h:.1f} h old)",
                    "data_confidence": "MISSING_UNCERTAINTY",
                    "rank_drivers": risk.rank_drivers,
                    "crossing_geometry_note": None,
                    "primary_tca_eci_km": [round(float(x), 5) for x in hit.primary_eci_km],
                    "secondary_tca_eci_km": [round(float(x), 5) for x in hit.secondary_eci_km],
                    "primary_tca_vel_eci_km_s": [round(float(x), 6) for x in hit.primary_vel_eci_km_s],
                    "secondary_tca_vel_eci_km_s": [round(float(x), 6) for x in hit.secondary_vel_eci_km_s],
                    "uncertainty": None,
                    "separation_series": sep_series,
                }
            )

    ranked_raw = assign_ranks(raw_alerts)
    alerts = [ConjunctionAlert(**item) for item in ranked_raw]
    default_clock = (
        WINDOW_START_UTC + timedelta(seconds=max(0.0, alerts[0].tca_offset_s - 180.0))
        if alerts
        else WINDOW_START_UTC
    )

    return ScenarioSimulationResult(
        scenario_id="public-tle-catalog",
        replay_preset_number=None,
        title="Public TLE Snapshot · SENTINEL-2B",
        subtitle="30 real CelesTrak GP objects propagated via SGP4 (Pc unavailable)",
        description=(
            f"{attribution} Public TLEs lack covariance matrices and hard-body sizes, so collision probability "
            "is strictly reported as 'Pc unavailable' and ranked by Screening Priority. Real spacecraft cannot be commanded."
        ),
        is_fictional=False,
        tracking_variant=variant,
        random_seed=None,
        window_start_utc=WINDOW_START_UTC.strftime("%Y-%m-%dT%H:%M:%SZ"),
        window_end_utc=window_end.strftime("%Y-%m-%dT%H:%M:%SZ"),
        default_clock_utc=default_clock.strftime("%Y-%m-%dT%H:%M:%SZ"),
        duration_s=duration_s,
        primary_object_id=prim_id,
        objects=objects,
        trajectories=trajectories,
        alerts=alerts,
        avoidance=AvoidanceAnalysis(
            supported=False,
            target_alert_id=alerts[0].alert_id if alerts else None,
            unavailable_reason="Simulated avoidance is restricted to fictional scenarios; DebrisWatch never commands real spacecraft.",
            recommended_option_id=None,
            recommendation_summary="Public catalog playback only — simulated maneuvers disabled for real spacecraft.",
            criterion_summary="Public TLEs lack covariance; ranked by Screening Priority.",
            options=[],
        ),
        variant_comparison=[],
        data_source_label="CelesTrak GP Public TLE Snapshot (2026-12-06 UTC) · SGP4",
        computed_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )


SCENARIO_CATALOG: list[ScenarioSummary] = [
    ScenarioSummary(
        scenario_id="replay-1-harmless-crossing",
        replay_preset_number=1,
        title="Replay 1 · Harmless Crossing",
        subtitle="Crossing paths at different UTC times (no false alert)",
        is_fictional=True,
        default_variant="nominal",
        supports_avoidance=False,
    ),
    ScenarioSummary(
        scenario_id="replay-2-critical-conjunction",
        replay_preset_number=2,
        title="Replay 2 · Critical Conjunction",
        subtitle="Nominal tracking with feasible & rejected maneuvers",
        is_fictional=True,
        default_variant="nominal",
        supports_avoidance=True,
    ),
    ScenarioSummary(
        scenario_id="replay-3-degraded-tracking",
        replay_preset_number=3,
        title="Replay 3 · Degraded Tracking",
        subtitle="Same conjunction under Stale / Incomplete / Noisy tracking",
        is_fictional=True,
        default_variant="stale",
        supports_avoidance=True,
    ),
    ScenarioSummary(
        scenario_id="public-tle-catalog",
        replay_preset_number=None,
        title="Public Catalog · CelesTrak SGP4",
        subtitle="30 real space objects (Pc unavailable, Screening Priority)",
        is_fictional=False,
        default_variant="nominal",
        supports_avoidance=False,
    ),
]


@lru_cache(maxsize=32)
def simulate_scenario(
    scenario_id: str,
    variant: TrackingVariant = "nominal",
    seed: int = NOISY_DEFAULT_SEED,
) -> ScenarioSimulationResult:
    """Run or fetch cached validated scenario simulation."""
    if scenario_id == "replay-1-harmless-crossing":
        return _run_harmless_crossing(variant=variant, seed=seed)
    if scenario_id == "replay-2-critical-conjunction":
        return _run_conjunction_scenario(
            scenario_id="replay-2-critical-conjunction",
            replay_preset_number=2,
            title="Replay 2 · Critical Conjunction & Avoidance",
            subtitle="CIVSAT-1 vs DEBRIS-ALPHA — Nominal tracking & maneuver selection",
            description=(
                "Time-critical orbital conjunction with full covariance. Compares No Action against simulated "
                "RTN maneuvers re-screened across all catalog objects and selects the lowest-cost qualifying burn."
            ),
            variant=variant,
            seed=seed,
        )
    if scenario_id == "replay-3-degraded-tracking":
        return _run_conjunction_scenario(
            scenario_id="replay-3-degraded-tracking",
            replay_preset_number=3,
            title="Replay 3 · Degraded Tracking Robustness",
            subtitle="Same conjunction recomputed under Stale, Incomplete, or Noisy tracking",
            description=(
                "Recomputes Replay 2 from degraded inputs: 42h stale epoch with drag drift (probability dilution), "
                "missing covariance (Pc unavailable), or seeded measurement noise."
            ),
            variant=variant,
            seed=seed,
        )
    if scenario_id == "public-tle-catalog":
        return _run_public_tle_catalog(variant=variant, seed=seed)
    raise KeyError(f"Unknown scenario_id: {scenario_id}")


def screen_custom_tle_request(req: CustomTLEScreenRequest) -> ScenarioSimulationResult:
    """Online-only custom TLE screening endpoint with explicit validation and SGP4 playback."""
    from .tle import validate_and_parse_tle

    prim = validate_and_parse_tle(req.primary_line1, req.primary_line2, name=req.primary_name)
    secs = parse_tle_catalog(req.secondary_tles_text)
    t_start = prim.epoch_utc
    duration_s = req.window_hours * 3600.0
    t_end = t_start + timedelta(seconds=duration_s)

    prim_id = f"CUSTOM-{prim.norad_id}"
    prim_prop = SGP4Propagator(prim)
    objects = [
        CatalogObject(
            object_id=prim_id,
            norad_id=prim.norad_id,
            name=prim.name,
            object_type="PAYLOAD",
            source="User Custom TLE Input",
            epoch_utc=prim.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            propagation_model="SGP4",
            is_fictional=False,
            hard_body_radius_m=None,
            tle_line1=prim.line1,
            tle_line2=prim.line2,
            orbital_regime="Custom SGP4",
        )
    ]
    trajectories = {prim_id: sample_trajectory(prim_prop, t_start, duration_s, step_s=60.0)}
    raw_alerts: list[dict] = []

    for sec in secs:
        oid = f"CUSTOM-SEC-{sec.norad_id}"
        sec_prop = SGP4Propagator(sec)
        objects.append(
            CatalogObject(
                object_id=oid,
                norad_id=sec.norad_id,
                name=sec.name,
                object_type="DEBRIS",
                source="User Custom TLE Input",
                epoch_utc=sec.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                propagation_model="SGP4",
                is_fictional=False,
                hard_body_radius_m=None,
                tle_line1=sec.line1,
                tle_line2=sec.line2,
                orbital_regime="Custom SGP4",
            )
        )
        trajectories[oid] = sample_trajectory(sec_prop, t_start, duration_s, step_s=60.0)
        hits = screen_pair(prim_prop, sec_prop, t_start, duration_s, threshold_km=req.screening_threshold_km)
        for hit in hits:
            age_h = abs((t_start - sec.epoch_utc).total_seconds()) / 3600.0
            risk = assess_conjunction_risk(
                min_separation_km=hit.min_separation_km,
                time_to_tca_hours=hit.tca_offset_s / 3600.0,
                relative_speed_km_s=hit.relative_speed_km_s,
                pc=None,
                pc_status="UNAVAILABLE",
                data_confidence="MISSING_UNCERTAINTY",
                epoch_age_hours=age_h,
            )
            raw_alerts.append(
                {
                    "alert_id": f"custom-{prim.norad_id}-{sec.norad_id}-{int(hit.tca_offset_s)}",
                    "primary_id": prim_id,
                    "secondary_id": oid,
                    "secondary_name": sec.name,
                    "secondary_type": "DEBRIS",
                    "source": "User Custom TLE Input (SGP4)",
                    "epoch_utc": sec.epoch_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "tca_utc": hit.tca_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "tca_offset_s": round(hit.tca_offset_s, 3),
                    "time_to_tca_hours": round(hit.tca_offset_s / 3600.0, 3),
                    "min_separation_km": round(hit.min_separation_km, 4),
                    "relative_speed_km_s": round(hit.relative_speed_km_s, 4),
                    "pc": None,
                    "pc_status": "UNAVAILABLE",
                    "pc_label": "Pc unavailable",
                    "risk_tier": risk.risk_tier,
                    "screening_priority": risk.screening_priority,
                    "adaptive_rank": 0,
                    "distance_baseline_rank": 0,
                    "adaptive_score": risk.adaptive_score,
                    "data_freshness_label": f"Custom TLE ({age_h:.1f} h offset)",
                    "data_confidence": "MISSING_UNCERTAINTY",
                    "rank_drivers": risk.rank_drivers,
                    "crossing_geometry_note": None,
                    "primary_tca_eci_km": [round(float(x), 5) for x in hit.primary_eci_km],
                    "secondary_tca_eci_km": [round(float(x), 5) for x in hit.secondary_eci_km],
                    "primary_tca_vel_eci_km_s": [round(float(x), 6) for x in hit.primary_vel_eci_km_s],
                    "secondary_tca_vel_eci_km_s": [round(float(x), 6) for x in hit.secondary_vel_eci_km_s],
                    "uncertainty": None,
                    "separation_series": compute_separation_series(
                        prim_prop, sec_prop, t_start, duration_s, step_s=60.0, focus_tca_offset_s=hit.tca_offset_s
                    ),
                }
            )

    alerts = [ConjunctionAlert(**x) for x in assign_ranks(raw_alerts)]
    return ScenarioSimulationResult(
        scenario_id="custom-tle-screen",
        replay_preset_number=None,
        title=f"Custom Screen · {prim.name}",
        subtitle="Online SGP4 screening of user-supplied TLEs (Pc unavailable)",
        description="Custom TLEs do not include covariance or size data, so Simulated Pc is strictly 'Pc unavailable'.",
        is_fictional=False,
        tracking_variant="nominal",
        random_seed=None,
        window_start_utc=t_start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        window_end_utc=t_end.strftime("%Y-%m-%dT%H:%M:%SZ"),
        default_clock_utc=(
            (t_start + timedelta(seconds=max(0.0, alerts[0].tca_offset_s - 180.0))).strftime("%Y-%m-%dT%H:%M:%SZ")
            if alerts
            else t_start.strftime("%Y-%m-%dT%H:%M:%SZ")
        ),
        duration_s=duration_s,
        primary_object_id=prim_id,
        objects=objects,
        trajectories=trajectories,
        alerts=alerts,
        avoidance=AvoidanceAnalysis(
            supported=False,
            unavailable_reason="Avoidance simulation disabled for unverified custom TLE inputs.",
            recommended_option_id=None,
            recommendation_summary="Custom TLE screening only — Pc unavailable without covariance.",
            criterion_summary="Ranked by Screening Priority.",
            options=[],
        ),
        variant_comparison=[],
        data_source_label="Online Custom SGP4 Screening",
        computed_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )


def export_offline_bundle() -> OfflineBundle:
    """Precompute all saved scenarios and tracking variants into a single versioned bundle."""
    _, tle_attr = _load_public_tle_catalog()
    attribution = [
        {
            "component": "Orbital Catalog Data",
            "source": "CelesTrak GP Public Catalog",
            "details": tle_attr,
        },
        {
            "component": "SGP4 Astrodynamics",
            "source": "python-sgp4 (Brandon Rhodes, MIT License)",
            "details": "Standard NORAD SGP4/SDP4 orbital propagation for TLE catalog elements.",
        },
        {
            "component": "3D Globe & Imagery",
            "source": "CesiumJS (Apache-2.0) + Natural Earth II (Public Domain, Tom Patterson)",
            "details": "Locally bundled offline Earth imagery tiles; zero live map tiles or tokens required.",
        },
        {
            "component": "Collision Probability Method",
            "source": "Foster (1992) / Alfano (2005) 2D Encounter B-Plane Integral",
            "details": "Computed via SciPy DOP853 + adaptive quadrature only when valid covariance & HBR exist.",
        },
    ]

    results: dict[str, dict[str, ScenarioSimulationResult]] = {}
    for summary in SCENARIO_CATALOG:
        sid = summary.scenario_id
        results[sid] = {}
        variants: tuple[TrackingVariant, ...] = (
            ("nominal", "stale", "incomplete", "noisy")
            if summary.is_fictional
            else ("nominal",)
        )
        for v in variants:
            results[sid][v] = simulate_scenario(sid, variant=v)

    return OfflineBundle(
        generated_at_utc=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        attribution=attribution,
        scenarios=SCENARIO_CATALOG,
        results=results,
    )
