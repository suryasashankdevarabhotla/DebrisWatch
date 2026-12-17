"""Versioned typed schemas for DebrisWatch Re-entry & Ground Exposure analysis."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator

REENTRY_MODEL_VERSION = "debriswatch-reentry-1.0.0"
GEODETIC_DATUM = "WGS84"

ProvenanceTag = Literal["measured", "supplied", "derived", "assumed"]
GroundMode = Literal["supplied_footprint", "simulation", "observations"]
MaterialId = Literal["AL_6061", "TI_6AL_4V", "SS_316", "CFRP", "SIC", "CU", "UNKNOWN"]
PrimitiveShape = Literal["sphere", "cylinder", "flat_plate", "box"]


def parse_utc_iso(value: str) -> datetime:
    """Validate and normalize an explicit UTC timezone-aware ISO-8601 timestamp."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Missing required UTC timestamp.")
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    dt = datetime.fromisoformat(raw)
    if dt.tzinfo is None:
        raise ValueError(f"Timestamp '{value}' must include an explicit UTC offset or 'Z'.")
    return dt.astimezone(timezone.utc)


def normalize_lon_deg(lon_deg: float) -> float:
    """Wrap longitude into [-180, 180]."""
    wrapped = ((float(lon_deg) + 180.0) % 360.0) - 180.0
    if wrapped == -180.0 and lon_deg > 0:
        return 180.0
    return wrapped


class ComponentSpec(BaseModel):
    """Single spacecraft or launch-stage structural component for demise screening."""

    component_id: str
    name: str
    shape: Optional[PrimitiveShape] = None
    material: MaterialId = "UNKNOWN"
    quantity: int = Field(default=1, ge=1, le=500)
    mass_kg: Optional[float] = None
    diameter_m: Optional[float] = None
    length_m: Optional[float] = None
    area_m2: Optional[float] = None
    melt_temp_k: Optional[float] = None
    heat_of_ablation_j_kg: Optional[float] = None
    specific_heat_j_kgk: Optional[float] = None
    emissivity: Optional[float] = None
    critical: bool = False
    mass_provenance: ProvenanceTag = "supplied"
    material_provenance: ProvenanceTag = "supplied"
    thermal_provenance: ProvenanceTag = "assumed"
    geometry_provenance: ProvenanceTag = "supplied"


class EntryStateInput(BaseModel):
    """Validated entry interface state and uncertainty in geodetic or ECI coordinates."""

    epoch_utc: str
    geodetic_datum: Literal["WGS84"] = "WGS84"
    lat_deg: float
    lon_deg: float
    altitude_km: float
    speed_km_s: float
    flight_path_angle_deg: float
    azimuth_deg: float
    pos_sigma_along_km: Optional[float] = None
    pos_sigma_cross_km: Optional[float] = None
    vel_sigma_m_s: Optional[float] = None
    covariance_eci_km2: Optional[list[list[float]]] = None
    state_provenance: ProvenanceTag = "supplied"
    uncertainty_provenance: ProvenanceTag = "assumed"

    @field_validator("epoch_utc")
    @classmethod
    def _check_epoch(cls, v: str) -> str:
        parse_utc_iso(v)
        return v

    @field_validator("lat_deg")
    @classmethod
    def _check_lat(cls, v: float) -> float:
        if not (-90.0 <= float(v) <= 90.0):
            raise ValueError(f"lat_deg out of range [-90, 90]: {v}")
        return float(v)

    @field_validator("lon_deg")
    @classmethod
    def _check_lon(cls, v: float) -> float:
        if not (-180.0 <= float(v) <= 180.0):
            raise ValueError(f"lon_deg out of range [-180, 180]: {v}")
        return float(v)


