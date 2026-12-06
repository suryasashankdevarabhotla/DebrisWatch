import {
  SCHEMA_VERSION,
  type CustomTLEScreenRequest,
  type OfflineBundle,
  type ScenarioSimulationResult,
  type TrackingVariant,
} from "../types/api";

export type DataOrigin = "online-api" | "offline-snapshot" | "memory-cache";
export type OfflineCacheStatus = "unsupported" | "preparing" | "ready" | "error";

const scenarioCache = new Map<string, { result: ScenarioSimulationResult; origin: DataOrigin }>();
let offlineBundlePromise: Promise<OfflineBundle> | null = null;
let cachedBundle: OfflineBundle | null = null;

function cacheKey(scenarioId: string, variant: TrackingVariant): string {
  return `${scenarioId}:${variant}`;
}

export function clearScenarioMemoryCache(): void {
  scenarioCache.clear();
}

export async function getOfflineBundle(signal?: AbortSignal): Promise<OfflineBundle> {
  if (cachedBundle) return cachedBundle;
  if (!offlineBundlePromise) {
    offlineBundlePromise = fetch("/data/offline-bundle.v1.json", { signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Offline snapshot bundle unavailable (${res.status})`);
        }
        const parsed = (await res.json()) as OfflineBundle;
        if (parsed.schema_version !== SCHEMA_VERSION) {
          throw new Error(`Offline bundle schema mismatch: ${parsed.schema_version}`);
        }
        cachedBundle = parsed;
        return parsed;
      })
      .catch((err) => {
        offlineBundlePromise = null;
        throw err;
      });
  }
  return offlineBundlePromise;
}

export async function loadScenarioSimulation(
  scenarioId: string,
  variant: TrackingVariant,
  signal?: AbortSignal
): Promise<{ result: ScenarioSimulationResult; origin: DataOrigin; switchLatencyMs: number }> {
  const t0 = performance.now();
  const key = cacheKey(scenarioId, variant);
  const existing = scenarioCache.get(key);
  if (existing) {
    return {
      result: existing.result,
      origin: existing.origin === "offline-snapshot" ? "offline-snapshot" : "memory-cache",
      switchLatencyMs: performance.now() - t0,
    };
  }

  // Try live FastAPI backend first when browser is online, falling back seamlessly to offline bundle
  if (typeof navigator === "undefined" || navigator.onLine) {
    const apiAbort = new AbortController();
    const timeoutId = setTimeout(() => apiAbort.abort(), 2000);
    const onExternalAbort = () => apiAbort.abort();
    signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const resp = await fetch(
        `/api/v1/scenarios/${encodeURIComponent(scenarioId)}?variant=${encodeURIComponent(variant)}`,
        { signal: apiAbort.signal }
      );
      clearTimeout(timeoutId);
      if (resp.ok) {
        const result = (await resp.json()) as ScenarioSimulationResult;
        if (result.schema_version === SCHEMA_VERSION) {
          scenarioCache.set(key, { result, origin: "online-api" });
          return { result, origin: "online-api", switchLatencyMs: performance.now() - t0 };
        }
      }
    } catch (err) {
      clearTimeout(timeoutId);
      if (signal?.aborted) {
        throw err;
      }
      // Backend unreachable or stopped -> fall back cleanly to offline saved snapshot
    } finally {
      signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  const bundle = await getOfflineBundle(signal);
  const byScenario = bundle.results[scenarioId];
  const fallbackVariant = byScenario?.[variant] ?? byScenario?.nominal;
  if (!fallbackVariant) {
    throw new Error(`Scenario ${scenarioId} (${variant}) missing from offline snapshot bundle`);
  }
  scenarioCache.set(key, { result: fallbackVariant, origin: "offline-snapshot" });
  return {
    result: fallbackVariant,
    origin: "offline-snapshot",
    switchLatencyMs: performance.now() - t0,
  };
}

export async function runCustomTLEScreening(
  payload: CustomTLEScreenRequest
): Promise<ScenarioSimulationResult> {
  const resp = await fetch("/api/v1/screen/custom", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    let message = `Custom screening failed (${resp.status})`;
    try {
      const errBody = await resp.json();
      if (errBody?.detail?.message) {
        message = `${errBody.detail.code ?? "VALIDATION_ERROR"}: ${errBody.detail.message}`;
      } else if (typeof errBody?.detail === "string") {
        message = errBody.detail;
      }
    } catch {
      // ignore json parse failure
    }
    throw new Error(message);
  }
  return (await resp.json()) as ScenarioSimulationResult;
}

export async function checkOfflineCacheReady(): Promise<boolean> {
  if (typeof window === "undefined" || !("caches" in window)) return false;
  try {
    const cacheNames = await caches.keys();
    const dwCaches = cacheNames.filter((name) => name.startsWith("debriswatch-"));
    for (const name of dwCaches) {
      const cache = await caches.open(name);
      const [html, bundle, tms] = await Promise.all([
        cache.match("/index.html"),
        cache.match("/data/offline-bundle.v1.json"),
        cache.match("/cesium/Assets/Textures/NaturalEarthII/tilemapresource.xml"),
      ]);
      if (html && bundle && tms) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function registerOfflineServiceWorker(
  onStatusChange: (status: OfflineCacheStatus) => void
): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    onStatusChange("unsupported");
    return () => {};
  }

  let disposed = false;
  const safeSet = (s: OfflineCacheStatus) => {
    if (!disposed) onStatusChange(s);
  };

  const verifyAndUpdate = async () => {
    const ready = await checkOfflineCacheReady();
    if (ready) {
      safeSet("ready");
    } else {
      safeSet("preparing");
    }
  };

  safeSet("preparing");
  navigator.serviceWorker
    .register("/sw.js")
    .then(async (reg) => {
      const installing = reg.installing;
      if (installing) {
        installing.addEventListener("statechange", () => {
          if (installing.state === "activated") {
            void verifyAndUpdate();
          }
        });
      }
      await navigator.serviceWorker.ready;
      await verifyAndUpdate();
    })
    .catch(() => {
      safeSet("error");
    });

  const onController = () => void verifyAndUpdate();
  navigator.serviceWorker.addEventListener("controllerchange", onController);
  return () => {
    disposed = true;
    navigator.serviceWorker.removeEventListener("controllerchange", onController);
  };
}
