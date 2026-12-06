import { describe, expect, it } from "vitest";
import {
  ecefToLatLonAltKm,
  formatDurationSigned,
  interpolateSeparationKm,
  interpolateVec3,
  solarSubpointDeg,
} from "../src/engine/math";
import type { TrajectoryPoint } from "../src/types/api";

describe("Frontend orbital math & clock utilities", () => {
  it("interpolates orbital trajectory points smoothly", () => {
    const pts: TrajectoryPoint[] = [
      { t_offset_s: 0, utc: "2026-12-06T06:00:00Z", eci_km: [6900, 0, 0], ecef_km: [6900, 0, 0] },
      { t_offset_s: 60, utc: "2026-12-06T06:01:00Z", eci_km: [6885, 450, 0], ecef_km: [6885, 450, 0] },
      { t_offset_s: 120, utc: "2026-12-06T06:02:00Z", eci_km: [6840, 900, 0], ecef_km: [6840, 900, 0] },
      { t_offset_s: 180, utc: "2026-12-06T06:03:00Z", eci_km: [6765, 1345, 0], ecef_km: [6765, 1345, 0] },
    ];
    const mid = interpolateVec3(pts, 90, "eci_km");
    expect(mid[0]).toBeGreaterThan(6840);
    expect(mid[0]).toBeLessThan(6885);
    expect(mid[1]).toBeCloseTo(675, 0);
  });

  it("interpolates separation distance and formats signed TCA countdown", () => {
    const series = [
      { t_offset_s: 0, utc: "2026-12-06T06:00:00Z", distance_km: 12.0 },
      { t_offset_s: 60, utc: "2026-12-06T06:01:00Z", distance_km: 2.0 },
    ];
    expect(interpolateSeparationKm(series, 30)).toBeCloseTo(7.0, 5);
    expect(formatDurationSigned(-185)).toBe("-00:03:05");
    expect(formatDurationSigned(65)).toBe("+00:01:05");
  });

  it("computes valid geodetic lat/lon/alt and solar subpoint", () => {
    const geo = ecefToLatLonAltKm([6918.137, 0, 0]);
    expect(geo.latDeg).toBeCloseTo(0, 4);
    expect(geo.lonDeg).toBeCloseTo(0, 4);
    expect(geo.altKm).toBeCloseTo(540, 2);

    const sun = solarSubpointDeg(Date.parse("2026-12-06T12:00:00Z"));
    expect(sun.latDeg).toBeLessThan(-20);
    expect(Math.abs(sun.lonDeg)).toBeLessThan(15);
  });
});
