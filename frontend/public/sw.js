/* DebrisWatch Versioned Service Worker */
const CACHE_NAME = "__DEBRISWATCH_CACHE_VERSION__";
const PRECACHE_URLS = __DEBRISWATCH_PRECACHE_URLS__;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const urls = Array.isArray(PRECACHE_URLS) && PRECACHE_URLS.length > 0
        ? PRECACHE_URLS
        : ["/", "/index.html", "/manifest.webmanifest", "/data/offline-bundle.v1.json"];

      // Precache in controlled batches so mobile connections never drop concurrent fetches
      const batchSize = 16;
      for (let i = 0; i < urls.length; i += batchSize) {
        const batch = urls.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (url) => {
            const resp = await fetch(url, { cache: "no-cache" });
            if (!resp.ok) {
              throw new Error(`Failed to precache ${url}: ${resp.status}`);
            }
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
    })()
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "VERIFY_OFFLINE_READY") {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const required = [
          "/index.html",
          "/data/offline-bundle.v1.json",
          "/cesium/Assets/Textures/NaturalEarthII/tilemapresource.xml",
        ];
        const checks = await Promise.all(required.map((u) => cache.match(u)));
        const ready = checks.every(Boolean);
        event.source?.postMessage({ type: "OFFLINE_STATUS", ready, cacheName: CACHE_NAME });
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
        return (await cache.match("/index.html")) || (await cache.match("/")) || Response.error();
      })()
    );
    return;
  }

  // Static app shell, Cesium assets, textures, and offline JSON bundle: CacheFirst
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) {
        return cached;
      }
      const networkResp = await fetch(request);
      if (networkResp && networkResp.ok) {
        cache.put(request, networkResp.clone());
      }
      return networkResp;
    })()
  );
});
