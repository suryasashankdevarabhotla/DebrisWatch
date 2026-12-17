import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildCsvReport,
  buildGeoJsonReport,
  buildJsonReport,
  buildPdfDocumentBytes,
} from "../src/engine/reports";

describe("Master Integration Frontend Engine & Offline Bundle", () => {
  const sampleMeta = {
    generatedUtc: "2026-12-11T05:00:00Z",
    source: "DebrisWatch Test Fixture",
    modelVersion: "DebrisWatch-v1",
    classification: "FICTIONAL EDUCATIONAL SIMULATION",
    assumptions: ["CW 6x6 STM + drag Q", "Seeded Monte Carlo 400 samples"],
    limitations: ["Never commands real spacecraft"],
  };

  const samplePayload = {
    kind: "global_screening" as const,
    title: "Test Global Screening Report",
    summaryRows: [
      { label: "Screened Objects", value: "500" },
      { label: "Pc Status", value: "Pc unavailable (public GP only)" },
    ],
    tableHeaders: ["Event", "Object A", "Object B", "Min Sep km", "Pc"],
    tableRows: [["global-1", "SAT-A", "DEB-B", 1.24, "UNAVAILABLE"]],
    rawObject: { test: true },
    geojson: {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [82.25, 16.96] },
          properties: { name: "Test Point" },
        },
      ],
    },
  };

  it("generates a valid multi-object PDF 1.4 binary stream", () => {
    const bytes = buildPdfDocumentBytes(samplePayload, sampleMeta);
    const ascii = new TextDecoder("ascii").decode(bytes);
    expect(ascii.startsWith("%PDF-1.4")).toBe(true);
    expect(ascii).toContain("xref");
    expect(ascii).toContain("startxref");
    expect(ascii.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(ascii).toContain("DEBRISWATCH CIVILIAN ORBITAL SAFETY REPORT");
  });

  it("generates structured CSV, JSON, and GeoJSON exports cleanly", () => {
    const csv = buildCsvReport(samplePayload, sampleMeta);
    expect(csv).toContain("# Classification,FICTIONAL EDUCATIONAL SIMULATION");
    expect(csv).toContain("Event,Object A,Object B,Min Sep km,Pc");

    const json = JSON.parse(buildJsonReport(samplePayload, sampleMeta));
    expect(json.metadata.classification).toBe("FICTIONAL EDUCATIONAL SIMULATION");

    const geo = JSON.parse(buildGeoJsonReport(samplePayload, sampleMeta));
    expect(geo.type).toBe("FeatureCollection");
    expect(geo.features.length).toBe(1);
  });

  it("ships complete offline master-bundle.v1.json with all 8 Hackathon Demos, OceanMarks & Historical Replays", () => {
    const bundlePath = resolve(__dirname, "..", "public", "data", "master-bundle.v1.json");
    const raw = JSON.parse(readFileSync(bundlePath, "utf-8"));
    expect(raw.hackathon_demos).toHaveLength(8);
    expect(raw.cached_global_screening.pc_status).toBeUndefined();
    expect(raw.cached_global_screening.screening_coverage_pct).toBe(100);
    expect(raw.sample_uncertainty_6x6.position_sigma_rtn_m).toHaveLength(3);
    expect(raw.sample_telemetry_xai.severity).toBe("RED");
    expect(raw.ocean_marks.point_nemo.lat_deg).toBeCloseTo(-48.876667, 4);
    expect(raw.ocean_marks.dated_2026_offshore_sites).toEqual([]);
    expect(raw.historical_ers2_reentry.recovery_coordinates_confirmed).toBe(false);
    expect(raw.historical_iridium_cosmos.altitude_km).toBe(789);
  });
});
