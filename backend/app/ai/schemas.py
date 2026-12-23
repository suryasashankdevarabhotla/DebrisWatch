"""Typed Pydantic v2 contracts for DebrisWatch AI chat, tools, imagery, and emergency investigations."""

from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

DataProvenance = Literal[
    "observed",
    "operator_telemetry",
    "public_catalog",
    "calculated",
    "historical",
    "simulated",
    "assumption",
    "ai_explanation",
    "unavailable",
]

Severity8 = Literal["GREEN", "BLUE", "YELLOW", "ORANGE", "RED", "PURPLE", "GREY"]

SupportedLanguage = Literal["en", "te", "hi"]


class AISelectedSatelliteContext(BaseModel):
    object_name: str
    norad_id: Optional[int] = None
    object_id: Optional[str] = None
    country: Optional[str] = None
    operator: Optional[str] = None
    mission_description: Optional[str] = None
    mission_objective: Optional[str] = None
    category: Optional[str] = None
    launch_date: Optional[str] = None
    operational_status: Optional[str] = None
    altitude_km: Optional[float] = None
    velocity_km_s: Optional[float] = None
    inclination_deg: Optional[float] = None
    period_min: Optional[float] = None
    orbit_type: Optional[str] = None
    eccentricity: Optional[float] = None
    apogee_km: Optional[float] = None
    perigee_km: Optional[float] = None
    lat_deg: Optional[float] = None
    lon_deg: Optional[float] = None
    epoch_utc: Optional[str] = None
    data_source: str = "CelesTrak GP Public Catalogue"
    data_age_hours: Optional[float] = None
    position_uncertainty_label: str = "Uncertainty unavailable (public GP/TLE)"
    velocity_uncertainty_label: str = "Uncertainty unavailable (public GP/TLE)"
    health_status: str = "Unknown (operator telemetry disconnected)"
    active_alert_summary: Optional[str] = None


class AIConversationTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    timestamp_utc: Optional[str] = None


class AIUploadedAttachment(BaseModel):
    filename: str
    mime_type: str
    size_bytes: int = Field(ge=0, le=8_000_000)
    data_base64: Optional[str] = None
    text_excerpt: Optional[str] = None


class AIChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    language: SupportedLanguage = "en"
    selected_satellite: Optional[AISelectedSatelliteContext] = None
    active_alert: Optional[dict[str, Any]] = None
    active_scan_summary: Optional[dict[str, Any]] = None
    simulation_clock_utc: Optional[str] = None
    history: list[AIConversationTurn] = Field(default_factory=list)
    attachment: Optional[AIUploadedAttachment] = None
    use_external_llm: bool = True
    external_upload_consent: bool = False


class AIToolExecutionRecord(BaseModel):
    tool_name: str
    execution_status: Literal["ok", "unavailable", "rejected", "error"]
    data_provenance: DataProvenance
    source: str
    timestamp_utc: str
    units: Optional[str] = None
    uncertainty_note: Optional[str] = None
    summary: str
    payload: dict[str, Any] = Field(default_factory=dict)


class AIClientCommand(BaseModel):
    command: Literal[
        "focus_satellite",
        "fly_to_location",
        "filter_categories",
        "show_whole_earth",
        "previous_view",
        "set_trajectory_visible",
        "toggle_point_nemo",
        "toggle_oil_rigs",
        "open_encounter_lab",
        "run_hackathon_demo",
        "open_reentry_kakinada",
        "open_alerts_window",
        "open_launch_monitor",
        "open_global_screening",
        "open_imagery_viewer",
        "pause_simulation",
        "play_simulation",
        "generate_report",
        "show_uncertainty_ellipsoid",
        "open_historical_iridium",
        "open_historical_ers2",
    ]
    params: dict[str, Any] = Field(default_factory=dict)
    label: str = ""


class AIActionCard(BaseModel):
    label: str
    action_type: Literal[
        "show_on_globe",
        "run_simulation",
        "investigate_alert",
        "compare_satellites",
        "view_imagery",
        "explain_further",
        "generate_report",
        "send_prompt",
    ]
    command: Optional[AIClientCommand] = None
    prompt: Optional[str] = None


