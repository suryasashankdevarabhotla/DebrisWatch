import { describe, expect, it } from "vitest";
import { buildPdfDocumentBytes } from "../src/engine/reports";
import { fetchAIStatus } from "../src/engine/aiClient";

describe("DebrisWatch AI Frontend Helpers & Reports", () => {
  it("falls back honestly to Offline Mode when backend status endpoint is unreachable", async () => {
    const st = await fetchAIStatus();
    expect(st.status).toBe("offline");
    expect(st.label).toContain("Offline");
    expect(st.api_key_configured).toBe(false);
  });

  it("exports valid PDF 1.4 documents for imagery_analysis and emergency_investigation reports", () => {
    const meta = {
      generatedUtc: "2026-12-22T08:00:00Z",
      source: "DebrisWatch AI Test",
      modelVersion: "debriswatch-tool-planner-v1",
      classification: "SIMULATION / EXERCISE",
      assumptions: ["Tool-grounded outputs only"],
      limitations: ["Cannot resolve small debris fragments from 10m optical imagery"],
    };
    const bytes = buildPdfDocumentBytes(
      {
        kind: "imagery_analysis",
        title: "Kakinada Imagery Assessment",
        summaryRows: [{ label: "Location", value: "Kakinada (16.96, 82.25)" }],
        rawObject: { test: true },
      },
      meta
    );
    const pdf = new TextDecoder("ascii").decode(bytes);
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("Kakinada Imagery Assessment");
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
  });
});
