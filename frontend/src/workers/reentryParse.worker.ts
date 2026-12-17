/// <reference lib="webworker" />

interface ParseMessage {
  id: number;
  kind: "observations" | "geojson_layers";
  rawText: string;
}

self.onmessage = (event: MessageEvent<ParseMessage>) => {
  const { id, kind, rawText } = event.data;
  try {
    const parsed = JSON.parse(rawText);
    if (kind === "observations") {
      if (Array.isArray(parsed)) {
        self.postMessage({ id, ok: true, items: parsed });
      } else if (parsed && parsed.type === "FeatureCollection" && Array.isArray(parsed.features)) {
        self.postMessage({ id, ok: true, items: parsed.features });
      } else if (parsed && Array.isArray(parsed.observations)) {
        self.postMessage({ id, ok: true, items: parsed.observations });
      } else {
        throw new Error("Expected JSON array, {observations: [...]}, or GeoJSON FeatureCollection.");
      }
      return;
    }
    if (parsed && parsed.type === "FeatureCollection" && Array.isArray(parsed.features)) {
      self.postMessage({ id, ok: true, featureCollection: parsed });
      return;
    }
    throw new Error("Custom polygon upload must be a GeoJSON FeatureCollection.");
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : "Failed to parse JSON input.",
    });
  }
};