class SuppliedEllipseInput(BaseModel):
    """Explicit manual geometric footprint (never treated as a physics prediction)."""

    label: str = "Supplied manual ellipse"
    epoch_utc: str
    center_lat_deg: float
    center_lon_deg: float
    semi_major_km: float = Field(gt=0.0, le=5000.0)
    semi_minor_km: float = Field(gt=0.0, le=5000.0)
    azimuth_deg: float = Field(ge=-360.0, le=360.0)
    source: str = "User / Exercise Supplied Envelope"
    dataset_date_utc: str
    provenance: ProvenanceTag = "supplied"
    is_simulation: bool = True

    @field_validator("epoch_utc", "dataset_date_utc")
    @classmethod
    def _check_dates(cls, v: str) -> str:
        parse_utc_iso(v)
        return v

    @field_validator("center_lat_deg")
    @classmethod
    def _check_lat(cls, v: float) -> float:
        if not (-90.0 <= float(v) <= 90.0):
            raise ValueError(f"center_lat_deg out of range [-90, 90]: {v}")
        return float(v)

    @field_validator("center_lon_deg")
    @classmethod
    def _check_lon(cls, v: float) -> float:
        if not (-180.0 <= float(v) <= 180.0):
            raise ValueError(f"center_lon_deg out of range [-180, 180]: {v}")
        return float(v)


class ImportedSampleInput(BaseModel):
    """Optional external independently generated impact sample."""

    sample_id: str
    timestamp_utc: str
    lat_deg: float
    lon_deg: float
    surviving_mass_kg: float = Field(ge=0.0)
    outcome: Literal["surviving_impact", "burnup", "failed", "unmodelled"] = "surviving_impact"
    source: str = "Imported Ensemble"
    units: Literal["WGS84_deg_UTC_kg"] = "WGS84_deg_UTC_kg"

    @field_validator("timestamp_utc")
    @classmethod
    def _check_utc(cls, v: str) -> str:
        parse_utc_iso(v)
        return v

    @field_validator("lat_deg")
    @classmethod
    def _check_lat(cls, v: float) -> float:
        if not (-90.0 <= float(v) <= 90.0):
            raise ValueError(f"Sample lat_deg out of range: {v}")
        return float(v)

    @field_validator("lon_deg")
    @classmethod
    def _check_lon(cls, v: float) -> float:
        if not (-180.0 <= float(v) <= 180.0):
            raise ValueError(f"Sample lon_deg out of range: {v}")
        return float(v)


class ReentrySimulationRequest(BaseModel):
    """Full validated request to compute re-entry survival & Monte Carlo ground footprint."""

    event_id: str = "sim-reentry-exercise"
    object_name: str = "SIM-SAT-4 (Fictional)"
    norad_id: Optional[int] = None
    is_fictional: bool = True
    mode: Literal["simulation", "supplied_footprint"] = "simulation"
    seed: int = 2027101
    n_trials: int = Field(default=96, ge=1, le=500)
    breakup_altitude_km: float = Field(default=78.0, ge=35.0, le=125.0)
    breakup_sigma_km: float = Field(default=3.0, ge=0.0, le=15.0)
    wind_sigma_m_s: float = Field(default=18.0, ge=0.0, le=80.0)
    atmospheric_model: Literal["USSA1976_EXPONENTIAL"] = "USSA1976_EXPONENTIAL"
    atmospheric_density_sigma_pct: float = Field(default=15.0, ge=0.0, le=45.0)
    entry_state: Optional[EntryStateInput] = None
    components: list[ComponentSpec] = Field(default_factory=list)
    supplied_footprint: Optional[SuppliedEllipseInput] = None
    imported_samples: Optional[list[ImportedSampleInput]] = None
    include_fictional_exposure_fixture: bool = False
    custom_geo_layers_geojson: Optional[dict[str, Any]] = None
    eval_utc: Optional[str] = None


class ComponentSurvivalResult(BaseModel):
    component_id: str
    name: str
    quantity: int
    material: str
    total_mass_kg: Optional[float]
    status: Literal["PREDICTED_SURVIVOR", "PARTIAL_OR_BORDERLINE", "PREDICTED_DEMISE", "UNRESOLVED"]
    survival_fraction_trials: Optional[float] = None
    surviving_mass_range_kg: Optional[list[float]] = None
    peak_heat_flux_w_cm2: Optional[float] = None
    reason: str
    missing_inputs: list[str] = Field(default_factory=list)
    provenance_summary: str


