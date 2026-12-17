export type GroundMode = "supplied_footprint" | "simulation" | "observations";
export type ProvenanceTag = "measured" | "supplied" | "derived" | "assumed";

export interface ComponentSpec {
  component_id: string;
  name: string;
  shape: "sphere" | "cylinder" | "flat_plate" | "box" | null;
  material: "AL_6061" | "TI_6AL_4V" | "SS_316" | "CFRP" | "SIC" | "CU" | "UNKNOWN";
  quantity: number;
  mass_kg: number | null;
  diameter_m?: number | null;
  length_m?: number | null;
  area_m2?: number | null;
  mass_provenance?: ProvenanceTag;
  material_provenance?: ProvenanceTag;
  thermal_provenance?: ProvenanceTag;
  geometry_provenance?: ProvenanceTag;
}

export interface EntryStateInput {
  epoch_utc: string;
  geodetic_datum?: "WGS84";
  lat_deg: number;
  lon_deg: number;
  altitude_km: number;
  speed_km_s: number;
  flight_path_angle_deg: number;
  azimuth_deg: number;
  pos_sigma_along_km?: number | null;
  pos_sigma_cross_km?: number | null;
  vel_sigma_m_s?: number | null;
}

export interface SuppliedEllipseInput {
  label: string;
  epoch_utc: string;
  center_lat_deg: number;
  center_lon_deg: number;
  semi_major_km: number;
  semi_minor_km: number;
  azimuth_deg: number;
  source: string;
  dataset_date_utc: string;
  provenance?: ProvenanceTag;
  is_simulation: boolean;
}

export interface ReentrySimulationRequest {
  event_id: string;
  object_name: string;
  is_fictional: boolean;
  mode: "simulation" | "supplied_footprint";
  seed: number;
  n_trials: number;
  breakup_altitude_km: number;
  breakup_sigma_km: number;
  wind_sigma_m_s: number;
  atmospheric_model: "USSA1976_EXPONENTIAL";
  atmospheric_density_sigma_pct: number;
  entry_state?: EntryStateInput;
  components: ComponentSpec[];
  supplied_footprint?: SuppliedEllipseInput;
  include_fictional_exposure_fixture: boolean;
  custom_geo_layers_geojson?: GeoJSONFeatureCollection | null;
  eval_utc?: string;
}

export interface GeoJSONGeometry {
  type: "Polygon" | "MultiPolygon" | "Point" | "LineString";
  coordinates: unknown;
}

export interface GeoJSONFeature {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: GeoJSONGeometry;
}

export interface GeoJSONFeatureCollection {
  type: "FeatureCollection";
  features: GeoJSONFeature[];
  metadata?: Record<string, unknown>;
}

export interface ComponentSurvivalResult {
  component_id: string;
  name: string;
  quantity: number;
  material: string;
  total_mass_kg: number | null;
  status: "PREDICTED_SURVIVOR" | "PARTIAL_OR_BORDERLINE" | "PREDICTED_DEMISE" | "UNRESOLVED";
  survival_fraction_trials?: number | null;
  surviving_mass_range_kg?: number[] | null;
  peak_heat_flux_w_cm2?: number | null;
  reason: string;
  missing_inputs: string[];
  provenance_summary: string;
}

export interface SurvivalSummary {
  status: "ESTIMATED" | "SURVIVAL_ESTIMATE_UNAVAILABLE" | "NOT_APPLICABLE";
  headline: string;
  is_simulation: boolean;
  note: string;
  missing_inputs: string[];
  total_manifest_mass_kg: number;
  surviving_component_count: number | null;
  demised_component_count: number;
  unresolved_component_count: number;
  failed_trials: number;
  surviving_mass_min_kg?: number | null;
  surviving_mass_max_kg?: number | null;
  surviving_mass_median_kg?: number | null;
  demised_mass_median_kg?: number | null;
  mass_conservation_error_kg: number;
  assumptions: string[];
  limitations: string[];
  components: ComponentSurvivalResult[];
}

export interface DescentPoint {
  t_offset_s: number;
  utc: string;
  lat_deg: number;
  lon_deg: number;
  altitude_km: number;
  speed_km_s: number;
  phase: "PRE_BREAKUP" | "POST_BREAKUP" | "DESCENT";
}

export interface FootprintSamplePoint {
  sample_id: string;
  trial_index: number;
  corridor_id: number;
  lat_deg: number;
  lon_deg: number;
  timestamp_utc: string;
  surviving_mass_kg: number;
  provenance: ProvenanceTag;
  icon_kind: "simulated";
}

export interface ContainmentRegion {
  level_label: "50%" | "90%" | "95%" | "Illustrative envelope" | "Supplied footprint";
  requested_pct: number | null;
  measured_sample_fraction: number | null;
  sample_count_inside: number;
  total_surviving_samples: number;
  area_km2: number;
  along_track_km: number;
  cross_track_km: number;
  corridor_count: number;
  crosses_antimeridian: boolean;
  is_illustrative_only: boolean;
  reference_definition: string;
  geojson_geometry: GeoJSONGeometry;
}

