"""Versioned typed schemas for DebrisWatch API and offline snapshot bundle."""

from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field

SCHEMA_VERSION = "1.0.0"

TrackingVariant = Literal["nominal", "stale", "incomplete", "noisy"]
ObjectType = Literal["CIVILIAN_SATELLITE", "PAYLOAD", "DEBRIS", "ROCKET BODY"]
PcStatus = Literal["SIMULATED", "UNAVAILABLE"]
RiskTier = Literal[
    "PROVEN_HIGH_RISK",
    "UNCERTAIN_REVIEW",
    "ELEVATED",
    "LOW_RISK",
    "SAFE_CROSSING",
]
ScreeningPriority = Literal[
    "CRITICAL_REVIEW",
    "ELEVATED_REVIEW",
    "ROUTINE_WATCH",
    "NOT_APPLICABLE",
]
DataConfidence = Literal["HIGH", "MEDIUM", "LOW", "MISSING_UNCERTAINTY"]
ManeuverStatus = Literal["RECOMMENDED", "QUALIFIES", "REJECTED"]


class CatalogObject(BaseModel):
    object_id: str
    norad_id: Optional[int] = None
    name: str
    object_type: ObjectType
    source: str
    epoch_utc: str
    propagation_model: Literal["SGP4", "RK45_J2_DRAG"]
    is_fictional: bool
    hard_body_radius_m: Optional[float] = None
    tle_line1: Optional[str] = None
    tle_line2: Optional[str] = None
    orbital_regime: str = "LEO"


class TrajectoryPoint(BaseModel):
    t_offset_s: float
    utc: str
    eci_km: list[float] = Field(min_length=3, max_length=3)
    ecef_km: list[float] = Field(min_length=3, max_length=3)


class UncertaintyEllipsoid(BaseModel):
    sigma_rtn_km: Optional[list[float]] = None
    combined_covariance_eci_km2: Optional[list[list[float]]] = None
    combined_hbr_m: Optional[float] = None
    b_plane_sigma_major_km: Optional[float] = None
    b_plane_sigma_minor_km: Optional[float] = None
    b_plane_miss_km: Optional[float] = None
    mahalanobis_distance: Optional[float] = None
    exaggeration_note: str


class SeparationSeriesPoint(BaseModel):
    t_offset_s: float
    utc: str
    distance_km: float


class ConjunctionAlert(BaseModel):
    alert_id: str
    primary_id: str
    secondary_id: str
    secondary_name: str
    secondary_type: ObjectType
    source: str
    epoch_utc: str
    tca_utc: str
    tca_offset_s: float
    time_to_tca_hours: float
    min_separation_km: float
    relative_speed_km_s: float
    pc: Optional[float] = None
    pc_status: PcStatus
    pc_label: str
    risk_tier: RiskTier
    screening_priority: ScreeningPriority
    adaptive_rank: int
    distance_baseline_rank: int
    adaptive_score: float
    data_freshness_label: str
    data_confidence: DataConfidence
    rank_drivers: list[str]
    crossing_geometry_note: Optional[str] = None
    primary_tca_eci_km: list[float] = Field(min_length=3, max_length=3)
    secondary_tca_eci_km: list[float] = Field(min_length=3, max_length=3)
    primary_tca_vel_eci_km_s: list[float] = Field(min_length=3, max_length=3)
    secondary_tca_vel_eci_km_s: list[float] = Field(min_length=3, max_length=3)
    uncertainty: Optional[UncertaintyEllipsoid] = None
    separation_series: list[SeparationSeriesPoint]


class SecondaryEncounterCheck(BaseModel):
    object_id: str
    object_name: str
    tca_utc: str
    min_separation_km: float
    pc: Optional[float] = None
    pc_status: PcStatus
    violates_safety_threshold: bool


class ManeuverOption(BaseModel):
    option_id: str
    label: str
    description: str
    is_baseline: bool = False
    burn_offset_s: Optional[float] = None
    burn_utc: Optional[str] = None
    delta_v_rtn_m_s: list[float] = Field(min_length=3, max_length=3)
    delta_v_magnitude_m_s: float
    fuel_proxy_pct: float
    mission_impact: str
    mission_impact_acceptable: bool
    post_tca_utc: str
    post_tca_offset_s: float
    post_min_separation_km: float
    post_relative_speed_km_s: float
    post_pc: Optional[float] = None
    post_pc_status: PcStatus
    post_pc_label: str
    sigma_clearance_ratio: Optional[float] = None
    secondary_encounters: list[SecondaryEncounterCheck]
    status: ManeuverStatus
    rejection_reasons: list[str]
    selection_rationale: str
    post_trajectory_points: list[TrajectoryPoint]
    post_separation_series: list[SeparationSeriesPoint]


class AvoidanceAnalysis(BaseModel):
    supported: bool
    target_alert_id: Optional[str] = None
    unavailable_reason: Optional[str] = None
    recommended_option_id: Optional[str] = None
    recommendation_summary: str
    criterion_summary: str
    options: list[ManeuverOption] = Field(default_factory=list)


class VariantComparisonRow(BaseModel):
    variant: TrackingVariant
    tca_utc: str
    min_separation_km: float
    pc: Optional[float] = None
    pc_label: str
    adaptive_rank: Optional[int] = None
    risk_tier: str
    screening_priority: str
    data_confidence: str
    recommended_option_label: str
    recommended_delta_v_m_s: Optional[float] = None
    change_explanation: str


class ScenarioSummary(BaseModel):
    scenario_id: str
    replay_preset_number: Optional[int] = None
    title: str
    subtitle: str
    is_fictional: bool
    default_variant: TrackingVariant = "nominal"
    supports_avoidance: bool


class ScenarioSimulationResult(BaseModel):
    schema_version: Literal["1.0.0"] = SCHEMA_VERSION
    scenario_id: str
    replay_preset_number: Optional[int] = None
    title: str
    subtitle: str
    description: str
    is_fictional: bool
    tracking_variant: TrackingVariant
    random_seed: Optional[int] = None
    window_start_utc: str
    window_end_utc: str
    default_clock_utc: str
    duration_s: float
    primary_object_id: str
    objects: list[CatalogObject]
    trajectories: dict[str, list[TrajectoryPoint]]
    alerts: list[ConjunctionAlert]
    avoidance: AvoidanceAnalysis
    variant_comparison: list[VariantComparisonRow]
    data_source_label: str
    computed_at_utc: str


class CustomTLEScreenRequest(BaseModel):
    primary_name: str = "CUSTOM-CIVSAT"
    primary_line1: str
    primary_line2: str
    secondary_tles_text: str
    window_hours: float = Field(default=6.0, ge=0.5, le=24.0)
    screening_threshold_km: float = Field(default=25.0, ge=1.0, le=250.0)


class OfflineBundle(BaseModel):
    schema_version: Literal["1.0.0"] = SCHEMA_VERSION
    generated_at_utc: str
    attribution: list[dict[str, str]]
    scenarios: list[ScenarioSummary]
    results: dict[str, dict[str, ScenarioSimulationResult]]
