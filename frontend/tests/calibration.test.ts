import { describe, expect, it } from "vitest";
import {
  DEFAULT_CALIBRATION,
  estimateLightingLabel,
  PRESET_CONFIGS,
  WIZARD_TESTS,
} from "../src/engine/gestureConfig";

describe("BRUNO camera calibration & 17-step verification wizard", () => {
  it("defaults to Balanced preset with 480x360, 700ms hold, 16px snap radius", () => {
    expect(DEFAULT_CALIBRATION.preset).toBe("balanced");
    expect(DEFAULT_CALIBRATION.cameraResolution).toBe("480x360");
    expect(DEFAULT_CALIBRATION.selectionHoldMs).toBe(700);
    expect(DEFAULT_CALIBRATION.snappingRadiusPx).toBe(16);
    expect(PRESET_CONFIGS.battery_saver.cameraResolution).toBe("320x240");
    expect(PRESET_CONFIGS.high_performance.cameraResolution).toBe("640x480");
  });

  it("reports honest lighting quality or Unavailable without fabricating values", () => {
    expect(estimateLightingLabel(null)).toBe("Unavailable");
    expect(estimateLightingLabel(25)).toContain("Low");
    expect(estimateLightingLabel(128)).toContain("Good");
    expect(estimateLightingLabel(240)).toContain("Overexposed");
  });

  it("defines all 17 interactive verification steps with instructions and troubleshooting", () => {
    expect(WIZARD_TESTS).toHaveLength(17);
    expect(WIZARD_TESTS.map((t) => t.id)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
    ]);
    for (const step of WIZARD_TESTS) {
      expect(step.instruction.length).toBeGreaterThan(10);
      expect(step.expected.length).toBeGreaterThan(8);
      expect(step.troubleshooting.length).toBeGreaterThan(10);
    }
  });
});