export interface FootprintSummary {
  status: "COMPUTED" | "SUPPLIED_ENVELOPE_ONLY" | "UNSUPPORTED_DOMAIN" | "UNAVAILABLE";
  headline: string;
  mode: GroundMode;
  envelope_label: string;
  is_simulation: boolean;
  seed: number;
  model_version: string;
  unsupported_reason?: string | null;
  time_window_start_utc?: string | null;
  time_window_end_utc?: string | null;
  total_trials: number;
  surviving_impact_trials: number;
  burnup_trials: number;
  failed_trials: number;
  unmodelled_trials: number;
  effective_sample_size: number;
  crosses_antimeridian: boolean;
  split_corridor_count: number;
  plausible_lat_range_deg?: number[] | null;
  plausible_lon_range_deg?: number[] | null;
  descent_path: DescentPoint[];
  contours: ContainmentRegion[];
  exercise_samples: FootprintSamplePoint[];
  assumptions: string[];
  limitations: string[];
}

export interface LayerOverlapRecord {
  feature_id: string;
  name: string;
  layer_kind: string;
  dataset_source: string;
  dataset_date_utc: string;
  is_fictional_fixture: boolean;
  is_stale: boolean;
  staleness_note?: string | null;
  observation_utc?: string | null;
  geodesic_area_km2: number;
  double_count_prevented: boolean;
  disclaimer: string;
}

export interface CoverageStatusItem {
  layer_kind: string;
  status: "AVAILABLE" | "COVERAGE_UNAVAILABLE" | "FIXTURE_SIMULATION";
  source: string;
  dataset_date_utc?: string | null;
  note: string;
}

export interface NearbyPlaceItem {
  name: string;
  context: string;
  level_label: string;
  lat_deg: number;
  lon_deg: number;
  distance_to_center_km: number;
  note: string;
}

export interface GeographyExposureReport {
  eval_utc: string;
  projection: string;
  overall_status: "MAPPED_OVERLAP" | "NO_MAPPED_OVERLAP_FOUND" | "COVERAGE_UNAVAILABLE" | "NOT_COMPUTED";
  status_explanation: string;
  countries: LayerOverlapRecord[];
  subdivisions_and_cities: LayerOverlapRecord[];
  residential_overlap_km2: number | null;
  residential_status: "MAPPED_OVERLAP" | "NO_MAPPED_OVERLAP_FOUND" | "COVERAGE_UNAVAILABLE";
  land_overlap_km2: number | null;
  water_overlap_km2: number | null;
  offshore_assets: LayerOverlapRecord[];
  archive_2023_markers: LayerOverlapRecord[];
  point_nemo_reference_km: number | null;
  point_nemo_note: string;
  nearby_places: NearbyPlaceItem[];
  coverage_statuses: CoverageStatusItem[];
  geometry_metrics: Record<string, unknown>;
}

export interface ExcludedObservationAudit {
  obs_id: string;
  code: string;
  reason: string;
  source?: string | null;
  timestamp_utc?: string | null;
}

export interface ObservationDisplayMarker {
  obs_id: string;
  obs_type: "measured_position" | "bearing_sighting";
  status: "reported" | "independently_confirmed";
  lat_deg: number;
  lon_deg: number;
  timestamp_utc: string;
  source: string;
  accuracy_km?: number | null;
  bearing_deg?: number | null;
  verification_label: string;
  color_role: "amber_reported" | "emerald_confirmed";
}

export interface ObservationUpdateReport {
  event_id: string;
  status:
    | "UPDATED_NARROWED"
    | "UPDATED_SHIFTED"
    | "EXPANDED_OR_SPLIT_CONFLICT"
    | "ADDITIONAL_OBSERVATIONS_REQUIRED";
  headline: string;
  method_description: string;
  conflict_detected: boolean;
  conflict_explanation?: string | null;
  original_area_km2: number;
  revised_area_km2: number;
  area_change_pct: number;
  remaining_uncertainty_km?: number | null;
  observations_used_count: number;
  excluded_count: number;
  accepted_markers: ObservationDisplayMarker[];
  excluded_reports: ExcludedObservationAudit[];
  revised_geojson_geometry?: GeoJSONGeometry | null;
  prior_geojson_geometry?: GeoJSONGeometry | null;
  safety_notice: string;
}

export interface ReentryFullAnalysisResult {
  schema_version: string;
  model_version: string;
  event_id: string;
  object_name: string;
  generated_utc: string;
  is_simulation: boolean;
  certification_notice: string;
  survival: SurvivalSummary;
  footprint: FootprintSummary;
  exposure: GeographyExposureReport;
  observations_update?: ObservationUpdateReport | null;
}

export interface HistoricalErs2Reference {
  event_id: string;
  object_name: string;
  reentry_window_utc: string;
  source: string;
  recovery_coordinates_status: string;
  is_simulation: false;
  disclaimer: string;
}

export interface ReentryPracticeBundle {
  schema_version: string;
  model_version: string;
  generated_utc: string;
  presets: Record<string, ReentryFullAnalysisResult>;
  observation_packs: Record<string, Record<string, unknown>[]>;
  precomputed_observation_updates: Record<string, ObservationUpdateReport>;
  historical_ers2_reference: HistoricalErs2Reference;
}