class SurvivalSummary(BaseModel):
    status: Literal["ESTIMATED", "SURVIVAL_ESTIMATE_UNAVAILABLE", "NOT_APPLICABLE"]
    headline: str
    is_simulation: bool
    note: str
    missing_inputs: list[str] = Field(default_factory=list)
    total_manifest_mass_kg: float
    surviving_component_count: Optional[int] = None
    demised_component_count: int = 0
    unresolved_component_count: int = 0
    failed_trials: int = 0
    surviving_mass_min_kg: Optional[float] = None
    surviving_mass_max_kg: Optional[float] = None
    surviving_mass_median_kg: Optional[float] = None
    demised_mass_median_kg: Optional[float] = None
    mass_conservation_error_kg: float = 0.0
    assumptions: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    components: list[ComponentSurvivalResult] = Field(default_factory=list)


class DescentPoint(BaseModel):
    t_offset_s: float
    utc: str
    lat_deg: float
    lon_deg: float
    altitude_km: float
    speed_km_s: float
    phase: Literal["PRE_BREAKUP", "POST_BREAKUP", "DESCENT"]


class FootprintSamplePoint(BaseModel):
    sample_id: str
    trial_index: int
    corridor_id: int = 0
    lat_deg: float
    lon_deg: float
    timestamp_utc: str
    surviving_mass_kg: float
    provenance: ProvenanceTag = "derived"
    icon_kind: Literal["simulated"] = "simulated"


class ContainmentRegion(BaseModel):
    level_label: Literal["50%", "90%", "95%", "Illustrative envelope", "Supplied footprint"]
    requested_pct: Optional[int] = None
    measured_sample_fraction: Optional[float] = None
    sample_count_inside: int
    total_surviving_samples: int
    area_km2: float
    along_track_km: float
    cross_track_km: float
    corridor_count: int
    crosses_antimeridian: bool
    is_illustrative_only: bool
    reference_definition: str
    geojson_geometry: dict[str, Any]


class FootprintSummary(BaseModel):
    status: Literal["COMPUTED", "SUPPLIED_ENVELOPE_ONLY", "UNSUPPORTED_DOMAIN", "UNAVAILABLE"]
    headline: str
    mode: GroundMode
    envelope_label: str
    is_simulation: bool
    seed: int
    model_version: str
    unsupported_reason: Optional[str] = None
    time_window_start_utc: Optional[str] = None
    time_window_end_utc: Optional[str] = None
    total_trials: int = 0
    surviving_impact_trials: int = 0
    burnup_trials: int = 0
    failed_trials: int = 0
    unmodelled_trials: int = 0
    effective_sample_size: int = 0
    crosses_antimeridian: bool = False
    split_corridor_count: int = 0
    plausible_lat_range_deg: Optional[list[float]] = None
    plausible_lon_range_deg: Optional[list[float]] = None
    descent_path: list[DescentPoint] = Field(default_factory=list)
    contours: list[ContainmentRegion] = Field(default_factory=list)
    exercise_samples: list[FootprintSamplePoint] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


class LayerOverlapRecord(BaseModel):
    feature_id: str
    name: str
    layer_kind: Literal["country", "state", "district", "municipality", "residential", "land", "water", "offshore_asset", "archive_2023"]
    dataset_source: str
    dataset_date_utc: str
    is_fictional_fixture: bool = False
    is_stale: bool = False
    staleness_note: Optional[str] = None
    observation_utc: Optional[str] = None
    geodesic_area_km2: float
    double_count_prevented: bool = True
    disclaimer: str = "Potential intersection within modelled/supplied envelope; does not establish confirmed ground impact or danger."


class CoverageStatusItem(BaseModel):
    layer_kind: str
    status: Literal["AVAILABLE", "COVERAGE_UNAVAILABLE", "FIXTURE_SIMULATION"]
    source: str
    dataset_date_utc: Optional[str] = None
    note: str


class NearbyPlaceItem(BaseModel):
    name: str
    context: str
    level_label: str
    lat_deg: float
    lon_deg: float
    distance_to_center_km: float
    note: str = "Point gazetteer reference only — not evidence of boundary intersection."


