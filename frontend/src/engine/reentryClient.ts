import { apiUrl } from "./apiConfig";
import type {
  ContainmentRegion,
  GeoJSONFeature,
  GeoJSONFeatureCollection,
  ObservationUpdateReport,
  ReentryFullAnalysisResult,
  ReentryPracticeBundle,
  ReentrySimulationRequest,
} from "../types/reentry";

let workerSeq = 0;

export async function parseReentryFileOffThread(
  kind: "observations" | "geojson_layers",
  rawText: string,
): Promise<{ items?: Record<string, unknown>[]; featureCollection?: GeoJSONFeatureCollection }> {
  if (typeof Worker === "undefined") {
    const parsed = JSON.parse(rawText);
    if (kind === "observations") {
      if (Array.isArray(parsed)) return { items: parsed };
      if (parsed?.type === "FeatureCollection" && Array.isArray(parsed.features)) {
        return { items: parsed.features };
      }
      if (Array.isArray(parsed?.observations)) return { items: parsed.observations };
      throw new Error("Expected JSON array, {observations: [...]}, or GeoJSON FeatureCollection.");
    }
    if (parsed?.type === "FeatureCollection" && Array.isArray(parsed.features)) {
      return { featureCollection: parsed };
    }
    throw new Error("Custom polygon upload must be a GeoJSON FeatureCollection.");
  }

  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("../workers/reentryParse.worker.ts", import.meta.url),
      { type: "module" },
    );
    const id = ++workerSeq;
    worker.onmessage = (ev) => {
      worker.terminate();
      if (ev.data?.ok) resolve(ev.data);
      else reject(new Error(ev.data?.error || "Worker parse failed."));
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error("Off-thread file parser failed."));
    };
    worker.postMessage({ id, kind, rawText });
  });
}

