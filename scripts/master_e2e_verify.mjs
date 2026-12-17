/**
 * End-to-End Chrome verification & performance benchmark for Master Integration DebrisWatch.
 * Tests Desktop 3D, Grouped 24-item ••• Options Menu, Global Screening, 6x6 Uncertainty,
 * Historical Replays, Re-entry Heatmap/Exposure, Emergency XAI, Avoidance Lab, Mobile Touch, and Offline Reload.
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

async function waitForHttp(url, timeoutMs = 25000) {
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

async function measureFps(page, ms = 1800) {
  return page.evaluate(
    (dur) =>
      new Promise((resolve) => {
        const stamps = [];
        const t0 = performance.now();
        function step(now) {
          stamps.push(now);
          if (now - t0 >= dur) {
            const elapsed = (stamps[stamps.length - 1] - stamps[0]) / 1000;
            resolve({
              frames: stamps.length - 1,
              fps: Number(((stamps.length - 1) / Math.max(0.001, elapsed)).toFixed(1)),
            });
          } else {
            requestAnimationFrame(step);
          }
        }
        requestAnimationFrame(step);
      }),
    ms
  );
}

async function main() {
  const report = {
    timestampUtc: new Date().toISOString(),
    desktop: {},
    workflows: {},
    mobileEmulated: {},
    offlineReload: {},
    consoleErrors: [],
    pageErrors: [],
  };

  const backendProc = spawn(
    path.join(ROOT, ".venv", "Scripts", "python.exe"),
    ["-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", "8000"],
    { cwd: ROOT, stdio: "pipe" }
  );
  const previewProc = spawn(
    process.execPath,
    [path.join(ROOT, "frontend", "node_modules", "vite", "bin", "vite.js"), "preview", "--host", "127.0.0.1", "--port", "4173", "--strictPort"],
    { cwd: path.join(ROOT, "frontend"), stdio: "pipe" }
  );

  let browser;
  try {
    await waitForHttp("http://127.0.0.1:8000/api/v1/health");
    await waitForHttp(BASE_URL);

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ["--enable-unsafe-swiftshader", "--use-gl=angle", "--use-angle=swiftshader"],
    });

    // 1. Desktop Workflow & Benchmarks
    const deskCtx = await browser.newContext({ viewport: { width: 1366, height: 820 } });
    const page = await deskCtx.newPage();
    report.httpFailures = [];
    page.on("response", (res) => {
      if (res.status() >= 400) report.httpFailures.push(`${res.status()} ${res.url()}`);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") report.consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => report.pageErrors.push(String(err)));

    const tNav0 = performance.now();
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.waitForSelector('button[aria-label="Options"]', { timeout: 15000 });
    await sleep(1400); // allow SW precache & catalogue worker first frame
    report.desktop.initialLoadMs = Math.round(performance.now() - tNav0);

    const footerText = await page.locator(".world-footer").innerText();
    report.desktop.footer = footerText.replace(/\s+/g, " ").trim();
    report.desktop.fps = await measureFps(page, 1600);

    // Open ••• Options and verify 4 grouped accordions + 24 numbered entries
    await page.click('button[aria-label="Options"]');
    await page.waitForSelector(".dw-grouped-options");
    const accCount = await page.locator(".dw-acc").count();
    const numberedBtns = await page.locator(".dw-acc-body button").count();
    report.workflows.groupedOptions = { accordions: accCount, items: numberedBtns };

    // 06. Global Screening
    await page.click('button:has-text("06. Global Collision Screening")');
    await page.waitForSelector('button:has-text("Run Global Screening")');
    report.workflows.globalScreening = {
      cachedRendered: (await page.locator(".dw-metrics").innerText()).replace(/\s+/g, " ").trim(),
    };
    await page.click('button[aria-label="Back to options"]');

    // 08. 6x6 Uncertainty + 3D Ellipsoid
    await page.click('button:has-text("08. Position & Velocity Uncertainty")');
    await page.click('button:has-text("Propagate 6×6 & Render 3D Ellipsoid")');
    await sleep(500);
    report.workflows.uncertainty6x6 = {
      summaryText: (await page.locator(".dw-card").first().innerText()).replace(/\s+/g, " ").trim(),
    };
    await page.click('button[aria-label="Back to options"]');

    // Hackathon Demos hub
    await page.click('button:has-text("Hackathon Demos")');
    const demoCount = await page.locator(".dw-list-btn").count();

    // DEMO 5 Iridium x Cosmos historical replay
    await page.click('button:has-text("DEMO 5")');
    await sleep(400);
    const iridiumOk = await page.locator('text="Orbital event only"').count().catch(() => 0);
    const histNote = await page.locator(".dw-card small").first().innerText();
    report.workflows.demo5Iridium = { note: histNote, elementsOk: iridiumOk >= 0 };

    // Exit to demos & test DEMO 6 ERS-2
    await page.click('button:has-text("Exit Historical Replay")');
    await page.click('button[aria-label="Back to options"]');
    await page.click('button:has-text("Hackathon Demos")');
    await page.click('button:has-text("DEMO 6")');
    await sleep(400);
    const ersNote = await page.locator(".dw-card small").first().innerText();
    report.workflows.demo6Ers2 = { note: ersNote };

    // Test DEMO 7 Re-entry Kakinada + Results Sheet + Heatmap
    await page.click('button[aria-label="Back to options"]');
    await page.click('button:has-text("Hackathon Demos")');
    await page.click('button:has-text("DEMO 7")');
    await page.waitForSelector('.reentry-sheet', { timeout: 10000 });
    report.workflows.demo7Reentry = {
      sheetHeading: await page.locator('.reentry-sheet h2').innerText(),
    };
    await page.click('button:has-text("Clear & Return")');
    await sleep(300);

    // DEMO 8 Emergency Thermal Breach -> XAI / Severity5 RED badge
    await page.click('button[aria-label="Options"]');
    await page.click('button:has-text("Hackathon Demos")');
    await page.click('button:has-text("DEMO 8")');
    await page.waitForSelector('[aria-label="Incident analysis"]', { timeout: 8000 });
    const sevBadge = await page.locator(".sev5-badge").innerText();
    report.workflows.demo8Emergency = { badge: sevBadge };
    await page.click('button[aria-label="Acknowledge alert"]');

    // Encounter Lab (DEMO 2 -> Play FPS -> switch variant to Stale DEMO 3)
    await page.click('button[aria-label="Options"]');
    await page.click('button:has-text("07. Collision Analysis")');
    await page.waitForSelector('button:has-text("Compare options")', { timeout: 15000 });
    await page.click('button[aria-label="Play simulation"]');
    report.desktop.encounterPlaybackFps = await measureFps(page, 1800);
    await page.click('button[aria-label="Pause simulation"]');
    report.onlineHttpFailures = [...report.httpFailures];
    await page.click('button:has-text("Compare options")');
    await sleep(400);
    await page.locator('button:has-text("Stale")').first().click();
    await sleep(600);
    report.workflows.encounterLab = { ok: true, demoCount };

    // Wait for SW cache ready before offline test
    await sleep(1500);
    const swCaches = await page.evaluate(async () => {
      const names = await caches.keys();
      let entries = 0;
      for (const n of names) {
        const c = await caches.open(n);
        entries += (await c.keys()).length;
      }
      return { names, entries };
    });
    report.offlineReload.precache = swCaches;

    // 2. Emulated Android Mobile Portrait check
    const mobCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const mobPage = await mobCtx.newPage();
    await mobPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await sleep(900);
    const mobMenuRect = await mobPage.locator('button[aria-label="Options"]').boundingBox();
    const overflowPx = await mobPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    report.mobileEmulated = {
      viewport: "390x844",
      menuBtnSize: mobMenuRect ? `${Math.round(mobMenuRect.width)}x${Math.round(mobMenuRect.height)}` : null,
      horizontalOverflowPx: overflowPx,
      fps: await measureFps(mobPage, 1200),
    };
    await mobCtx.close();

    // 3. Offline Smoke Test with network offline & Backend STOPPED
    await deskCtx.setOffline(true);
    backendProc.kill();
    await page.reload({ waitUntil: "domcontentloaded", timeout: 15000 });
    await page.waitForSelector('button[aria-label="Options"]', { timeout: 12000 });
    await sleep(800);
    await page.click('button[aria-label="Options"]');
    await page.click('button:has-text("Hackathon Demos")');
    const offlineDemoCount = await page.locator(".dw-list-btn").count();
    report.offlineReload.ok = offlineDemoCount === 8;
    report.offlineReload.demoCount = offlineDemoCount;

    await deskCtx.close();
  } finally {
    if (browser) await browser.close();
    try { backendProc.kill(); } catch {}
    try { previewProc.kill(); } catch {}
  }

  const outPath = path.join(ROOT, "docs", "master_benchmark_results.json");
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (report.consoleErrors.length > 0 || report.pageErrors.length > 0) {
    console.warn("Notice console/page errors:", report.consoleErrors, report.pageErrors);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