class GeographyExposureReport(BaseModel):
    eval_utc: str
    projection: str
    overall_status: Literal["MAPPED_OVERLAP", "NO_MAPPED_OVERLAP_FOUND", "COVERAGE_UNAVAILABLE", "NOT_COMPUTED"]
    status_explanation: str
    countries: list[LayerOverlapRecord] = Field(default_factory=list)
    subdivisions_and_cities: list[LayerOverlapRecord] = Field(default_factory=list)
    residential_overlap_km2: Optional[float] = None
    residential_status: Literal["MAPPED_OVERLAP", "NO_MAPPED_OVERLAP_FOUND", "COVERAGE_UNAVAILABLE"]
    land_overlap_km2: Optional[float] = None
    water_overlap_km2: Optional[float] = None
    offshore_assets: list[LayerOverlapRecord] = Field(default_factory=list)
    archive_2023_markers: list[LayerOverlapRecord] = Field(default_factory=list)
    point_nemo_reference_km: Optional[float] = None
    point_nemo_note: str = "Geographic ocean reference landmark only (48°52.6'S 123°23.6'W); never a verified impact site or default disposal target."
    nearby_places: list[NearbyPlaceItem] = Field(default_factory=list)
    coverage_statuses: list[CoverageStatusItem] = Field(default_factory=list)
    geometry_metrics: dict[str, Any] = Field(default_factory=dict)


class ObservationRecordInput(BaseModel):
    obs_id: str
    event_id: str
    obs_type: Literal["measured_position", "bearing_sighting"]
    timestamp_utc: str
    source: str
    status: Literal["reported", "independently_confirmed"] = "reported"
    lat_deg: float
    lon_deg: float
    accuracy_km: Optional[float] = None
    accuracy_unit: Literal["km", "m", "deg"] = "km"
    bearing_deg: Optional[float] = None
    bearing_accuracy_deg: Optional[float] = None
    max_range_km: Optional[float] = None
    quality_flag: Literal["GOOD", "DEGRADED", "UNVERIFIED"] = "GOOD"
    notes: Optional[str] = None


class ExcludedObservationAudit(BaseModel):
    obs_id: str
    code: str
    reason: str
    source: Optional[str] = None
    timestamp_utc: Optional[str] = None


class ObservationDisplayMarker(BaseModel):
    obs_id: str
    obs_type: Literal["measured_position", "bearing_sighting"]
    status: Literal["reported", "independently_confirmed"]
    lat_deg: float
    lon_deg: float
    timestamp_utc: str
    source: str
    accuracy_km: Optional[float] = None
    bearing_deg: Optional[float] = None
    verification_label: str
    color_role: Literal["amber_reported", "emerald_confirmed"]


class ObservationUpdateRequest(BaseModel):
    event_id: str
    prior_result: Optional[dict[str, Any]] = None
    observations: list[dict[str, Any]] = Field(default_factory=list)
    observation_window_hours: float = Field(default=6.0, gt=0.0, le=72.0)


class ObservationUpdateReport(BaseModel):
    event_id: str
    status: Literal[
        "UPDATED_NARROWED",
        "UPDATED_SHIFTED",
        "EXPANDED_OR_SPLIT_CONFLICT",
        "ADDITIONAL_OBSERVATIONS_REQUIRED",
    ]
    headline: str
    method_description: str
    conflict_detected: bool
    conflict_explanation: Optional[str] = None
    original_area_km2: float
    revised_area_km2: float
    area_change_pct: float
    remaining_uncertainty_km: Optional[float] = None
    observations_used_count: int
    excluded_count: int
    accepted_markers: list[ObservationDisplayMarker] = Field(default_factory=list)
    excluded_reports: list[ExcludedObservationAudit] = Field(default_factory=list)
    revised_geojson_geometry: Optional[dict[str, Any]] = None
    prior_geojson_geometry: Optional[dict[str, Any]] = None
    safety_notice: str = (
        "Simulated review area update only. DebrisWatch provides no collection routes, "
        "personal recovery instructions, or assurances that any area is safe. "
        "Report real debris sightings to relevant national space/civil authorities."
    )


class ReentryFullAnalysisResult(BaseModel):
    schema_version: str = "1.0.0"
    model_version: str = REENTRY_MODEL_VERSION
    event_id: str
    object_name: str
    generated_utc: str
    is_simulation: bool = True
    certification_notice: str = (
        "Educational civilian orbital safety simulation only. Not certified by or equivalent to "
        "NASA ORSAT / DAS or ESA DRAMA / SCARAB."
    )
    survival: SurvivalSummary
    footprint: FootprintSummary
    exposure: GeographyExposureReport
    observations_update: Optional[ObservationUpdateReport] = None
