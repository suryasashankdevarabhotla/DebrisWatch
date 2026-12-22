export type DataProvenance =
  | "observed"
  | "operator_telemetry"
  | "public_catalog"
  | "calculated"
  | "historical"
  | "simulated"
  | "assumption"
  | "ai_explanation"
  | "unavailable";

export type Severity8 = "GREEN" | "BLUE" | "YELLOW" | "ORANGE" | "RED" | "PURPLE" | "GREY";

export type SupportedLanguage = "en" | "te" | "hi";

export interface AISelectedSatelliteContext {
  object_name: string;
  norad_id?: number | null;
  object_id?: string | null;
  country?: string | null;
  operator?: string | null;
  mission_description?: string | null;
  mission_objective?: string | null;
  category?: string | null;
  launch_date?: string | null;
  operational_status?: string | null;
  altitude_km?: number | null;
  velocity_km_s?: number | null;
  inclination_deg?: number | null;
  period_min?: number | null;
  orbit_type?: string | null;
  eccentricity?: number | null;
  apogee_km?: number | null;
  perigee_km?: number | null;
  lat_deg?: number | null;
  lon_deg?: number | null;
  epoch_utc?: string | null;
  data_source: string;
  data_age_hours?: number | null;
  position_uncertainty_label: string;
  velocity_uncertainty_label: string;
  health_status: string;
  active_alert_summary?: string | null;
}

export interface AIConversationTurn {
  role: "user" | "assistant";
  content: string;
  timestamp_utc?: string;
}

export interface AIUploadedAttachment {
  filename: string;
  mime_type: string;
  size_bytes: number;
  data_base64?: string;
  text_excerpt?: string;
}

export interface AIToolExecutionRecord {
  tool_name: string;
  execution_status: "ok" | "unavailable" | "rejected" | "error";
  data_provenance: DataProvenance;
  source: string;
  timestamp_utc: string;
  units?: string | null;
  uncertainty_note?: string | null;
  summary: string;
  payload: Record<string, unknown>;
}

export interface AIClientCommand {
  command:
    | "focus_satellite"
    | "fly_to_location"
    | "filter_categories"
    | "show_whole_earth"
    | "previous_view"
    | "set_trajectory_visible"
    | "toggle_point_nemo"
    | "toggle_oil_rigs"
    | "open_encounter_lab"
    | "run_hackathon_demo"
    | "open_reentry_kakinada"
    | "open_alerts_window"
    | "open_launch_monitor"
    | "open_global_screening"
    | "open_imagery_viewer"
    | "pause_simulation"
    | "play_simulation"
    | "generate_report"
    | "show_uncertainty_ellipsoid"
    | "open_historical_iridium"
    | "open_historical_ers2";
  params?: Record<string, unknown>;
  label?: string;
}

export interface AIActionCard {
  label: string;
  action_type:
    | "show_on_globe"
    | "run_simulation"
    | "investigate_alert"
    | "compare_satellites"
    | "view_imagery"
    | "explain_further"
    | "generate_report"
    | "send_prompt";
  command?: AIClientCommand;
  prompt?: string;
}

export interface AIRichBlock {
  kind:
    | "satellite_card"
    | "emergency_card"
    | "comparison_table"
    | "chart_bars"
    | "simulation_card"
    | "imagery_preview"
    | "provenance_list";
  title: string;
  data: Record<string, unknown>;
}

export interface AIChatResponse {
  status: "ai_connected" | "local_assistant" | "provider_error" | "offline";
  status_label: string;
  language: SupportedLanguage;
  reply: string;
  technical_explanation?: string | null;
  provenance_tags: DataProvenance[];
  confidence_note: string;
  sources: string[];
  timestamp_utc: string;
  tools_executed: AIToolExecutionRecord[];
  blocks: AIRichBlock[];
  commands: AIClientCommand[];
  actions: AIActionCard[];
  suggestions: string[];
  report_payload?: Record<string, unknown> | null;
  safety_notice: string;
}

export interface AIStatusInfo {
  status: "ai_connected" | "local_assistant" | "provider_error" | "offline";
  label: string;
  provider: string;
  model: string;
  vision_available: boolean;
  vision_mode: string;
  voice_provider: string;
  api_key_configured: boolean;
}

export interface AIEmergencyInvestigation {
  investigation_id: string;
  is_simulation: boolean;
  severity: Severity8;
  severity_label: string;
  satellite_name: string;
  norad_id?: number | null;
  emergency_type: string;
  timestamp_utc: string;
  headline: string;
  answers_15: Array<{ q: string; a: string }>;
  affected_parameters: Array<{ parameter: string; expected: string; observed: string; status: string }>;
  recovery_comparison: Array<Record<string, unknown>>;
  recommended_option?: string | null;
  remaining_uncertainty: string;
  sources: string[];
  provenance: DataProvenance;
}

export interface AIImageryScene {
  scene_id: string;
  label: string;
  sensor: string;
  imagery_kind: "optical" | "radar" | "map_overlay" | "simulated_overlay";
  acquisition_date_utc?: string | null;
  spatial_resolution_m?: number | null;
  cloud_cover_pct?: number | null;
  source: string;
  source_url?: string | null;
  preview_url?: string | null;
  bbox: number[];
  is_live_fetched: boolean;
  is_historical: boolean;
  limitations: string;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestampUtc: string;
  response?: AIChatResponse;
  attachmentName?: string;
  attachmentPreviewUrl?: string;
  showTech?: boolean;
}
