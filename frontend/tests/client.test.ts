import { afterEach, describe, expect, it, vi } from "vitest";
import { clearScenarioMemoryCache, loadScenarioSimulation } from "../src/engine/client";
import { SCHEMA_VERSION } from "../src/types/api";

describe("Scenario API + offline bundle fallback client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearScenarioMemoryCache();
  });

  it("falls back cleanly to offline-bundle when live API fails", async () => {
    const mockBundle = {
      schema_version: SCHEMA_VERSION,
      generated_at_utc: "2026-12-06T06:00:00Z",
      attribution: [],
      scenarios: [],
      results: {
        "replay-2-critical-conjunction": {
          nominal: {
            schema_version: SCHEMA_VERSION,
            scenario_id: "replay-2-critical-conjunction",
            replay_preset_number: 2,
            title: "Replay 2",
            subtitle: "Test",
            description: "Test",
            is_fictional: true,
            tracking_variant: "nominal",
            random_seed: null,
            window_start_utc: "2026-12-06T06:00:00Z",
            window_end_utc: "2026-12-06T12:00:00Z",
            default_clock_utc: "2026-12-06T09:27:00Z",
            duration_s: 21600,
            primary_object_id: "CIVSAT-1",
            objects: [],
            trajectories: {},
            alerts: [],
            avoidance: {
              supported: false,
              target_alert_id: null,
              unavailable_reason: null,
              recommended_option_id: null,
              recommendation_summary: "",
              criterion_summary: "",
              options: [],
            },
            variant_comparison: [],
            data_source_label: "Offline Test",
            computed_at_utc: "2026-12-06T06:00:00Z",
          },
        },
      },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/")) {
        throw new Error("Connection refused");
      }
      return new Response(JSON.stringify(mockBundle), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await loadScenarioSimulation("replay-2-critical-conjunction", "nominal");
    expect(res.origin).toBe("offline-snapshot");
    expect(res.result.scenario_id).toBe("replay-2-critical-conjunction");

    // Second read hits memory cache instantaneously
    const cached = await loadScenarioSimulation("replay-2-critical-conjunction", "nominal");
    expect(cached.result.scenario_id).toBe("replay-2-critical-conjunction");
  });
});
