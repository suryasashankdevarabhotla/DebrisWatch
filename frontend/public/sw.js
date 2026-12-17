/* DebrisWatch Versioned Service Worker */
const CACHE_NAME = "__DEBRISWATCH_CACHE_VERSION__";
const PRECACHE_URLS = __DEBRISWATCH_PRECACHE_URLS__;

async function fetchWithRetry(url) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetch(url, { cache: "no-cache" });
      if (resp.ok) return resp;
      lastErr = new Error(`Failed to precache ${url}: ${resp.status}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const urls = Array.isArray(PRECACHE_URLS) && PRECACHE_URLS.length > 0
        ? PRECACHE_URLS
        : ["/", "/index.html", "/manifest.webmanifest", "/data/offline-bundle.v1.json"];

      const batchSize = 16;
      for (let i = 0; i < urls.length; i += batchSize) {
        const batch = urls.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (url) => {
            const resp = await fetchWithRetry(url);
            await cache.put(url, resp);
          })
        );
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("debriswatch-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
      const windowClients = await self.clients.matchAll({ type: "window" });
      for (const client of windowClients) {
        client.postMessage({ type: "OFFLINE_ACTIVATED", cacheName: CACHE_NAME });
      }
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "VERIFY_OFFLINE_READY") {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const urls = Array.isArray(PRECACHE_URLS) && PRECACHE_URLS.length > 0
          ? PRECACHE_URLS
          : ["/", "/index.html", "/manifest.webmanifest", "/data/offline-bundle.v1.json"];
        const cachedRequests = await cache.keys();
        const cachedPaths = new Set(cachedRequests.map((req) => new URL(req.url).pathname));
        const missing = urls.filter((u) => !cachedPaths.has(u));
        const ready = missing.length === 0 && urls.length > 0;
        const reply = {
          type: "OFFLINE_STATUS",
          ready,
          cachedCount: urls.length - missing.length,
          totalCount: urls.length,
          missingCount: missing.length,
          cacheName: CACHE_NAME,
        };
        if (event.ports && event.ports[0]) {
          event.ports[0].postMessage(reply);
        } else {
          event.source?.postMessage(reply);
        }
      })()
    );
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never serve stale /api/ calls from cache; client explicitly falls back to offline bundle
  if (url.pathname.startsWith("/api/")) {
    return;
  }

  // HTML Navigation: NetworkFirst with cached /index.html fallback
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const networkResp = await fetch(request);
          if (networkResp && networkResp.ok) {
            cache.put("/index.html", networkResp.clone());
            return networkResp;
          }
        } catch {
          // Offline fallback
        }
        return (
          (await cache.match("/index.html", { ignoreVary: true })) ||
          (await cache.match("/", { ignoreVary: true })) ||
          Response.error()
        );
      })()
    );
    return;
  }

  // Static app shell, Web Worker, Cesium assets, textures, atlas data, and offline JSON bundle: CacheFirst
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        (await cache.match(request, { ignoreSearch: true, ignoreVary: true })) ||
        (await cache.match(url.pathname, { ignoreSearch: true, ignoreVary: true }));
      if (cached) {
        return cached;
      }
      try {
        const networkResp = await fetch(request);
        if (networkResp && networkResp.ok) {
          cache.put(request, networkResp.clone());
        }
        return networkResp;
      } catch {
        return Response.error();
      }
    })()
  );
});
