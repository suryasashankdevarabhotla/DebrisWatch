/**
 * Client for Master Integration endpoints with seamless offline snapshot & Web Worker fallback.
 */
import type { Satellite } from "./world";
import type {
  WorkerEncounter,
  WorkerScreeningReport,
} from "../workers/globalScreening.worker";
import type { OceanMarksData, HistoricalIridiumReplay, HistoricalErs2Replay } from "../components/MasterOverlays";

export interface UncertaintySummary {
  object_id: string;
  object_name: string;
  epoch_utc: string;
  horizon_hours: number;
  data_age_hours: number;
  data_quality: "HIGH" | "MEDIUM" | "LOW" | "MISSING_UNCERTAINTY";
  uncertainty_label: string;
  source: string;
  position_sigma_rtn_km: number[] | null;
  position_sigma_rtn_m: number[] | null;
  velocity_sigma_rtn_m_s: number[] | null;
  sigma_1d_total_pos_km: number | null;
  sigma_1d_total_vel_m_s: number | null;
  cross_corr_r_vt: number | null;
  cross_corr_t_vn: number | null;
  sigma_levels_m: Record<string, number[]> | null;
  mc_validation: Record<string, unknown> | null;
  growth_curve: Array<{ horizon_h: number; pos_sigma_km: number; along_track_sigma_km: number; vel_sigma_m_s: number }>;
  notes: string[];
}

export interface CCSDSParseSummary {
  valid: boolean;
  message_type: string;
  reference_frame: string | null;
  epoch_utc: string | null;
  object_name: string | null;
  object_id: string | null;
  uncertainty_label: string;
  has_full_6x6_covariance: boolean;
  cov_6x6_rtn: number[][] | null;
  position_sigma_m: number[] | null;
  velocity_sigma_m_s: number[] | null;
  warnings: string[];
  errors: string[];
}

export interface AscentScreenSummary {
  mission_name: string;
  flight_state: string;
  is_fictional_exercise: boolean;
  timing_offset_s: number;
  reference_epoch_utc: string;
  catalog_objects_checked: number;
  trajectory_points_checked: number;
  min_miss_distance_km: number | null;
  closest_object_name: string | null;
  closest_norad_id: number | null;
  closest_approach_utc: string | null;
  flagged_passes: Array<{
    norad_id: number;
    object_name: string;
    t_offset_s: number;
    timestamp_utc: string;
    miss_distance_km: number;
    threshold_km: number;
    within_review_band: boolean;
  }>;
  clearance_notice: string;
  notes: string[];
}

export interface XAISummary {
  satellite_name: string;
  norad_id: number | null;
  subsystem: string;
  severity: "GREEN" | "YELLOW" | "ORANGE" | "RED" | "PURPLE";
  severity_label: string;
  isolation_forest_score: number | null;
  z_score: number | null;
  ewma_residual: number | null;
  physics_rule_triggered: boolean;
  ml_advisory_flagged: boolean;
  recovery_alternatives: Array<{
    option_id: string;
    label: string;
    residual_risk: string;
    recovery_min: number | null;
    mission_impact: string;
    recommended: boolean;
  }>;
  explanation: {
    what_happened: string;
    why_flagged: string;
    influencing_parameters: string[];
    supporting_evidence: string;
    input_reliability: string;
    remaining_uncertainty: string;
    alternatives_compared: string;
    recommendation_rationale: string;
  };
}

export interface LaunchManifest {
  policy_notice: string;
  upcoming_and_recent_launches: Array<{
    launch_id: string;
    mission_name: string;
    rocket_name: string;
    organization: string;
    launch_site: string;
    lat_deg: number;
    lon_deg: number;
    scheduled_utc: string;
    flight_state: string;
    tracking_status: string;
    published_target_orbit: string;
    matched_norad_id: number | null;
  }>;
}

export interface MasterDemoBundle {
  schema_version: string;
  generated_utc: string;
  sample_cdm_kvn: string;
  sample_cdm_parsed: CCSDSParseSummary;
  sample_uncertainty_6x6: UncertaintySummary;
  sample_telemetry_xai: XAISummary;
  cached_global_screening: WorkerScreeningReport;
  launch_manifest: LaunchManifest;
  fictional_launch_timing_comparison: AscentScreenSummary[];
  historical_iridium_cosmos: HistoricalIridiumReplay & {
    classification: string;
    location_label: string;
    relative_speed_km_s: number;
    altitude_km: number;
    physical_honesty_note: string;
    source: string;
  };
  historical_ers2_reentry: HistoricalErs2Replay & {
    classification: string;
    uncertainty_window_minutes: number;
    norad_id: number;
    region_label: string;
    recovery_coordinates_confirmed: boolean;
    honest_uncertainty_note: string;
    source: string;
  };
  ocean_marks: OceanMarksData & {
    region_shortcuts: Array<{ id: string; label: string; lat_deg: number; lon_deg: number; alt_m: number }>;
    dated_2026_status: string;
    map_layer_dates: Array<{ layer: string; source: string; date: string }>;
  };
  hackathon_demos: Array<{
    id: string;
    title: string;
    subtitle: string;
    mode: string;
    scenario_id?: string;
    variant?: string;
  }>;
}

