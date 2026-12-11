import { describe, expect, it } from "vitest";
import { calculateHypotheticalLoss } from "../src/engine/cost";
import { evaluateHealthTelemetryLocal } from "../src/engine/health";
import { buildLoadedPropagator, computeOrbitRingEcef, evaluateScenarioFrame } from "../src/workers/orbitLogic";
import type { CatalogObject } from "../src/types/api";

describe("Hypothetical Loss Calculator (Section 7)", () => {
  it("computes exact INR loss from replacement, loss %, downtime, and hourly rate", () => {
    const res = calculateHypotheticalLoss({
      replacementValueInr: "10000",
      assumedLossPct: "20",
      downtimeHours: "3",
      serviceLossPerHourInr: "100",
    });
    expect(res.valid).toBe(true);
    expect(res.physicalComponentInr).toBe(2000);
    expect(res.downtimeComponentInr).toBe(300);
    expect(res.estimatedLossInr).toBe(2300);
  });

  it("accepts zero values and rejects negative or >100% inputs", () => {
    const zero = calculateHypotheticalLoss({
      replacementValueInr: "0",
      assumedLossPct: "0",
      downtimeHours: "0",
      serviceLossPerHourInr: "0",
    });
    expect(zero.valid).toBe(true);
    expect(zero.estimatedLossInr).toBe(0);

    const badNeg = calculateHypotheticalLoss({
      replacementValueInr: "-500",
      assumedLossPct: "110",
      downtimeHours: "-1",
      serviceLossPerHourInr: "10",
    });
    expect(badNeg.valid).toBe(false);
    expect(badNeg.errors.replacementValueInr).toBeTruthy();
    expect(badNeg.errors.assumedLossPct).toBeTruthy();
    expect(badNeg.errors.downtimeHours).toBeTruthy();
  });
});

describe("Spacecraft Health Telemetry Evaluator (Section 5B)", () => {
  it("never shows healthy on disconnected/empty feed and handles dedup + expiry", () => {
    const disc = evaluateHealthTelemetryLocal([], "2026-12-06T08:00:00Z", false);
    expect(disc.feed_status).toBe("DISCONNECTED");
    expect(disc.status_message.toLowerCase()).toContain("unavailable");

    const rec = {
      object_id: "TLE-25544",
      norad_id: 25544,
      satellite_name: "ISS (ZARYA)",
      parameter_name: "Bus Voltage",
      measured_value: 23.0,
      unit: "V",
      permitted_min: 26.0,
      permitted_max: 32.0,
      observation_utc: "2026-12-06T07:30:00Z",
      expires_utc: "2026-12-06T09:00:00Z",
      source: "Test Telemetry",
      operator_cause: null,
    };

    const dup = { ...rec, observation_utc: "2026-12-06T07:45:00Z" };
    const active = evaluateHealthTelemetryLocal([rec, dup], "2026-12-06T08:00:00Z", true);
    expect(active.active_alerts).toHaveLength(1);
    expect(active.deduplicated_count).toBe(1);
    expect(active.active_alerts[0].cause_display).toBe("Cause under investigation");

    const expired = evaluateHealthTelemetryLocal([rec], "2026-12-06T09:05:00Z", true);
    expect(expired.active_alerts).toHaveLength(0);
    expect(expired.expired_count).toBe(1);
  });
});

describe("Off-thread SGP4 Worker Logic (ISS NORAD 25544)", () => {
  it("propagates ISS TLE cleanly and derives valid altitude, ECI speed, and orbit ring", () => {
    const iss: CatalogObject = {
      object_id: "TLE-25544",
      norad_id: 25544,
      name: "ISS (ZARYA)",
      object_type: "PAYLOAD",
      source: "CelesTrak GP Public Snapshot",
      epoch_utc: "2026-12-05T21:47:05Z",
      propagation_model: "SGP4",
      is_fictional: false,
      hard_body_radius_m: null,
      tle_line1: "1 25544U 98067A   26339.90769925  .00008573  00000+0  15939-3 0  9992",
      tle_line2: "2 25544  51.6301 170.2480 0007327  98.9691 261.2127 15.49739650598373",
      orbital_regime: "Public CelesTrak LEO",
    };

    const loaded = buildLoadedPropagator("public-tle-catalog", "2026-12-06T06:00:00Z", [iss], {});
    const snap = evaluateScenarioFrame(loaded, 600);
    expect(snap.plottedCount).toBe(1);
    expect(snap.failedCount).toBe(0);
    const st = snap.states["TLE-25544"];
    expect(st.altKm).toBeGreaterThan(380);
    expect(st.altKm).toBeLessThan(460);
    expect(st.orbitalSpeedKmS).toBeGreaterThan(7.4);
    expect(st.orbitalSpeedKmS).toBeLessThan(7.9);

    const ring = computeOrbitRingEcef(loaded, "TLE-25544", 600);
    expect(ring.length).toBeGreaterThan(80);
  });
});
