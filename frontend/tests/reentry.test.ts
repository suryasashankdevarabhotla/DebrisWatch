import { describe, expect, it } from "vitest";
import practiceBundle from "../public/data/reentry-practice.v1.json";
import {
  buildExportGeoJson,
  buildExportJsonPayload,
  evaluateObservationsOfflineFallback,
} from "../src/engine/reentryClient";
import { isReentryFeatureEnabled } from "../src/engine/reentryConfig";
import type { ReentryPracticeBundle } from "../src/types/reentry";

const bundle = practiceBundle as unknown as ReentryPracticeBundle;

describe("re-entry & ground exposure practice bundle and exports", () => {
  it("keeps feature switch enabled by default", () => {
    expect(isReentryFeatureEnabled()).toBe(true);
  });

  it("ships honest offline presets including refusal case, antimeridian crossing, and clean ERS-2 reference", () => {
    const coastal = bundle.presets["sim-coastal-kakinada"];
    expect(coastal.is_simulation).toBe(true);
    expect(coastal.survival.status).toBe("ESTIMATED");
    expect(coastal.survival.surviving_component_count).toBeGreaterThanOrEqual(1);
    expect(coastal.survival.mass_conservation_error_kg).toBeLessThan(1e-6);
    expect(coastal.footprint.contours.map((c) => c.level_label)).toEqual(["50%", "90%", "95%"]);
    expect(coastal.exposure.residential_overlap_km2).toBeGreaterThan(0);

    const insufficient = bundle.presets["sim-insufficient-data"];
    expect(insufficient.survival.status).toBe("SURVIVAL_ESTIMATE_UNAVAILABLE");
    expect(insufficient.survival.headline).toBe("Survival estimate unavailable");
    expect(insufficient.survival.missing_inputs.length).toBeGreaterThan(0);

    const dateline = bundle.presets["sim-ocean-dateline"];
    expect(dateline.footprint.crosses_antimeridian).toBe(true);
    expect(dateline.exposure.point_nemo_reference_km).toBeGreaterThan(1000);

    const supplied = bundle.presets["sim-supplied-kakinada"];
    expect(supplied.footprint.envelope_label).toBe("Supplied footprint");
    expect(supplied.footprint.contours[0].is_illustrative_only).toBe(true);

    const ers2 = bundle.historical_ers2_reference;
    expect(ers2.is_simulation).toBe(false);
    expect(ers2.recovery_coordinates_status).toMatch(/UNAVAILABLE/i);
  });

  it("validates offline observation packs and preserves audit exclusions", () => {
    const coastal = bundle.presets["sim-coastal-kakinada"];
    const badReport = evaluateObservationsOfflineFallback(
      coastal.event_id,
      coastal.footprint,
      bundle.observation_packs.insufficient,
      bundle.precomputed_observation_updates,
    );
    expect(badReport.status).toBe("ADDITIONAL_OBSERVATIONS_REQUIRED");
    expect(badReport.headline).toBe("Additional observations required");
    expect(badReport.excluded_reports[0].code).toBe("INVALID_COORDINATES");

    const wrongEvtReport = evaluateObservationsOfflineFallback(coastal.event_id, coastal.footprint, [
      {
        obs_id: "X1",
        event_id: "wrong-event",
        lat_deg: 17.0,
        lon_deg: 82.2,
      },
    ]);
    expect(wrongEvtReport.observations_used_count).toBe(0);
    expect(wrongEvtReport.excluded_reports[0].code).toBe("WRONG_EVENT_ID");
  });

  it("labels exported JSON and GeoJSON clearly as non-certified simulation outputs", () => {
    const coastal = bundle.presets["sim-coastal-kakinada"];
    const outer = coastal.footprint.contours[coastal.footprint.contours.length - 1];
    const compatObs = bundle.precomputed_observation_updates.compatible;

    const jsonOut = buildExportJsonPayload(coastal, compatObs, outer);
    expect(jsonOut.simulation_marking).toContain("SIMULATION");
    expect(jsonOut.certification_notice).toContain("NASA ORSAT");

    const geoOut = buildExportGeoJson(coastal, compatObs, outer, false);
    expect(geoOut.type).toBe("FeatureCollection");
    const kinds = new Set(geoOut.features.map((f) => f.properties.feature_kind));
    expect(kinds.has("altitude_descent_path")).toBe(true);
    expect(kinds.has("ground_footprint_contour")).toBe(true);
    expect(kinds.has("revised_observation_review_area")).toBe(true);
    expect(kinds.has("observation_marker")).toBe(true);
    expect(kinds.has("simulated_exercise_sample")).toBe(false);
  });
});