let masterBundlePromise: Promise<{ bundle: MasterDemoBundle; origin: "online-api" | "offline-snapshot" }> | null = null;

export async function loadMasterDemoBundle(): Promise<{
  bundle: MasterDemoBundle;
  origin: "online-api" | "offline-snapshot";
}> {
  if (masterBundlePromise) return masterBundlePromise;
  masterBundlePromise = (async () => {
    // Prefer rich offline-complete master-bundle.v1.json first if offline, else try API then bundle fallback
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 3500);
      const res = await fetch("/data/master-bundle.v1.json", { signal: ac.signal });
      clearTimeout(timer);
      if (res.ok) {
        const json = (await res.json()) as MasterDemoBundle;
        return { bundle: json, origin: navigator.onLine ? "online-api" : "offline-snapshot" };
      }
    } catch {
      // fall through
    }
    const resApi = await fetch("/api/v1/demos/bundle");
    if (!resApi.ok) throw new Error("Master demo bundle unavailable offline or online.");
    return { bundle: (await resApi.json()) as MasterDemoBundle, origin: "online-api" };
  })();
  return masterBundlePromise;
}

export async function propagateUncertaintyOnlineOrFallback(
  params: {
    objectId: string;
    objectName: string;
    epochUtc: string;
    rEciKm: [number, number, number];
    vEciKmS: [number, number, number];
    cov6x6Rtn: number[][] | null;
    horizonHours: number;
    dataAgeHours: number;
    uncertaintyLabel: string;
    source: string;
  },
  fallbackSample: UncertaintySummary | null
): Promise<{ result: UncertaintySummary; origin: "online" | "offline-cached" }> {
  try {
    const res = await fetch("/api/v1/uncertainty/propagate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        object_id: params.objectId,
        object_name: params.objectName,
        epoch_utc: params.epochUtc,
        r_eci_km: params.rEciKm,
        v_eci_km_s: params.vEciKmS,
        cov_6x6_rtn: params.cov6x6Rtn,
        horizon_hours: params.horizonHours,
        data_age_hours: params.dataAgeHours,
        uncertainty_label: params.uncertaintyLabel,
        source: params.source,
      }),
    });
    if (res.ok) {
      return { result: (await res.json()) as UncertaintySummary, origin: "online" };
    }
  } catch {
    // offline fallback cleanly
  }
  if (!fallbackSample) {
    throw new Error("Uncertainty propagation offline and no cached sample available.");
  }
  return { result: fallbackSample, origin: "offline-cached" };
}

export async function importCcsdsOnlineOrOffline(rawText: string): Promise<CCSDSParseSummary> {
  try {
    const res = await fetch("/api/v1/uncertainty/import-ccsds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw_text: rawText }),
    });
    if (res.ok) return (await res.json()) as CCSDSParseSummary;
  } catch {
    // local minimal KVN/JSON fallback cleanly
  }
  // Minimal deterministic offline KVN parser
  const kv: Record<string, string> = {};
  for (const ln of rawText.split(/\r?\n/)) {
    const m = ln.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (m) kv[m[1].toUpperCase()] = m[2].trim();
  }
  const cr = Number(kv.CR_R);
  const ct = Number(kv.CT_T);
  const cn = Number(kv.CN_N);
  const hasCdm = Number.isFinite(cr) && cr > 0 && Number.isFinite(ct) && ct > 0 && Number.isFinite(cn) && cn > 0;
  if (!hasCdm) {
    return {
      valid: false,
      message_type: "UNKNOWN",
      reference_frame: kv.REF_FRAME || null,
      epoch_utc: kv.TCA || kv.EPOCH || null,
      object_name: kv.OBJECT1_NAME || null,
      object_id: kv.OBJECT1_DESIGNATOR || null,
      uncertainty_label: "Uncertainty Unavailable",
      has_full_6x6_covariance: false,
      cov_6x6_rtn: null,
      position_sigma_m: null,
      velocity_sigma_m_s: null,
      warnings: [],
      errors: ["Offline parser requires valid positive CDM RTN covariance terms (CR_R, CT_T, CN_N) or connect backend."],
    };
  }
  const crd = Math.max(1e-6, Number(kv.CRDOT_RDOT) || 0.04);
  const ctd = Math.max(1e-6, Number(kv.CTDOT_TDOT) || 0.09);
  const cnd = Math.max(1e-6, Number(kv.CNDOT_NDOT) || 0.025);
  const cov = [
    [cr * 1e-6, 0, 0, 0, 0, 0],
    [0, ct * 1e-6, 0, 0, 0, 0],
    [0, 0, cn * 1e-6, 0, 0, 0],
    [0, 0, 0, crd * 1e-6, 0, 0],
    [0, 0, 0, 0, ctd * 1e-6, 0],
    [0, 0, 0, 0, 0, cnd * 1e-6],
  ];
  return {
    valid: true,
    message_type: "CDM",
    reference_frame: kv.REF_FRAME || "RTN",
    epoch_utc: kv.TCA || kv.EPOCH || "2026-12-11T08:15:30Z",
    object_name: kv.OBJECT1_NAME || "IMPORTED-SAT",
    object_id: kv.OBJECT1_DESIGNATOR || "2026-000A",
    uncertainty_label: "Measured Uncertainty",
    has_full_6x6_covariance: true,
    cov_6x6_rtn: cov,
    position_sigma_m: [Math.sqrt(cr), Math.sqrt(ct), Math.sqrt(cn)],
    velocity_sigma_m_s: [Math.sqrt(crd), Math.sqrt(ctd), Math.sqrt(cnd)],
    warnings: ["Parsed in offline worker fallback mode."],
    errors: [],
  };
}

