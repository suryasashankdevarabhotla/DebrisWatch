export const SCHEMA_VERSION = "1.1.0" as const;

export type TrackingVariant = "nominal" | "stale" | "incomplete" | "noisy";
export type ObjectType = "CIVILIAN_SATELLITE" | "PAYLOAD" | "DEBRIS" | "ROCKET BODY";
export type PcStatus = "SIMULATED" | "UNAVAILABLE";
export type AlertKind = "PUBLISHED_CONJUNCTION" | "SIMULATED_ENCOUNTER" | "SAFE_CROSSING";
export type HealthFeedStatus = "DISCONNECTED" | "CONNECTED_TEST" | "EMPTY";
export type HealthSeverity = "AMBER" | "RED";
export type RiskTier =
  | "PROVEN_HIGH_RISK"
  | "UNCERTAIN_REVIEW"
  | "ELEVATED"
  | "LOW_RISK"
  | "SAFE_CROSSING";
export type ScreeningPriority =
  | "CRITICAL_REVIEW"
  | "ELEVATED_REVIEW"
  | "ROUTINE_WATCH"
  | "NOT_APPLICABLE";
export type DataConfidence = "HIGH" | "MEDIUM" | "LOW" | "MISSING_UNCERTAINTY";
export type ManeuverStatus = "RECOMMENDED" | "QUALIFIES" | "REJECTED";
export type QualityPreset = "fast" | "balanced" | "high" | "low-graphics";

export interface CatalogObject {
  object_id: string;
  norad_id: number | null;
  name: string;
  object_type: ObjectType;
  source: string;
  epoch_utc: string;
  propagation_model: "SGP4" | "RK45_J2_DRAG";
  is_fictional: boolean;
  hard_body_radius_m: number | null;
  tle_line1: string | null;
  tle_line2: string | null;
  orbital_regime: string;
  intl_designator?: string | null;
  inclination_deg?: number | null;
  eccentricity?: number | null;
  orbital_period_min?: number | null;
  apogee_km?: number | null;
  perigee_km?: number | null;
  operator?: string | null;
  mission?: string | null;
  ownership?: string | null;
  reported_damage?: string | null;
  reported_damage_source?: string | null;
}

export interface TrajectoryPoint {
  t_offset_s: number;
  utc: string;
  eci_km: [number, number, number];
  ecef_km: [number, number, number];
}

export interface UncertaintyEllipsoid {
  sigma_rtn_km: [number, number, number] | null;
  combined_covariance_eci_km2: number[][] | null;
  combined_hbr_m: number | null;
  b_plane_sigma_major_km: number | null;
  b_plane_sigma_minor_km: number | null;
  b_plane_miss_km: number | null;
  mahalanobis_distance: number | null;
  exaggeration_note: string;
}

export interface SeparationSeriesPoint {
  t_offset_s: number;
  utc: string;
  distance_km: number;
}

export interface ConjunctionAlert {
  alert_id: string;
  alert_kind?: AlertKind;
  primary_id: string;
  primary_name?: string;
  primary_norad_id?: number | null;
  secondary_id: string;
  secondary_norad_id?: number | null;
  secondary_name: string;
  secondary_type: ObjectType;
  source: string;
  epoch_utc: string;
  data_age_hours?: number;
  tca_utc: string;
  tca_offset_s: number;
  time_to_tca_hours: number;
  min_separation_km: number;
  relative_speed_km_s: number;
  pc: number | null;
  pc_status: PcStatus;
  pc_label: string;
  risk_tier: RiskTier;
  screening_priority: ScreeningPriority;
  adaptive_rank: number;
  distance_baseline_rank: number;
  adaptive_score: number;
  data_freshness_label: string;
  data_confidence: DataConfidence;
  passed_filter_reason?: string;
  rank_drivers: string[];
  crossing_geometry_note: string | null;
  reported_damage?: string | null;
  reported_damage_source?: string | null;
  primary_tca_eci_km: [number, number, number];
  secondary_tca_eci_km: [number, number, number];
  primary_tca_vel_eci_km_s: [number, number, number];
  secondary_tca_vel_eci_km_s: [number, number, number];
  uncertainty: UncertaintyEllipsoid | null;
  separation_series: SeparationSeriesPoint[];
}

export interface SecondaryEncounterCheck {
  object_id: string;
  object_name: string;
  tca_utc: string;
  min_separation_km: number;
  pc: number | null;
  pc_status: PcStatus;
  violates_safety_threshold: boolean;
}

export interface ManeuverOption {
  option_id: string;
  label: string;
  description: string;
  is_baseline: boolean;
  burn_offset_s: number | null;
  burn_utc: string | null;
  lead_time_before_tca_s?: number | null;
  delta_v_rtn_m_s: [number, number, number];
  delta_v_magnitude_m_s: number;
  delta_v_explanation?: string;
  fuel_proxy_pct: number;
  mission_impact: string;
  mission_impact_acceptable: boolFallback;
  post_tca_utc: string;
  post_tca_offset_s: number;
  post_min_separation_km: number;
  separation_delta_km?: number;
  post_relative_speed_km_s: number;
  post_pc: number | null;
  post_pc_status: PcStatus;
  post_pc_label: string;
  sigma_clearance_ratio: number | null;
  secondary_encounters: SecondaryEncounterCheck[];
  status: ManeuverStatus;
  rejection_reasons: string[];
  selection_rationale: string;
  post_trajectory_points: TrajectoryPoint[];
  post_separation_series: SeparationSeriesPoint[];
  trajectory_color_role?: "yellow" | "green" | "red" | "cyan";
  orbital_deviation_km?: number;
  operational_downtime_min?: number;
}