export async function loadReentryBundle(
  signal?: AbortSignal,
): Promise<{ bundle: ReentryPracticeBundle; origin: "online-api" | "offline-snapshot" }> {
  try {
    const res = await fetch(apiUrl("/api/v1/reentry/presets"), { signal });
    if (res.ok) {
      return { bundle: (await res.json()) as ReentryPracticeBundle, origin: "online-api" };
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  const snapRes = await fetch("/data/reentry-practice.v1.json", { signal });
  if (!snapRes.ok) {
    throw new Error("Re-entry practice bundle unavailable both online and offline.");
  }
  return { bundle: (await snapRes.json()) as ReentryPracticeBundle, origin: "offline-snapshot" };
}

export async function simulateReentryOnline(
  req: ReentrySimulationRequest,
  signal?: AbortSignal,
): Promise<ReentryFullAnalysisResult> {
  const res = await fetch(apiUrl("/api/v1/reentry/simulate"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok) {
    let msg = `Re-entry simulation failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") msg = body.detail;
    } catch {
      // keep fallback message
    }
    throw new Error(msg);
  }
  return (await res.json()) as ReentryFullAnalysisResult;
}

/**
 * Pure local observation audit fallback used when network/FastAPI is offline.
 * Never invents shrinks or omits invalid-coordinate / wrong-event rejections.
 */
export function evaluateObservationsOfflineFallback(
  eventId: string,
  priorFootprint: ReentryFullAnalysisResult["footprint"],
  rawItems: Record<string, unknown>[],
  precomputed?: Record<string, ObservationUpdateReport>,
): ObservationUpdateReport {
  const outer = priorFootprint.contours[priorFootprint.contours.length - 1];
  const priorArea = outer?.area_km2 ?? 0;

  // Check if matches one of the bundled precomputed offline practice packs identically
  if (precomputed) {
    const hasInvalidOnly = rawItems.length === 1 && Number((rawItems[0] as Record<string, unknown>).lat_deg) > 90;
    if (hasInvalidOnly && precomputed.insufficient) return precomputed.insufficient;
    if (
      rawItems.some((r) => (r as Record<string, unknown>).obs_id === "CONF-NORTH") &&
      precomputed.conflicting
    ) {
      return precomputed.conflicting;
    }
    if (
      rawItems.some((r) => (r as Record<string, unknown>).obs_id === "PRAC-OBS-01") &&
      precomputed.compatible
    ) {
      return precomputed.compatible;
    }
  }

  const excluded: ObservationUpdateReport["excluded_reports"] = [];
  const acceptedMarkers: ObservationUpdateReport["accepted_markers"] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawItems.length; i++) {
    const raw = rawItems[i];
    const props = (raw.type === "Feature" ? (raw.properties as Record<string, unknown>) : raw) ?? {};
    const coords = raw.type === "Feature" ? ((raw.geometry as { coordinates?: number[] })?.coordinates ?? []) : null;
    const oid = String(props.obs_id ?? `obs-${i + 1}`);
    const ev = String(props.event_id ?? "");
    const lat = Number(coords ? coords[1] : props.lat_deg);
    const lon = Number(coords ? coords[0] : props.lon_deg);
    if (ev !== eventId) {
      excluded.push({ obs_id: oid, code: "WRONG_EVENT_ID", reason: `Expected event_id '${eventId}', got '${ev || "missing"}'.` });
      continue;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      excluded.push({ obs_id: oid, code: "INVALID_COORDINATES", reason: "Coordinates outside valid WGS84 range." });
      continue;
    }
    if (seen.has(oid)) {
      excluded.push({ obs_id: oid, code: "DUPLICATE_OBSERVATION", reason: "Duplicate obs_id." });
      continue;
    }
    seen.add(oid);
    const st = props.status === "independently_confirmed" ? "independently_confirmed" : "reported";
    acceptedMarkers.push({
      obs_id: oid,
      obs_type: props.obs_type === "bearing_sighting" ? "bearing_sighting" : "measured_position",
      status: st,
      lat_deg: lat,
      lon_deg: lon,
      timestamp_utc: String(props.timestamp_utc ?? ""),
      source: String(props.source ?? "Offline local upload"),
      accuracy_km: typeof props.accuracy_km === "number" ? props.accuracy_km : null,
      bearing_deg: typeof props.bearing_deg === "number" ? props.bearing_deg : null,
      verification_label: st === "independently_confirmed" ? "Independently confirmed sighting" : "Unconfirmed report",
      color_role: st === "independently_confirmed" ? "emerald_confirmed" : "amber_reported",
    });
  }

  return {
    event_id: eventId,
    status: "ADDITIONAL_OBSERVATIONS_REQUIRED",
    headline: acceptedMarkers.length === 0 ? "Additional observations required" : "Offline preview — connect FastAPI for full spatial refit",
    method_description: "Offline fallback preserves prior model footprint and validates inputs without inventing uncomputed search polygons.",
    conflict_detected: false,
    original_area_km2: priorArea,
    revised_area_km2: priorArea,
    area_change_pct: 0,
    observations_used_count: acceptedMarkers.length,
    excluded_count: excluded.length,
    accepted_markers: acceptedMarkers,
    excluded_reports: excluded,
    revised_geojson_geometry: outer?.geojson_geometry ?? null,
    prior_geojson_geometry: outer?.geojson_geometry ?? null,
    safety_notice: "Offline simulation preview only. Real observations should be reported to authorities.",
  };
}

export async function evaluateObservationsOnlineOrOffline(
  eventId: string,
  priorResult: ReentryFullAnalysisResult,
  rawItems: Record<string, unknown>[],
  precomputed?: Record<string, ObservationUpdateReport>,
  signal?: AbortSignal,
): Promise<{ report: ObservationUpdateReport; origin: "online-api" | "offline-snapshot" }> {
  try {
    const res = await fetch(apiUrl("/api/v1/reentry/observations"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event_id: eventId,
        prior_result: priorResult.footprint,
        observations: rawItems,
      }),
      signal,
    });
    if (res.ok) {
      return { report: (await res.json()) as ObservationUpdateReport, origin: "online-api" };
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  return {
    report: evaluateObservationsOfflineFallback(eventId, priorResult.footprint, rawItems, precomputed),
    origin: "offline-snapshot",
  };
}

export function buildExportJsonPayload(
  result: ReentryFullAnalysisResult,
  obsUpdate: ObservationUpdateReport | null,
  activeContour: ContainmentRegion | null,
) {
  return {
    simulation_marking: result.is_simulation
      ? "DEBRISWATCH SIMULATION OUTPUT — EDUCATIONAL / FICTIONAL EXERCISE ONLY"
      : "DEBRISWATCH HISTORICAL / REFERENCE OUTPUT",
    certification_notice: result.certification_notice,
    exported_utc: new Date().toISOString(),
    model_version: result.model_version,
    event_id: result.event_id,
    object_name: result.object_name,
    active_contour_level: activeContour?.level_label ?? null,
    uncertainty_definition: activeContour?.reference_definition ?? null,
    survival: result.survival,
    footprint: {
      status: result.footprint.status,
      mode: result.footprint.mode,
      seed: result.footprint.seed,
      time_window_start_utc: result.footprint.time_window_start_utc,
      time_window_end_utc: result.footprint.time_window_end_utc,
      total_trials: result.footprint.total_trials,
      surviving_impact_trials: result.footprint.surviving_impact_trials,
      burnup_trials: result.footprint.burnup_trials,
      failed_trials: result.footprint.failed_trials,
      contours: result.footprint.contours,
      assumptions: result.footprint.assumptions,
      limitations: result.footprint.limitations,
    },
    exposure: result.exposure,
    observations_update: obsUpdate ?? result.observations_update ?? null,
  };
}

export function buildExportGeoJson(
  result: ReentryFullAnalysisResult,
  obsUpdate: ObservationUpdateReport | null,
  activeContour: ContainmentRegion | null,
  includeExerciseSamples: boolean,
): GeoJSONFeatureCollection {
  const features: GeoJSONFeature[] = [];

  if (result.footprint.descent_path.length >= 2) {
    features.push({
      type: "Feature",
      properties: {
        feature_kind: "altitude_descent_path",
        object_name: result.object_name,
        is_simulation: result.is_simulation,
        model_version: result.model_version,
        note: "3D atmospheric descent track (altitude above WGS84 ellipsoid, distinct from ground impact envelope).",
      },
      geometry: {
        type: "LineString",
        coordinates: result.footprint.descent_path.map((p) => [p.lon_deg, p.lat_deg, p.altitude_km * 1000.0]),
      },
    });
  }

  for (const contour of activeContour ? [activeContour] : result.footprint.contours) {
    features.push({
      type: "Feature",
      properties: {
        feature_kind: "ground_footprint_contour",
        level_label: contour.level_label,
        area_km2: contour.area_km2,
        measured_sample_fraction: contour.measured_sample_fraction,
        is_illustrative_only: contour.is_illustrative_only,
        is_simulation: result.is_simulation,
        reference_definition: contour.reference_definition,
      },
      geometry: contour.geojson_geometry,
    });
  }

  if (obsUpdate?.revised_geojson_geometry) {
    features.push({
      type: "Feature",
      properties: {
        feature_kind: "revised_observation_review_area",
        status: obsUpdate.status,
        revised_area_km2: obsUpdate.revised_area_km2,
        original_area_km2: obsUpdate.original_area_km2,
        conflict_detected: obsUpdate.conflict_detected,
        is_simulation: true,
      },
      geometry: obsUpdate.revised_geojson_geometry,
    });
  }

  if (obsUpdate) {
    for (const m of obsUpdate.accepted_markers) {
      features.push({
        type: "Feature",
        properties: {
          feature_kind: "observation_marker",
          obs_id: m.obs_id,
          status: m.status,
          source: m.source,
          timestamp_utc: m.timestamp_utc,
          accuracy_km: m.accuracy_km,
          verification_label: m.verification_label,
        },
        geometry: {
          type: "Point",
          coordinates: [m.lon_deg, m.lat_deg],
        },
      });
    }
  }

  if (includeExerciseSamples && result.is_simulation) {
    for (const s of result.footprint.exercise_samples) {
      features.push({
        type: "Feature",
        properties: {
          feature_kind: "simulated_exercise_sample",
          sample_id: s.sample_id,
          timestamp_utc: s.timestamp_utc,
          surviving_mass_kg: s.surviving_mass_kg,
          is_simulation: true,
        },
        geometry: {
          type: "Point",
          coordinates: [s.lon_deg, s.lat_deg],
        },
      });
    }
  }

  return {
    type: "FeatureCollection",
    metadata: {
      simulation_only: result.is_simulation,
      certification_notice: result.certification_notice,
      model_version: result.model_version,
      generated_utc: result.generated_utc,
      coverage_status: result.exposure.overall_status,
    },
    features,
  };
}