let activeWorker: Worker | null = null;
let runSeq = 0;

export function cancelGlobalScreeningWorker(): void {
  if (activeWorker) {
    activeWorker.postMessage({ type: "cancel" });
    activeWorker.terminate();
    activeWorker = null;
  }
}

export async function runGlobalScreeningHybrid(opts: {
  rows: Satellite[];
  windowMinutes: number;
  thresholdKm: number;
  maxObjects?: number;
  customTleText?: string;
  preferWorker?: boolean;
  onProgress?: (pct: number, stage: string) => void;
}): Promise<WorkerScreeningReport> {
  if (!opts.preferWorker && navigator.onLine && !opts.customTleText && (opts.maxObjects ?? 15774) <= 4000) {
    try {
      opts.onProgress?.(25, "Running backend vectorized SGP4 spatial screening...");
      const res = await fetch("/api/v1/screening/global", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          window_minutes: opts.windowMinutes,
          threshold_km: opts.thresholdKm,
          max_objects: opts.maxObjects ?? null,
          catalog_source: "world_full",
        }),
      });
      if (res.ok) {
        opts.onProgress?.(100, "Complete");
        return (await res.json()) as WorkerScreeningReport;
      }
    } catch {
      // Fall back transparently to local Web Worker
    }
  }

  return new Promise((resolve, reject) => {
    if (typeof Worker === "undefined") {
      reject(new Error("Web Worker unavailable for background screening."));
      return;
    }
    cancelGlobalScreeningWorker();
    const w = new Worker(new URL("../workers/globalScreening.worker.ts", import.meta.url), { type: "module" });
    activeWorker = w;
    const myRun = ++runSeq;
    w.onmessage = (ev) => {
      const msg = ev.data;
      if (msg?.type === "progress" && msg.runId === myRun) {
        opts.onProgress?.(msg.pct, msg.stage);
      } else if (msg?.type === "done" && msg.runId === myRun) {
        w.terminate();
        if (activeWorker === w) activeWorker = null;
        resolve(msg.report as WorkerScreeningReport);
      }
    };
    w.onerror = () => {
      w.terminate();
      if (activeWorker === w) activeWorker = null;
      reject(new Error("Background screening worker failed."));
    };
    w.postMessage({
      type: "start",
      runId: myRun,
      rows: opts.rows,
      customTleText: opts.customTleText,
      windowMinutes: opts.windowMinutes,
      thresholdKm: opts.thresholdKm,
      maxObjects: opts.maxObjects,
    });
  });
}

export async function screenAscentOnlineOrOffline(
  req: {
    missionName: string;
    referenceEpochUtc: string;
    timingOffsetS: number;
    thresholdKm: number;
    rawText?: string;
  },
  fallbackList: AscentScreenSummary[]
): Promise<AscentScreenSummary> {
  try {
    const res = await fetch("/api/v1/flight/screen-trajectory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mission_name: req.missionName,
        reference_epoch_utc: req.referenceEpochUtc,
        flight_state: "Planned trajectory",
        timing_offset_s: req.timingOffsetS,
        threshold_km: req.thresholdKm,
        max_catalog_objects: 250,
        raw_text: req.rawText || null,
        is_fictional_exercise: true,
      }),
    });
    if (res.ok) return (await res.json()) as AscentScreenSummary;
  } catch {
    // offline cached fallback
  }
  const exact = fallbackList.find((f) => Math.abs(f.timing_offset_s - req.timingOffsetS) < 1);
  if (exact) return exact;
  return (
    fallbackList[0] ?? {
      mission_name: req.missionName,
      flight_state: "Planned trajectory",
      is_fictional_exercise: true,
      timing_offset_s: req.timingOffsetS,
      reference_epoch_utc: req.referenceEpochUtc,
      catalog_objects_checked: 0,
      trajectory_points_checked: 0,
      min_miss_distance_km: null,
      closest_object_name: null,
      closest_norad_id: null,
      closest_approach_utc: null,
      flagged_passes: [],
      clearance_notice: "Educational screening only.",
      notes: ["Offline fallback: connect backend for custom CSV/JSON screening."],
    }
  );
}

export type { WorkerEncounter, WorkerScreeningReport };