class AIRichBlock(BaseModel):
    kind: Literal[
        "satellite_card",
        "emergency_card",
        "comparison_table",
        "chart_bars",
        "simulation_card",
        "imagery_preview",
        "provenance_list",
    ]
    title: str
    data: dict[str, Any] = Field(default_factory=dict)


class AIChatResponse(BaseModel):
    status: Literal["ai_connected", "local_assistant", "provider_error"]
    status_label: str
    language: SupportedLanguage
    reply: str
    technical_explanation: Optional[str] = None
    provenance_tags: list[DataProvenance] = Field(default_factory=list)
    confidence_note: str
    sources: list[str] = Field(default_factory=list)
    timestamp_utc: str
    tools_executed: list[AIToolExecutionRecord] = Field(default_factory=list)
    blocks: list[AIRichBlock] = Field(default_factory=list)
    commands: list[AIClientCommand] = Field(default_factory=list)
    actions: list[AIActionCard] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)
    report_payload: Optional[dict[str, Any]] = None
    safety_notice: str = (
        "Civilian orbital safety education & simulation only. Never commands real spacecraft or predicts unverified exact crash sites."
    )


class AIToolCallRequest(BaseModel):
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)


class AIImagerySearchRequest(BaseModel):
    location_name: str = "Kakinada"
    lat_deg: float = Field(ge=-90.0, le=90.0)
    lon_deg: float = Field(ge=-180.0, le=180.0)
    months_back: int = Field(default=6, ge=0, le=60)
    include_debris_overlay: bool = False
    max_cloud_pct: float = Field(default=60.0, ge=0.0, le=100.0)


class AIImageryScene(BaseModel):
    scene_id: str
    label: str
    sensor: str
    imagery_kind: Literal["optical", "radar", "map_overlay", "simulated_overlay"]
    acquisition_date_utc: Optional[str]
    spatial_resolution_m: Optional[float]
    cloud_cover_pct: Optional[float]
    source: str
    source_url: Optional[str] = None
    preview_url: Optional[str] = None
    bbox: list[float] = Field(default_factory=list)  # [west, south, east, north]
    is_live_fetched: bool
    is_historical: bool
    limitations: str


class AIImagerySearchResponse(BaseModel):
    location_name: str
    lat_deg: float
    lon_deg: float
    status: Literal["live_stac_found", "public_reference_only", "unavailable"]
    status_message: str
    scenes: list[AIImageryScene] = Field(default_factory=list)
    comparison_available: bool = False
    debris_footprint_overlap_note: Optional[str] = None
    limitations: list[str] = Field(default_factory=list)
    timestamp_utc: str


class AIImageAnalysisRequest(BaseModel):
    filename: str
    mime_type: str
    data_base64: str = Field(min_length=8, max_length=10_000_000)
    question: Optional[str] = "Analyse visible features, land/water balance, and limitations."


class AIImageAnalysisResponse(BaseModel):
    valid: bool
    filename: str
    mime_type: str
    width_px: Optional[int] = None
    height_px: Optional[int] = None
    size_bytes: int = 0
    analysis_method: str
    summary: str
    visible_indicators: dict[str, Any] = Field(default_factory=dict)
    limitations: list[str] = Field(default_factory=list)
    error: Optional[str] = None
    timestamp_utc: str


class AIEmergencyInvestigationRequest(BaseModel):
    scenario_mode: Literal["collision_critical", "battery_thermal", "custom_alert"] = "collision_critical"
    satellite_name: Optional[str] = None
    norad_id: Optional[int] = None
    alert_payload: Optional[dict[str, Any]] = None
    include_degraded_tracking: bool = False


class AIEmergencyInvestigationResponse(BaseModel):
    investigation_id: str
    is_simulation: bool
    severity: Severity8
    severity_label: str
    satellite_name: str
    norad_id: Optional[int] = None
    emergency_type: str
    timestamp_utc: str
    headline: str
    answers_15: list[dict[str, str]]
    affected_parameters: list[dict[str, Any]] = Field(default_factory=list)
    recovery_comparison: list[dict[str, Any]] = Field(default_factory=list)
    recommended_option: Optional[str] = None
    remaining_uncertainty: str
    sources: list[str] = Field(default_factory=list)
    provenance: DataProvenance
