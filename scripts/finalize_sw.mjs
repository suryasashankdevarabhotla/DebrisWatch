/**
 * Injects the complete list of built dist/ assets (app bundles, icons, offline bundle,
 * Cesium Workers/Assets/ThirdParty/Widgets) and a deterministic build version into dist/sw.js.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "..", "frontend", "dist");
const swPath = path.join(distDir, "sw.js");

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

if (!fs.existsSync(swPath)) {
  throw new Error(`Missing built service worker at ${swPath}`);
}

const files = walkFiles(distDir)
  .map((full) => "/" + path.relative(distDir, full).replace(/\\/g, "/"))
  .filter((rel) => rel !== "/sw.js" && !rel.endsWith(".map"))
  .sort();

const urls = ["/", ...files];
let swSource = fs.readFileSync(swPath, "utf8");
const hash = crypto
  .createHash("sha256")
  .update(urls.join("|") + ":" + fs.statSync(path.join(distDir, "data", "offline-bundle.v1.json")).size + ":" + swSource)
  .digest("hex")
  .slice(0, 12);

const cacheVersion = `debriswatch-v1-${hash}`;
swSource = swSource.replace('"__DEBRISWATCH_CACHE_VERSION__"', JSON.stringify(cacheVersion));
swSource = swSource.replace("__DEBRISWATCH_PRECACHE_URLS__", JSON.stringify(urls));

fs.writeFileSync(swPath, swSource, "utf8");
console.log(`[finalize_sw] Injected ${urls.length} precache entries into dist/sw.js (${cacheVersion})`);
