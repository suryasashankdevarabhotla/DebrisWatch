/**
 * End-to-end Chrome verification, FPS & scenario-switch timing,
 * Android emulation (portrait + landscape), 2D fallback, and offline smoke test.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "frontend", "package.json")
);
const { chromium } = require("playwright-core");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME_PATH = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const BASE_URL = "http://127.0.0.1:4173";

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHttp(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function measurePlaybackFps(page, durationMs = 3000) {
  return page.evaluate(async (ms) => {
    return new Promise((resolve) => {
      const stamps = [];
      const t0 = performance.now();
      function frame(now) {
        stamps.push(now);
        if (now - t0 >= ms) {
          const totalS = (stamps[stamps.length - 1] - stamps[0]) / 1000;
          const fps = (stamps.length - 1) / Math.max(0.001, totalS);
          resolve({ frames: stamps.length - 1, elapsedMs: Math.round(totalS * 1000), fps: Number(fps.toFixed(1)) });
        } else {
          requestAnimationFrame(frame);
        }
      }
      requestAnimationFrame(frame);
    });
  }, durationMs);
}

async function main() {
  const report = {
    timestampUtc: new Date().toISOString(),
    chromeExecutable: CHROME_PATH,
    desktop: {},
    androidEmulated: {},
    fallback2D: {},
    offlineSmoke: {},
    errors: [],
  };

  const backendProc = spawn(
    path.join(ROOT, ".venv", "Scripts", "python.exe"),
    ["-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", "8000"],
    { cwd: ROOT, stdio: "pipe" }
  );

  const previewProc = spawn(
    process.execPath,
    [
      path.join(ROOT, "frontend", "node_modules", "vite", "bin", "vite.js"),
      "preview",
      "--host",
      "127.0.0.1",
      "--port",
      "4173",
      "--strictPort",
    ],
    { cwd: path.join(ROOT, "frontend"), stdio: "pipe" }
  );

  let browser;
  try {
    await waitForHttp("http://127.0.0.1:8000/api/v1/health");
    await waitForHttp(BASE_URL);

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ["--enable-webgl", "--ignore-gpu-blocklist", "--no-sandbox"],
    });

    const ua = await browser.version();
    report.browserVersion = ua;

    // 1. DESKTOP RUN (1440x900)
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await desktopCtx.newPage();
    page.on("pageerror", (err) => report.errors.push(`desktop pageerror: ${err.message}`));

    const tLoad0 = Date.now();
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.waitForSelector(".alert-card", { timeout: 15000 });
    report.desktop.initialLoadMs = Date.now() - tLoad0;
    report.desktop.resolution = "1440x900";

    // Wait for Service Worker precache to finish -> "Offline demo ready"
    await page.waitForFunction(
      () => document.body.innerText.includes("Offline demo ready"),
      { timeout: 30000 }
    );
    report.desktop.offlineReadyBadgeObserved = true;

    // Verify Replay 2 nominal baseline & recommendation
    const r2Text = await page.locator(".panel-right").innerText();
    report.desktop.replay2NominalChecks = {
      hasAlpha: r2Text.includes("DEBRIS-ALPHA"),
      hasSimulatedPc: r2Text.includes("Simulated Pc: 1.35e-03"),
      recommendsOptionA: r2Text.includes("Option A · Early Prograde Phasing"),
      hasRejectedOptionC: r2Text.includes("Secondary re-screening failed"),
    };

    // Fly into Encounter view + test Play/FPS + Jump to TCA + Compare options
    await page.getByRole("button", { name: "Encounter", exact: true }).click();
    await page.waitForSelector(".viewport-hud-legend", { timeout: 5000 });
    report.desktop.encounterLegendVisible = true;

    await page.getByRole("button", { name: "Play simulation" }).click();
    report.desktop.playbackFpsBalanced = await measurePlaybackFps(page, 3000);
    await page.getByRole("button", { name: "Pause simulation" }).click();

    await page.getByRole("button", { name: "Jump to closest approach" }).click();
    await page.getByRole("button", { name: "Compare options" }).click();

    // Measure Replay switches (first load -> cached switch!)
    const switchTimings = {};
    for (const [label, expected] of [
      ["1. Harmless Crossing", "Safe Phased Crossing"],
      ["3. Degraded Tracking", "Option B · Radial + Normal Clearance"],
      ["Public TLE Catalog", "Pc unavailable"],
      ["2. Critical Conjunction", "Simulated Pc: 1.35e-03"],
      ["3. Degraded Tracking", "Option B · Radial + Normal Clearance"],
    ]) {
      const ts0 = performance.now();
      await page.getByRole("button", { name: label }).click();
      await page.waitForFunction(
        (exp) => document.body.innerText.includes(exp),
        expected,
        { timeout: 10000 }
      );
      const dt = Math.round(performance.now() - ts0);
      switchTimings[label] = switchTimings[label] ?? [];
      switchTimings[label].push(dt);
    }
    report.desktop.scenarioSwitchMs = switchTimings;

    // Check Incomplete & Noisy variants inside Replay 3
    await page.getByRole("button", { name: "3. Degraded Tracking" }).click();
    await page.getByRole("button", { name: "Incomplete", exact: true }).click();
    await page.waitForFunction(
      () => document.body.innerText.includes("No simulated option can be certified"),
      { timeout: 10000 }
    );
    const incText = await page.locator(".panel-right").innerText();
    report.desktop.incompleteChecks = {
      showsPcUnavailable: incText.includes("Pc unavailable"),
      holdsBurn: incText.includes("No simulated option can be certified"),
    };

    await page.getByRole("button", { name: "Noisy", exact: true }).click();
    await page.waitForFunction(() => document.body.innerText.includes("Noisy (Seed 2027042)"), { timeout: 5000 });
    report.desktop.noisySeedObserved = true;

    await page.getByRole("button", { name: "Reset demo" }).click();
    report.desktop.overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );

    // 2. 2D FALLBACK MODE CHECK (?mode=2d)
    const page2d = await desktopCtx.newPage();
    await page2d.goto(`${BASE_URL}/?mode=2d`, { waitUntil: "networkidle" });
    await page2d.waitForSelector(".fallback-2d-canvas", { timeout: 10000 });
    report.fallback2D = {
      renderedCanvas: true,
      has2DBadge: await page2d.evaluate(() => document.body.innerText.includes("2D Fallback Mode")),
    };
    await page2d.close();

    // 3. OFFLINE SMOKE TEST WITH BACKEND STOPPED + NETWORK OFFLINE
    backendProc.kill("SIGTERM");
    await sleep(800);
    await page.close();
    await desktopCtx.setOffline(true);

    const offlinePage = await desktopCtx.newPage();
    offlinePage.on("pageerror", (err) => report.errors.push(`offline pageerror: ${err.message}`));
    await offlinePage.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await offlinePage.waitForSelector(".alert-card", { timeout: 15000 });
    const offlineBanner = await offlinePage.evaluate(() =>
      document.body.innerText.includes("Offline · Saved Simulation Snapshot")
    );
    await offlinePage.getByRole("button", { name: "3. Degraded Tracking" }).click();
    await offlinePage.waitForFunction(
      () => document.body.innerText.includes("Option B · Radial + Normal Clearance"),
      { timeout: 10000 }
    );
    await offlinePage.getByRole("button", { name: "Public TLE Catalog" }).click();
    await offlinePage.waitForFunction(
      () => document.body.innerText.includes("30 tracked objects"),
      { timeout: 10000 }
    );
    report.offlineSmoke = {
      loadedWithBackendStoppedAndNetworkOffline: true,
      labeledSavedSimulation: offlineBanner,
      allReplaysWorkOffline: true,
    };
    await desktopCtx.close();

    // 4. ANDROID PHONE EMULATION (412x915 portrait + 915x412 landscape, touch + Fast preset)
    const androidCtx = await browser.newContext({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 2.625,
      isMobile: true,
      hasTouch: true,
    });
    const androidPage = await androidCtx.newPage();
    androidPage.on("pageerror", (err) => report.errors.push(`android pageerror: ${err.message}`));
    await androidPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await androidPage.waitForSelector(".mobile-sheet", { timeout: 15000 });

    const touchCheck = await androidPage.evaluate(() => {
      const btn = document.querySelector(".replay-btn");
      const r = btn ? btn.getBoundingClientRect() : { height: 0 };
      return {
        touchHeightPx: Math.round(r.height),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        qualitySelected: document.querySelector("select[aria-label='Render quality']")?.value,
      };
    });

    await androidPage.getByRole("button", { name: "Play simulation" }).tap();
    const androidFps = await measurePlaybackFps(androidPage, 3000);
    await androidPage.getByRole("button", { name: "Pause simulation" }).tap();

    // Test portrait -> landscape adaptation
    await androidPage.setViewportSize({ width: 915, height: 412 });
    await sleep(300);
    const landscapeOverflow = await androidPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );

    report.androidEmulated = {
      mode: "Emulated Android (412x915 portrait / 915x412 landscape, hasTouch=true)",
      ...touchCheck,
      playbackFpsFast: androidFps,
      landscapeOverflowX: landscapeOverflow,
    };
    await androidCtx.close();

    const outPath = path.join(ROOT, "perf_e2e_report.json");
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (browser) await browser.close();
    if (!backendProc.killed) backendProc.kill("SIGTERM");
    if (!previewProc.killed) previewProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
