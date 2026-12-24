import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { executeGlobalScreeningCore } from "../src/workers/globalScreening.worker";
import { importCcsdsOnlineOrOffline } from "../src/engine/masterClient";
import type { Satellite } from "../src/engine/world";

describe("Global screening & CDM audit regressions", () => {
  it("detects CALSPHERE 1 clones (90000 vs 90001) at ~1.67 km, +482 s inside 15 min window", async () => {
    const raw = JSON.parse(
      readFileSync(resolve(__dirname, "../public/data/world-catalog.json"), "utf-8")
    ) as { rows: Satellite[] };
    const tmpl = raw.rows[0];
    const base = {
      ...tmpl,
      EPOCH: "2026-12-11T05:01:48.446000",
      MEAN_MOTION: 15,
      ECCENTRICITY: 0.0001,
      RA_OF_ASC_NODE: 5,
      ARG_OF_PERICENTER: 0,
      MEAN_ANOMALY: 330,
      BSTAR: 0,
      MEAN_MOTION_DOT: 0.00000559,
      MEAN_MOTION_DDOT: 0,
    };
    const r0 = { ...base, NORAD_CAT_ID: 90000, OBJECT_NAME: "TEST-90000", INCLINATION: 52 } as Satellite;
    const r1 = { ...base, NORAD_CAT_ID: 90001, OBJECT_NAME: "TEST-90001", INCLINATION: 57 } as Satellite;

    const report = await executeGlobalScreeningCore({
      rows: [r0, r1],
      windowMinutes: 15,
      thresholdKm: 5,
      startUtc: "2026-12-11T05:01:48.446Z",
      snapshotId: "regression-calsphere",
    });

    expect(report).not.toBeNull();
    expect(report!.start_utc).toBe("2026-12-11T05:01:48.446Z");
    expect(report!.candidate_encounters_count).toBeGreaterThanOrEqual(1);
    expect(report!.candidate_intervals_count).toBeGreaterThanOrEqual(1);
    const hit = report!.encounters[0];
    expect([hit.norad_a, hit.norad_b].sort()).toEqual([90000, 90001]);
    expect(hit.min_separation_km).toBeGreaterThanOrEqual(1.5);
    expect(hit.min_separation_km).toBeLessThanOrEqual(1.85);
    expect(hit.tca_offset_s).toBeGreaterThanOrEqual(475);
    expect(hit.tca_offset_s).toBeLessThanOrEqual(490);
    const startUtc = "2026-12-11T05:01:48.446Z";
    const repeat = await executeGlobalScreeningCore({startUtc, rows:[r0,r1], windowMinutes:120, thresholdKm:20});
    expect(repeat!.encounters.map(e=>Math.round(e.tca_offset_s)).sort((a,b)=>a-b)).toEqual([482,3360,6244]);
    const sustained = await executeGlobalScreeningCore({startUtc, rows:[r0,{...r1,INCLINATION:52,MEAN_ANOMALY:330.01}], windowMinutes:15, thresholdKm:5});
    expect(sustained!.encounters).toHaveLength(1);
  });

  it("supports cooperative cancellation cleanly", async () => {
    const raw = JSON.parse(
      readFileSync(resolve(__dirname, "../public/data/world-catalog.json"), "utf-8")
    ) as { rows: Satellite[] };
    const report = await executeGlobalScreeningCore({
      rows: raw.rows.slice(0, 30),
      windowMinutes: 15,
      thresholdKm: 10,
      startUtc: "2026-12-11T05:01:48.446Z",
      isCancelled: () => true,
    });
    expect(report).toBeNull();
  });

  it("offline CDM fallback refuses diagonal-only claims & never fabricates velocity terms", async () => {
    const diagCdm = [
      "CCSDS_CDM_VERS = 1.0",
      "TCA = 2026-12-11T08:15:30Z",
      "REF_FRAME = RTN",
      "CR_R = 10000.0",
      "CT_T = 40000.0",
      "CN_N = 2500.0",
    ].join("\n");
    const res = await importCcsdsOnlineOrOffline(diagCdm);
    expect(res.has_full_6x6_covariance).toBe(false);
    expect(res.velocity_sigma_m_s).toBeNull();
    expect(res.uncertainty_label).toBe("Uncertainty Unavailable");
  });
});
