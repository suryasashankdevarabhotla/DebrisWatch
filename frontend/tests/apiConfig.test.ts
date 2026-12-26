import { describe, expect, it } from "vitest";
import { apiUrl, getApiBaseUrl } from "../src/engine/apiConfig";

describe("apiConfig", () => {
  it("keeps paths relative when VITE_API_BASE_URL is unset", () => {
    expect(getApiBaseUrl("")).toBe("");
    expect(apiUrl("/api/v1/health", "")).toBe("/api/v1/health");
    expect(apiUrl("api/v1/scenarios", "   ")).toBe("/api/v1/scenarios");
  });

  it("prefixes relative API paths with normalized hosted backend URL", () => {
    expect(getApiBaseUrl("https://debriswatch-api.onrender.com///")).toBe(
      "https://debriswatch-api.onrender.com"
    );
    expect(
      apiUrl("/api/v1/world/catalog", "https://debriswatch-api.onrender.com/")
    ).toBe("https://debriswatch-api.onrender.com/api/v1/world/catalog");
    expect(
      apiUrl("api/v1/ai/status", "https://debriswatch-api.onrender.com")
    ).toBe("https://debriswatch-api.onrender.com/api/v1/ai/status");
  });

  it("leaves already-absolute URLs untouched", () => {
    expect(
      apiUrl("https://example.org/custom/endpoint", "https://debriswatch-api.onrender.com")
    ).toBe("https://example.org/custom/endpoint");
  });
});