type boolFallback = boolean;

export interface AvoidanceAnalysis {
  supported: boolean;
  target_alert_id: string | null;
  unavailable_reason: string | null;
  recommended_option_id: string | null;
  recommendation_summary: string;
  criterion_summary: string;
  options: ManeuverOption[];
  verification_included_objects?: number;
  verification_excluded_reasons?: string[];
}

export interface VariantComparisonRow {
  variant: TrackingVariant;
  tca_utc: string;
  min_separation_km: number;
  pc: number | null;
  pc_label: string;
  adaptive_rank: number | null;
  risk_tier: string;
  screening_priority: string;
  data_confidence: string;
  recommended_option_label: string;
  recommended_delta_v_m_s: number | null;
  change_explanation: string;
}

export interface TelemetryRecordInput {
  object_id: string;
  norad_id?: number | null;
  satellite_name: string;
  parameter_name: string;
  measured_value: number;
  unit: string;
  permitted_min?: number | null;
  permitted_max?: number | null;
  observation_utc: string;
  expires_utc: string;
  source: string;
  operator_cause?: string | null;
  is_test_simulated?: boolean;
}

export interface SpacecraftHealthAlert {
  health_alert_id: string;
  object_id: string;
  norad_id: number | null;
  satellite_name: string;
  parameter_name: string;
  problem: string;
  measured_value: number;
  unit: string;
  permitted_min: number | null;
  permitted_max: number | null;
  permitted_range_label: string;
  severity: HealthSeverity;
  observation_utc: string;
  expires_utc: string;
  source: string;
  operator_cause: string | null;
  cause_display: string;
  update_status: "NEW" | "MATERIAL_WORSENED";
  is_test_simulated: boolean;
}

export interface HealthFeedEvalRequest {
  evaluation_utc: string;
  feed_connected: boolean;
  records: TelemetryRecordInput[];
}

export interface HealthFeedEvaluationResult {
  feed_status: HealthFeedStatus;
  active_alerts: SpacecraftHealthAlert[];
  expired_count: number;
  deduplicated_count: number;
  status_message: string;
}

export interface ScenarioSummary {
  scenario_id: string;
  replay_preset_number: number | null;
  title: string;
  subtitle: string;
  is_fictional: boolean;
  default_variant: TrackingVariant;
  supports_avoidance: boolean;
}

export interface ScenarioSimulationResult {
  schema_version: typeof SCHEMA_VERSION;
  scenario_id: string;
  replay_preset_number: number | null;
  title: string;
  subtitle: string;
  description: string;
  is_fictional: boolean;
  tracking_variant: TrackingVariant;
  random_seed: number | null;
  window_start_utc: string;
  window_end_utc: string;
  default_clock_utc: string;
  duration_s: number;
  primary_object_id: string;
  catalog_total_count?: number;
  catalog_plotted_count?: number;
  catalog_failed_count?: number;
  catalog_source_name?: string;
  catalog_fetch_utc?: string;
  objects: CatalogObject[];
  trajectories: Record<string, TrajectoryPoint[]>;
  alerts: ConjunctionAlert[];
  avoidance: AvoidanceAnalysis;
  avoidance_by_alert?: Record<string, AvoidanceAnalysis>;
  variant_comparison: VariantComparisonRow[];
  variant_comparison_by_alert?: Record<string, VariantComparisonRow[]>;
  health_feed_status?: HealthFeedStatus;
  health_alerts?: SpacecraftHealthAlert[];
  data_source_label: string;
  computed_at_utc: string;
}

export interface OfflineBundle {
  schema_version: typeof SCHEMA_VERSION;
  generated_at_utc: string;
  attribution: Array<{ component: string; source: string; details: string }>;
  scenarios: ScenarioSummary[];
  results: Record<string, Record<string, ScenarioSimulationResult>>;
}

export interface CustomTLEScreenRequest {
  primary_name: string;
  primary_line1: string;
  primary_line2: string;
  secondary_tles_text: string;
  window_hours: number;
  screening_threshold_km: number;
}

export interface LiveObjectState {
  objectId: string;
  ecefKm: [number, number, number];
  eciKm: [number, number, number];
  latDeg: number;
  lonDeg: number;
  altKm: number;
  orbitalSpeedKmS: number;
  speedFrameLabel: string;
}

export interface WorkerFrameSnapshot {
  tOffsetS: number;
  utc: string;
  plottedCount: number;
  catalogCount: number;
  failedCount: number;
  states: Record<string, LiveObjectState>;
}
