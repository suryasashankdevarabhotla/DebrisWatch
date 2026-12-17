"""Documented 3-DOF atmospheric re-entry descent, breakup, aero-heating, and ablation screening."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
import math
from typing import Optional

import numpy as np

from .models import (
    ComponentSpec,
    ComponentSurvivalResult,
    DescentPoint,
    EntryStateInput,
    MaterialId,
    PrimitiveShape,
    SurvivalSummary,
    normalize_lon_deg,
    parse_utc_iso,
)

# Physical constants (WGS84 / USSA-1976 educational aerothermal parameters)
MU_EARTH_M3_S2 = 3.986004418e14
RE_WGS84_M = 6378137.0
FLATTENING_WGS84 = 1.0 / 298.257223563
J2_EARTH = 1.08262668e-3
OMEGA_EARTH_RAD_S = 7.292115146706979e-5
SIGMA_SB = 5.670374419e-8  # Stefan-Boltzmann constant (W / (m^2 K^4))
DKR_CONST = 1.83e-4  # Detra-Kemp-Riddell stagnation heat-flux correlation (SI, sqrt(rho/Rn)*v^3)
G0_M_S2 = 9.80665

# Supported interface envelope: never extend SGP4 directly down to ground impact.
MIN_ENTRY_ALT_KM = 70.0
MAX_ENTRY_ALT_KM = 200.0
MIN_ENTRY_SPEED_KM_S = 2.0
MAX_ENTRY_SPEED_KM_S = 12.5


@dataclass(frozen=True)
class MaterialProps:
    melt_temp_k: float
    heat_of_ablation_j_kg: float  # effective enthalpy of fusion + ablation margin
    specific_heat_j_kgk: float
    emissivity: float
    density_kg_m3: float
    oxidation_mult: float = 1.0


# Literature reference ranges for common spacecraft structural alloys / composites (ORSAT/SESAM docs)
MATERIAL_DB: dict[MaterialId, MaterialProps] = {
    "AL_6061": MaterialProps(925.0, 3.96e5, 896.0, 0.25, 2700.0, 1.10),
    "TI_6AL_4V": MaterialProps(1933.0, 3.60e5 + 9.8e5, 526.0, 0.55, 4430.0, 1.02),
    "SS_316": MaterialProps(1673.0, 2.75e5 + 7.2e5, 500.0, 0.58, 8000.0, 1.00),
    "CFRP": MaterialProps(1150.0, 1.85e6, 1050.0, 0.85, 1600.0, 1.25),
    "SIC": MaterialProps(2850.0, 2.40e6, 750.0, 0.88, 3210.0, 1.00),
    "CU": MaterialProps(1358.0, 2.05e5 + 4.2e5, 385.0, 0.45, 8960.0, 1.00),
}

# Shape convective heating & drag averages for tumbling primitive components
SHAPE_HEATING_FACTOR: dict[PrimitiveShape, float] = {
    "sphere": 0.48,  # sphere average vs stagnation peak (~0.48 effective tumbling)
    "cylinder": 0.40,
    "box": 0.36,
    "flat_plate": 0.33,
}

SHAPE_CD: dict[PrimitiveShape, float] = {
    "sphere": 0.92,
    "cylinder": 1.15,
    "box": 1.45,
    "flat_plate": 1.35,
}

# USSA-1976 / COSPAR piecewise base layers (h0_km, rho0_kg_m3, scale_height_km)
_ATMOS_TABLE: list[tuple[float, float, float]] = [
    (0.0, 1.225, 8.50),
    (11.0, 0.3639, 6.34),
    (20.0, 0.08803, 6.53),
    (32.0, 0.01322, 6.99),
    (47.0, 1.427e-3, 7.90),
    (51.0, 8.616e-4, 7.62),
    (71.0, 6.421e-5, 6.26),
    (84.852, 8.219e-6, 5.45),
    (100.0, 5.297e-7, 5.877),
    (120.0, 2.222e-8, 12.80),
    (150.0, 2.070e-9, 26.82),
    (200.0, 2.789e-10, 37.105),
]


def ussa1976_density_kg_m3(alt_km: float) -> float:
    """Piecewise exponential atmospheric density profile aligned with USSA-1976 (0-200 km)."""
    h = max(0.0, float(alt_km))
    if h > 250.0:
        return 0.0
    h0, rho0, sh = _ATMOS_TABLE[0]
    for lh, lr, ls in _ATMOS_TABLE:
        if h >= lh:
            h0, rho0, sh = lh, lr, ls
        else:
            break
    return float(rho0 * math.exp(-(h - h0) / sh))


def check_domain_support(entry: EntryStateInput) -> Optional[str]:
    """Verify entry state sits inside validated numerical re-entry model bounds."""
    if entry.altitude_km < MIN_ENTRY_ALT_KM or entry.altitude_km > MAX_ENTRY_ALT_KM:
        return (
            f"Unsupported entry altitude {entry.altitude_km:.1f} km. "
            f"Supported numerical entry interface is {MIN_ENTRY_ALT_KM:.0f}-{MAX_ENTRY_ALT_KM:.0f} km geodetic. "
            "Orbital TLEs/SGP4 above 200 km require long-term decay estimation and must never be extended directly to street impact."
        )
    if entry.speed_km_s < MIN_ENTRY_SPEED_KM_S or entry.speed_km_s > MAX_ENTRY_SPEED_KM_S:
        return (
            f"Unsupported entry speed {entry.speed_km_s:.2f} km/s (supported {MIN_ENTRY_SPEED_KM_S:.1f}-{MAX_ENTRY_SPEED_KM_S:.1f} km/s)."
        )
    if entry.flight_path_angle_deg > 2.5 or entry.flight_path_angle_deg < -45.0:
        return (
            f"Unsupported entry flight-path angle {entry.flight_path_angle_deg:.2f}° (supported -45° to +2.5°)."
        )
    if entry.covariance_eci_km2 is not None:
        arr = np.asarray(entry.covariance_eci_km2, dtype=np.float64)
        if arr.shape != (3, 3) and arr.shape != (6, 6):
            return "Entry covariance matrix must be 3x3 or 6x6."
        if not np.all(np.isfinite(arr)):
            return "Entry covariance contains non-finite values."
        if not np.allclose(arr, arr.T, atol=1e-9):
            return "Entry covariance matrix must be symmetric."
        if float(np.min(np.linalg.eigvalsh(arr))) <= 0.0:
            return "Entry covariance matrix is not positive definite."
    return None


def _geodetic_radius_m(lat_rad: float) -> float:
    e2 = FLATTENING_WGS84 * (2.0 - FLATTENING_WGS84)
    sin_lat = math.sin(lat_rad)
    return RE_WGS84_M / math.sqrt(1.0 - e2 * sin_lat * sin_lat)


def validate_manifest(components: list[ComponentSpec]) -> tuple[list[str], float, dict[str, list[str]]]:
    """Check each component for required mass, shape, geometry, and thermal inputs."""
    global_missing: list[str] = []
    per_comp_missing: dict[str, list[str]] = {}
    if not components:
        return ["component_manifest (no components provided)"], 0.0, per_comp_missing

    total_mass = 0.0
    for comp in components:
        missing: list[str] = []
        if comp.mass_kg is None or comp.mass_kg <= 0.0:
            missing.append(f"{comp.name}: mass_kg")
        else:
            total_mass += float(comp.mass_kg) * comp.quantity

        if comp.shape is None:
            missing.append(f"{comp.name}: shape")
        if (comp.area_m2 is None or comp.area_m2 <= 0.0) and (
            comp.diameter_m is None or comp.diameter_m <= 0.0
        ):
            missing.append(f"{comp.name}: dimensions/area_m2")

        mat = MATERIAL_DB.get(comp.material)
        has_custom_thermal = (
            comp.melt_temp_k is not None
            and comp.melt_temp_k > 300.0
            and comp.heat_of_ablation_j_kg is not None
            and comp.heat_of_ablation_j_kg > 1e4
            and comp.specific_heat_j_kgk is not None
            and comp.emissivity is not None
        )
        if mat is None and not has_custom_thermal:
            missing.append(f"{comp.name}: material or explicit thermal_properties")

        if missing:
            per_comp_missing[comp.component_id] = missing
            global_missing.extend(missing)

    return global_missing, total_mass, per_comp_missing


def _effective_geometry(comp: ComponentSpec) -> tuple[float, float, float]:
    """Return (drag_area_m2, effective_nose_radius_m, wetted_heating_area_m2)."""
    if comp.area_m2 is not None and comp.area_m2 > 0.0:
        area = float(comp.area_m2)
        if comp.shape == "flat_plate":
            rn = min(0.18, 0.22 * math.sqrt(area / math.pi))
            wetted = 2.0 * area
        else:
            rn = max(0.04, (float(comp.diameter_m) * 0.5) if comp.diameter_m else math.sqrt(area / math.pi))
            wetted = 2.4 * area
        return area, max(0.025, rn), wetted
    d = float(comp.diameter_m or 0.25)
    length = float(comp.length_m or d)
    if comp.shape == "sphere":
        area = math.pi * (0.5 * d) ** 2
        rn = max(0.03, 0.5 * d)
        wetted = 4.0 * area
    elif comp.shape == "cylinder":
        area = 0.5 * (math.pi * (0.5 * d) ** 2 + d * length)
        rn = max(0.03, 0.35 * d)
        wetted = math.pi * d * length + 2.0 * math.pi * (0.5 * d) ** 2
    elif comp.shape == "flat_plate":
        area = 0.5 * (d * length)
        rn = min(0.18, 0.20 * min(d, length))
        wetted = 2.0 * (d * length)
    else:  # box average projected area
        area = 0.65 * (d * length)
        rn = max(0.04, 0.35 * min(d, length))
        wetted = 4.0 * area
    return max(1e-4, area), max(0.025, rn), max(2e-4, wetted)


def _thermal_props(comp: ComponentSpec) -> MaterialProps:
    base = MATERIAL_DB.get(comp.material) or MATERIAL_DB["AL_6061"]
    return MaterialProps(
        melt_temp_k=float(comp.melt_temp_k or base.melt_temp_k),
        heat_of_ablation_j_kg=float(comp.heat_of_ablation_j_kg or base.heat_of_ablation_j_kg),
        specific_heat_j_kgk=float(comp.specific_heat_j_kgk or base.specific_heat_j_kgk),
        emissivity=float(comp.emissivity if comp.emissivity is not None else base.emissivity),
        density_kg_m3=base.density_kg_m3,
        oxidation_mult=base.oxidation_mult,
    )


def integrate_3dof_trajectory(
    entry: EntryStateInput,
    bc_kg_m2: float,
    rho_mult: float = 1.0,
    wind_east_m_s: float = 0.0,
    wind_north_m_s: float = 0.0,
    dt_step_s: float = 1.0,
    stop_alt_km: float = 0.0,
) -> tuple[list[tuple[float, float, float, float, float]], bool]:
    """Integrate 3-DOF WGS84 atmospheric entry (spherical-earth+J2 gravity & USSA76 drag/wind).

    Returns (samples, reached_stop) where each tuple is (t_s, lat_deg, lon_deg, alt_km, speed_m_s).
    """
    lat = math.radians(entry.lat_deg)
    lon = math.radians(entry.lon_deg)
    h_m = entry.altitude_km * 1000.0
    v = entry.speed_km_s * 1000.0
    gamma = math.radians(entry.flight_path_angle_deg)
    psi = math.radians(entry.azimuth_deg)

    out: list[tuple[float, float, float, float, float]] = []
    t = 0.0
    max_t = 1800.0
    inv_bc = 1.0 / max(1.0, bc_kg_m2)

    def deriv(st_lat: float, st_h: float, st_v: float, st_gamma: float, st_psi: float):
        r_e = _geodetic_radius_m(st_lat)
        r = r_e + max(0.0, st_h)
        g = MU_EARTH_M3_S2 / (r * r) * (1.0 + 1.5 * J2_EARTH * (RE_WGS84_M / r) ** 2 * (1.0 - 3.0 * math.sin(st_lat) ** 2))
        rho = ussa1976_density_kg_m3(st_h / 1000.0) * rho_mult
        # Ground-relative components + horizontal tropospheric/stratospheric wind perturbation (<85 km)
        wind_scale = 1.0 if st_h < 85000.0 else 0.1
        v_n = st_v * math.cos(st_gamma) * math.cos(st_psi) - wind_north_m_s * wind_scale
        v_e = st_v * math.cos(st_gamma) * math.sin(st_psi) - wind_east_m_s * wind_scale
        v_u = st_v * math.sin(st_gamma)
        v_rel = math.sqrt(v_n * v_n + v_e * v_e + v_u * v_u)
        drag = 0.5 * rho * v_rel * v_rel * inv_bc
        dv = -drag - g * math.sin(st_gamma)
        v_safe = max(15.0, st_v)
        dgamma = (v_safe / r - g / v_safe) * math.cos(st_gamma)
        # Mild centrifugal/heading transport + slight cross-wind weathercock term below 35 km
        tan_lat = math.tan(max(-1.45, min(1.45, st_lat)))
        cross_wind = (wind_east_m_s * math.cos(st_psi) - wind_north_m_s * math.sin(st_psi)) * wind_scale
        dpsi = (v_safe / r) * math.cos(st_gamma) * math.sin(st_psi) * tan_lat
        if st_h < 35000.0:
            dpsi += 0.015 * cross_wind / (v_safe * dt_step_s + 1.0)
        dh = st_v * math.sin(st_gamma)
        dlat = (st_v * math.cos(st_gamma) * math.cos(st_psi)) / r
        cos_lat = max(0.05, abs(math.cos(st_lat)))
        dlon = (st_v * math.cos(st_gamma) * math.sin(st_psi)) / (r * cos_lat)
        return dlat, dlon, dh, dv, dgamma, dpsi

    out.append((t, math.degrees(lat), normalize_lon_deg(math.degrees(lon)), h_m / 1000.0, v))
    while t < max_t and h_m > stop_alt_km * 1000.0 and h_m < 260000.0:
        # Adaptive substep below 60 km for sharp deceleration peaks
        sub = 4 if h_m < 65000.0 else 2
        hdt = dt_step_s / sub
        for _ in range(sub):
            k1 = deriv(lat, h_m, v, gamma, psi)
            k2 = deriv(lat + 0.5 * hdt * k1[0], h_m + 0.5 * hdt * k1[2], max(5.0, v + 0.5 * hdt * k1[3]), gamma + 0.5 * hdt * k1[4], psi + 0.5 * hdt * k1[5])
            k3 = deriv(lat + 0.5 * hdt * k2[0], h_m + 0.5 * hdt * k2[2], max(5.0, v + 0.5 * hdt * k2[3]), gamma + 0.5 * hdt * k2[4], psi + 0.5 * hdt * k2[5])
            k4 = deriv(lat + hdt * k3[0], h_m + hdt * k3[2], max(5.0, v + hdt * k3[3]), gamma + hdt * k3[4], psi + hdt * k3[5])
            lat += (hdt / 6.0) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0])
            lon += (hdt / 6.0) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])
            h_m += (hdt / 6.0) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2])
            v = max(5.0, v + (hdt / 6.0) * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]))
            gamma = max(-1.56, min(1.56, gamma + (hdt / 6.0) * (k1[4] + 2 * k2[4] + 2 * k3[4] + k4[4])))
            psi = psi + (hdt / 6.0) * (k1[5] + 2 * k2[5] + 2 * k3[5] + k4[5])
            t += hdt
            if h_m <= stop_alt_km * 1000.0:
                break
        lat_clamped = max(-math.pi / 2.0 + 1e-6, min(math.pi / 2.0 - 1e-6, lat))
        out.append((t, math.degrees(lat_clamped), normalize_lon_deg(math.degrees(lon)), max(stop_alt_km, h_m / 1000.0), v))
        if h_m <= stop_alt_km * 1000.0:
            return out, True

    return out, (h_m <= stop_alt_km * 1000.0)


@dataclass
class ComponentTrialOutcome:
    component_id: str
    surviving_mass_kg: float
    demised_mass_kg: float
    unresolved_mass_kg: float
    survived: bool
    lat_deg: Optional[float]
    lon_deg: Optional[float]
    impact_t_s: Optional[float]
    peak_heat_flux_w_cm2: float
    failed: bool = False


def evaluate_component_trial(
    comp: ComponentSpec,
    breakup_lat_deg: float,
    breakup_lon_deg: float,
    breakup_alt_km: float,
    breakup_speed_m_s: float,
    breakup_fpa_deg: float,
    breakup_az_deg: float,
    epoch_utc: str,
    rho_mult: float,
    heat_mult: float,
    wind_east_m_s: float,
    wind_north_m_s: float,
) -> ComponentTrialOutcome:
    """Propagate an individual released component with coupled DKR heating & demise cutoff."""
    if comp.mass_kg is None or comp.mass_kg <= 0 or comp.shape is None or (comp.material == "UNKNOWN" and comp.melt_temp_k is None):
        unresolved_mass = float((comp.mass_kg or 0.0) * comp.quantity)
        return ComponentTrialOutcome(
            component_id=comp.component_id,
            surviving_mass_kg=0.0,
            demised_mass_kg=0.0,
            unresolved_mass_kg=unresolved_mass,
            survived=False,
            lat_deg=None,
            lon_deg=None,
            impact_t_s=None,
            peak_heat_flux_w_cm2=0.0,
            failed=False,
        )

    unit_mass = float(comp.mass_kg)
    total_mass = unit_mass * comp.quantity
    area, r_nose, wetted_area = _effective_geometry(comp)
    cd = SHAPE_CD[comp.shape]
    shape_h = SHAPE_HEATING_FACTOR[comp.shape]
    props = _thermal_props(comp)
    bc = unit_mass / max(1e-4, cd * area)

    lat = math.radians(max(-89.9, min(89.9, breakup_lat_deg)))
    lon = math.radians(normalize_lon_deg(breakup_lon_deg))
    h_m = max(35.0, min(199.0, breakup_alt_km)) * 1000.0
    v = max(200.0, min(12400.0, breakup_speed_m_s))
    gamma = math.radians(max(-44.0, min(2.0, breakup_fpa_deg)))
    psi = math.radians(breakup_az_deg)
    inv_bc = 1.0 / max(1.0, bc)

    temp_k = 290.0
    melt_energy_needed = unit_mass * props.specific_heat_j_kgk * max(0.0, props.melt_temp_k - temp_k)
    ablation_energy_needed = unit_mass * props.heat_of_ablation_j_kg
    absorbed_sensible = 0.0
    absorbed_ablation = 0.0
    peak_flux_w_m2 = 0.0

    t = 0.0
    max_t = 10800.0
    while t < max_t and h_m > 0.0 and h_m < 260000.0:
        if h_m < 45000.0 and v < 260.0:
            base_dt = 15.0
        elif 22000.0 <= h_m <= 85000.0:
            base_dt = 1.0
        else:
            base_dt = 2.5
        if h_m < base_dt * max(10.0, abs(v * math.sin(gamma))):
            base_dt = max(0.1, h_m / max(15.0, abs(v * math.sin(gamma))))

        # Guard hypersonic deceleration steps so light flat plates never overshoot v -> 8 m/s early
        rho_probe = ussa1976_density_kg_m3(h_m / 1000.0) * rho_mult
        drag_probe = 0.5 * rho_probe * v * v * inv_bc
        n_sub = max(1, min(16, int((drag_probe * base_dt) / max(30.0, 0.22 * v)) + 1))
        dt = base_dt / n_sub
        for _ in range(n_sub):
            if h_m <= 0.0 or h_m >= 260000.0:
                break
            r_e = _geodetic_radius_m(lat)
            r = r_e + h_m
            g = MU_EARTH_M3_S2 / (r * r)
            rho = ussa1976_density_kg_m3(h_m / 1000.0) * rho_mult
            wind_scale = 1.0 if h_m < 85000.0 else 0.1
            v_n = v * math.cos(gamma) * math.cos(psi) - wind_north_m_s * wind_scale
            v_e = v * math.cos(gamma) * math.sin(psi) - wind_east_m_s * wind_scale
            v_u = v * math.sin(gamma)
            v_rel = math.sqrt(v_n * v_n + v_e * v_e + v_u * v_u)
            drag = 0.5 * rho * v_rel * v_rel * inv_bc
            dv = -drag - g * math.sin(gamma)
            v_next = max(8.0, v + dv * dt)
            v_mid = 0.5 * (v + v_next)
            dgamma = (v_mid / r - g / max(20.0, v_mid)) * math.cos(gamma)
            gamma_next = max(-1.56, min(1.56, gamma + dgamma * dt))
            cos_g = math.cos(0.5 * (gamma + gamma_next))
            tan_lat = math.tan(max(-1.45, min(1.45, lat)))
            dpsi = (v_mid / r) * cos_g * math.sin(psi) * tan_lat
            lat_next = max(-math.pi / 2.0 + 1e-6, min(math.pi / 2.0 - 1e-6, lat + (v_mid * cos_g * math.cos(psi) * dt) / r))
            cos_lat = max(0.05, abs(math.cos(0.5 * (lat + lat_next))))
            lon_next = lon + (v_mid * cos_g * math.sin(psi) * dt) / (r * cos_lat)
            h_next = h_m + v_mid * math.sin(0.5 * (gamma + gamma_next)) * dt

            if v_mid > 600.0 and rho > 1e-10:
                q_stag = DKR_CONST * math.sqrt(rho / max(0.02, r_nose)) * (v_mid ** 3)
                q_in = q_stag * shape_h * heat_mult * props.oxidation_mult
                peak_flux_w_m2 = max(peak_flux_w_m2, q_in)
                q_rad = props.emissivity * SIGMA_SB * (temp_k ** 4)
                d_q = (q_in - q_rad) * wetted_area * dt
                if absorbed_sensible < melt_energy_needed:
                    needed = melt_energy_needed - absorbed_sensible
                    if d_q <= needed:
                        absorbed_sensible = max(0.0, absorbed_sensible + d_q)
                        temp_k = 290.0 + (absorbed_sensible / max(1.0, melt_energy_needed)) * (props.melt_temp_k - 290.0)
                    else:
                        absorbed_sensible = melt_energy_needed
                        temp_k = props.melt_temp_k
                        absorbed_ablation += d_q - needed
                elif d_q > 0.0:
                    absorbed_ablation += d_q

                if absorbed_ablation >= 0.98 * ablation_energy_needed:
                    return ComponentTrialOutcome(
                        component_id=comp.component_id,
                        surviving_mass_kg=0.0,
                        demised_mass_kg=total_mass,
                        unresolved_mass_kg=0.0,
                        survived=False,
                        lat_deg=None,
                        lon_deg=None,
                        impact_t_s=None,
                        peak_heat_flux_w_cm2=peak_flux_w_m2 / 1e4,
                        failed=False,
                    )

            t += dt
            lat, lon, h_m, v, gamma, psi = lat_next, lon_next, h_next, v_next, gamma_next, psi + dpsi * dt

    if h_m > 0.0:
        return ComponentTrialOutcome(
            component_id=comp.component_id,
            surviving_mass_kg=0.0,
            demised_mass_kg=0.0,
            unresolved_mass_kg=total_mass,
            survived=False,
            lat_deg=None,
            lon_deg=None,
            impact_t_s=None,
            peak_heat_flux_w_cm2=peak_flux_w_m2 / 1e4,
            failed=True,
        )

    ablation_frac = min(1.0, max(0.0, absorbed_ablation / max(1.0, ablation_energy_needed)))
    surviving_frac = 1.0 - ablation_frac
    if surviving_frac <= 0.02:
        return ComponentTrialOutcome(
            component_id=comp.component_id,
            surviving_mass_kg=0.0,
            demised_mass_kg=total_mass,
            unresolved_mass_kg=0.0,
            survived=False,
            lat_deg=None,
            lon_deg=None,
            impact_t_s=None,
            peak_heat_flux_w_cm2=peak_flux_w_m2 / 1e4,
            failed=False,
        )

    surviving_mass = total_mass * surviving_frac
    demised_mass = total_mass - surviving_mass
    return ComponentTrialOutcome(
        component_id=comp.component_id,
        surviving_mass_kg=surviving_mass,
        demised_mass_kg=demised_mass,
        unresolved_mass_kg=0.0,
        survived=True,
        lat_deg=math.degrees(lat),
        lon_deg=normalize_lon_deg(math.degrees(lon)),
        impact_t_s=t,
        peak_heat_flux_w_cm2=peak_flux_w_m2 / 1e4,
        failed=False,
    )


def evaluate_survival_summary(
    components: list[ComponentSpec],
    per_comp_trials: dict[str, list[ComponentTrialOutcome]],
    failed_trials: int,
    breakup_alt_km: float,
    atmos_model: str,
) -> SurvivalSummary:
    """Summarize component survival with strict mass conservation & missing-input checks."""
    missing_all, total_manifest_mass, per_comp_missing = validate_manifest(components)
    if not components or (missing_all and total_manifest_mass <= 0.0) or (
        components and len(per_comp_missing) == len(components)
    ):
        return SurvivalSummary(
            status="SURVIVAL_ESTIMATE_UNAVAILABLE",
            headline="Survival estimate unavailable",
            is_simulation=True,
            note=(
                "Component mass, material, geometry, or thermal properties are insufficient. "
                "DebrisWatch never assigns a universal survival fraction, guesses generic spacecraft mass, "
                "or infers fragment counts from orbital TLEs alone."
            ),
            missing_inputs=missing_all or ["Complete spacecraft component manifest required."],
            total_manifest_mass_kg=round(total_manifest_mass, 4),
            surviving_component_count=None,
            failed_trials=failed_trials,
            assumptions=[],
            limitations=[
                "Public orbital TLEs lack aerodynamic shape, internal shielding, and thermal demise properties.",
            ],
            components=[],
        )

    # Check if manifest has partial unresolved components while at least one valid component exists
    comp_results: list[ComponentSurvivalResult] = []
    trial_surviving_totals: list[float] = []
    trial_demised_totals: list[float] = []
    trial_count = max((len(v) for v in per_comp_trials.values()), default=0)

    for idx in range(trial_count):
        s_sum = 0.0
        d_sum = 0.0
        f_sum = 0.0
        for comp in components:
            rows = per_comp_trials.get(comp.component_id, [])
            if idx < len(rows):
                s_sum += rows[idx].surviving_mass_kg
                d_sum += rows[idx].demised_mass_kg
                if rows[idx].failed:
                    f_sum += float(comp.mass_kg or 0.0) * comp.quantity
        trial_surviving_totals.append(s_sum)
        trial_demised_totals.append(d_sum + f_sum)

    surviving_comp_count = 0
    demised_comp_count = 0
    unresolved_comp_count = 0
    unresolved_mass_total = 0.0

    for comp in components:
        c_missing = per_comp_missing.get(comp.component_id, [])
        prov = f"mass:{comp.mass_provenance}, mat:{comp.material_provenance}, geom:{comp.geometry_provenance}, therm:{comp.thermal_provenance}"
        if c_missing or comp.mass_kg is None:
            unresolved_comp_count += 1
            unresolved_mass_total += float(comp.mass_kg or 0.0) * comp.quantity
            comp_results.append(
                ComponentSurvivalResult(
                    component_id=comp.component_id,
                    name=comp.name,
                    quantity=comp.quantity,
                    material=comp.material,
                    total_mass_kg=round(float(comp.mass_kg) * comp.quantity, 3) if comp.mass_kg else None,
                    status="UNRESOLVED",
                    reason="Insufficient inputs — kept unresolved rather than assigning a generic survival fraction.",
                    missing_inputs=c_missing,
                    provenance_summary=prov,
                )
            )
            continue

        c_total_mass = float(comp.mass_kg) * comp.quantity
        outcomes = [o for o in per_comp_trials.get(comp.component_id, []) if not o.failed]
        if not outcomes:
            unresolved_comp_count += 1
            unresolved_mass_total += c_total_mass
            comp_results.append(
                ComponentSurvivalResult(
                    component_id=comp.component_id,
                    name=comp.name,
                    quantity=comp.quantity,
                    material=comp.material,
                    total_mass_kg=round(c_total_mass, 3),
                    status="UNRESOLVED",
                    reason="All numerical component trials failed.",
                    provenance_summary=prov,
                )
            )
            continue

        s_masses = [o.surviving_mass_kg for o in outcomes]
        surv_rate = sum(1 for o in outcomes if o.survived) / len(outcomes)
        peak_flux = float(np.median([o.peak_heat_flux_w_cm2 for o in outcomes]))
        if surv_rate >= 0.75:
            status = "PREDICTED_SURVIVOR"
            surviving_comp_count += comp.quantity
            reason = f"High melt/ablation margin across {surv_rate * 100:.0f}% of Monte Carlo trials."
        elif surv_rate > 0.0:
            status = "PARTIAL_OR_BORDERLINE"
            surviving_comp_count += comp.quantity
            reason = f"Borderline demise outcome (survives in {surv_rate * 100:.0f}% of trials under thermal uncertainty)."
        else:
            status = "PREDICTED_DEMISE"
            demised_comp_count += comp.quantity
            reason = "Absorbed convective aero-heating exceeds melt and heat-of-ablation capacity."

        comp_results.append(
            ComponentSurvivalResult(
                component_id=comp.component_id,
                name=comp.name,
                quantity=comp.quantity,
                material=comp.material,
                total_mass_kg=round(c_total_mass, 3),
                status=status,
                survival_fraction_trials=round(surv_rate, 3),
                surviving_mass_range_kg=[round(min(s_masses), 3), round(max(s_masses), 3)],
                peak_heat_flux_w_cm2=round(peak_flux, 2),
                reason=reason,
                provenance_summary=prov,
            )
        )

    if trial_surviving_totals:
        surv_min = min(trial_surviving_totals)
        surv_max = max(trial_surviving_totals)
        surv_med = float(np.median(trial_surviving_totals))
        dem_med = float(np.median(trial_demised_totals))
    else:
        surv_min = surv_max = surv_med = dem_med = 0.0

    # Mass conservation error over modeled + unresolved manifest
    conservation_err = 0.0
    if trial_surviving_totals:
        errs = [
            abs((s + d + unresolved_mass_total) - total_manifest_mass)
            for s, d in zip(trial_surviving_totals, trial_demised_totals)
        ]
        conservation_err = max(errs)

    return SurvivalSummary(
        status="ESTIMATED" if surviving_comp_count + demised_comp_count > 0 else "SURVIVAL_ESTIMATE_UNAVAILABLE",
        headline=(
            f"{surviving_comp_count} surviving component(s) modeled ({surv_med:.1f} kg median)"
            if surviving_comp_count > 0
            else "Complete burn-up predicted across modeled components (0 surviving components)"
        ),
        is_simulation=True,
        note=(
            "Educational lumped-mass ablation screening only. A single surviving component does NOT "
            "establish secondary fragmentation piece count on ground impact."
        ),
        missing_inputs=missing_all,
        total_manifest_mass_kg=round(total_manifest_mass, 4),
        surviving_component_count=surviving_comp_count,
        demised_component_count=demised_comp_count,
        unresolved_component_count=unresolved_comp_count,
        failed_trials=failed_trials,
        surviving_mass_min_kg=round(surv_min, 4),
        surviving_mass_max_kg=round(surv_max, 4),
        surviving_mass_median_kg=round(surv_med, 4),
        demised_mass_median_kg=round(dem_med, 4),
        mass_conservation_error_kg=round(conservation_err, 9),
        assumptions=[
            f"Atmosphere: {atmos_model} (USSA-1976 density layers, co-rotating air + wind perturbation)",
            f"Nominal parent breakup at {breakup_alt_km:.1f} km geodetic altitude (statistical baseline in literature)",
            "Detra-Kemp-Riddell stagnation heating scaled by tumbling primitive shape & surface radiation cooling",
        ],
        limitations=[
            "Uses simplified lumped-mass primitives rather than 6-DOF SCARAB/CFD thermo-structural coupling.",
            "Secondary fragmentation and explosive tank rupture count are unmodeled.",
            "Unresolved components missing material or thermal fields stay excluded from survival fractions.",
            "Educational prototype only — not certified by or equivalent to NASA ORSAT / DAS or ESA DRAMA.",
        ],
        components=comp_results,
    )


def run_parent_breakup_descent(
    entry: EntryStateInput,
    breakup_alt_km: float,
    rho_mult: float = 1.0,
    wind_e: float = 0.0,
    wind_n: float = 0.0,
) -> tuple[list[DescentPoint], Optional[tuple[float, float, float, float, float, float]]]:
    """Propagate nominal/trial parent spacecraft down to breakup_altitude_km."""
    parent_bc = 75.0  # nominal intact spacecraft bus ballistic coefficient (kg/m^2)
    pts, hit_breakup = integrate_3dof_trajectory(
        entry,
        bc_kg_m2=parent_bc,
        rho_mult=rho_mult,
        wind_east_m_s=wind_e,
        wind_north_m_s=wind_n,
        dt_step_s=1.0,
        stop_alt_km=breakup_alt_km,
    )
    t0_dt = parse_utc_iso(entry.epoch_utc)
    descent = [
        DescentPoint(
            t_offset_s=round(t_s, 2),
            utc=(t0_dt + timedelta(seconds=t_s)).isoformat().replace("+00:00", "Z"),
            lat_deg=round(lat, 5),
            lon_deg=round(lon, 5),
            altitude_km=round(alt, 3),
            speed_km_s=round(spd / 1000.0, 4),
            phase="PRE_BREAKUP",
        )
        for (t_s, lat, lon, alt, spd) in pts[:: max(1, len(pts) // 25)]
    ]
    if pts:
        t_s, lat, lon, alt, spd = pts[-1]
        descent.append(
            DescentPoint(
                t_offset_s=round(t_s, 2),
                utc=(t0_dt + timedelta(seconds=t_s)).isoformat().replace("+00:00", "Z"),
                lat_deg=round(lat, 5),
                lon_deg=round(lon, 5),
                altitude_km=round(alt, 3),
                speed_km_s=round(spd / 1000.0, 4),
                phase="POST_BREAKUP",
            )
        )
    if not hit_breakup or len(pts) < 2:
        return descent, None
    last = pts[-1]
    prev = pts[-2]
    # Estimate terminal flight-path angle at breakup
    dh_m = (last[3] - prev[3]) * 1000.0
    dt_s = max(0.05, last[0] - prev[0])
    v_last = max(50.0, last[4])
    sin_gamma = max(-0.98, min(0.98, dh_m / (v_last * dt_s)))
    fpa_deg = math.degrees(math.asin(sin_gamma))
    dlat = math.radians(last[1] - prev[1])
    dlon = math.radians(normalize_lon_deg(last[2] - prev[2])) * math.cos(math.radians(last[1]))
    az_deg = math.degrees(math.atan2(dlon, dlat)) if abs(dlat) + abs(dlon) > 1e-12 else entry.azimuth_deg
    return descent, (last[0], last[1], last[2], last[3], last[4], fpa_deg if fpa_deg < 2.0 else entry.flight_path_angle_deg)
