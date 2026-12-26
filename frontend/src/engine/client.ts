import { apiUrl } from "./apiConfig";
import {
  SCHEMA_VERSION,
  type CustomTLEScreenRequest,
  type HealthFeedEvalRequest,
  type HealthFeedEvaluationResult,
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
    const timeoutId = setTimeout(() => apiAbort.abort(), 10000);
    const onExternalAbort = () => apiAbort.abort();
    signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const resp = await fetch(
        apiUrl(`/api/v1/scenarios/${encodeURIComponent(scenarioId)}?variant=${encodeURIComponent(variant)}`),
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
  const resp = await fetch(apiUrl("/api/v1/screen/custom"), {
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

export async function evaluateHealthFeedRemote(
  payload: HealthFeedEvalRequest
): Promise<HealthFeedEvaluationResult> {
  const resp = await fetch(apiUrl("/api/v1/health-feed/evaluate"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    throw new Error(`Health telemetry evaluation failed (${resp.status})`);
  }
  return (await resp.json()) as HealthFeedEvaluationResult;
}

export async function checkOfflineCacheReady(): Promise<boolean> {
  if (typeof window === "undefined" || !("caches" in window)) return false;
  try {
    // Ask active Service Worker to verify EVERY precache entry (chunks, worker, Cesium tiles, offline bundle)
    if (navigator.serviceWorker?.controller) {
      const controller = navigator.serviceWorker.controller;
      const verified = await new Promise<boolean>((resolve) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => resolve(false), 3000);
        channel.port1.onmessage = (event) => {
          clearTimeout(timer);
          resolve(Boolean(event.data?.ready));
        };
        controller.postMessage({ type: "VERIFY_OFFLINE_READY" }, [channel.port2]);
      });
      if (verified) return true;
    }

    const cacheNames = await caches.keys();
    const dwCaches = cacheNames.filter((name) => name.startsWith("debriswatch-"));
    for (const name of dwCaches) {
      const cache = await caches.open(name);
      const requiredUrls = [
        "/",
        "/index.html",
        "/manifest.webmanifest",
        "/icons/icon-192.png",
        "/earth.jpg",
        "/data/mission-types.json",
        "/data/world-catalog.json",
        "/data/world-events.json",
        "/data/offline-bundle.v1.json",
        "/cesium/Assets/Textures/NaturalEarthII/tilemapresource.xml",
      ];
      // Also verify every active module script & stylesheet on the current document is cached
      document.querySelectorAll('script[src], link[rel="stylesheet"][href], link[rel="modulepreload"][href]').forEach((el) => {
        const src = el.getAttribute("src") || el.getAttribute("href");
        if (src && src.startsWith("/")) requiredUrls.push(src);
      });
      const checks = await Promise.all(requiredUrls.map((u) => cache.match(u)));
      if (checks.every(Boolean)) return true;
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
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  const safeSet = (s: OfflineCacheStatus) => {
    if (!disposed) onStatusChange(s);
    if (s === "ready" || s === "error") {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }
  };

  const verifyAndUpdate = async () => {
    const ready = await checkOfflineCacheReady();
    if (ready) {
      safeSet("ready");
    }
  };

  const watchWorker = (worker: ServiceWorker | null) => {
    if (!worker) return;
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated") {
        void verifyAndUpdate();
      }
    });
  };

  safeSet("preparing");
  let pollCount = 0;
  pollTimer = setInterval(() => {
    pollCount += 1;
    if (pollCount > 20) {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      return;
    }
    void verifyAndUpdate();
  }, 1500);

  navigator.serviceWorker
    .register("/sw.js")
    .then(async (reg) => {
      watchWorker(reg.installing);
      watchWorker(reg.waiting);
      reg.addEventListener("updatefound", () => watchWorker(reg.installing));
      await navigator.serviceWorker.ready;
      await verifyAndUpdate();
    })
    .catch(() => {
      safeSet("error");
    });

  const onController = () => void verifyAndUpdate();
  const onSwMessage = (ev: MessageEvent) => {
    if (ev.data?.type === "OFFLINE_ACTIVATED") {
      void verifyAndUpdate();
    }
  };
  navigator.serviceWorker.addEventListener("controllerchange", onController);
  navigator.serviceWorker.addEventListener("message", onSwMessage);
  return () => {
    disposed = true;
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    navigator.serviceWorker.removeEventListener("controllerchange", onController);
    navigator.serviceWorker.removeEventListener("message", onSwMessage);
  };
}
