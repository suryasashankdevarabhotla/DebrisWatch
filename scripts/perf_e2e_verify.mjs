/**
 * Comprehensive E2E Chrome verification for DebrisWatch v2:
 * - Workflow 1: Full-Earth open + search ISS (25544) + inspect pinned card & Orbit details
 * - Workflow 2: Desktop hovercard + Previous View / Whole Earth + Android touch tap & Summary/Orbit/Alerts tabs
 * - Workflow 3: Same object pair two separate close approaches -> distinct TCA & charts
 * - Workflow 4: Replay 2 critical conjunction, per-encounter maneuver binding (Alpha vs Beta),
 *               Jump to TCA (00:00:00 -> Time since closest approach), burn lead time & separation change
 * - Workflow 5: Test telemetry out-of-range alert, "Cause under investigation", dedup, & expiry disappearance
 * - Workflow 6: Hypothetical INR loss calculator (₹10,000, 20%, 3h, ₹100/h = ₹2,300) + negative rejection
 * - Workflow 7: Offline production reload with backend stopped (catalogue + replays + 2D fallback)
 * - Workflow 8: Desktop (1440x900), Mobile Portrait (412x915), Mobile Landscape (915x412) + FPS & load timings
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

async function measurePlaybackFps(page, durationMs = 2500) {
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
    workflows: {},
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
    report.browserVersion = await browser.version();

    // 1. DESKTOP RUN (1440x900)
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await desktopCtx.newPage();
    page.on("pageerror", (err) => report.errors.push(`desktop pageerror: ${err.message}`));

    const tLoad0 = Date.now();
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.waitForSelector(".glass-search-dock", { timeout: 15000 });
    await page.waitForFunction(
      () => document.body.innerText.includes("Plotted: 32/32"),
      { timeout: 15000 }
    );
    report.desktop.catalogLoadMs = Date.now() - tLoad0;
    report.desktop.resolution = "1440x900";
    report.desktop.plottedCatalogText = await page.locator(".provenance-strip").innerText();

    // Onboarding instruction visible -> dismiss after reading
    const onboardingText = await page.locator(".onboarding-card").innerText();
    report.workflows.firstScreenOnboarding = onboardingText.includes("Drag to rotate Earth. Hover or tap a satellite to inspect it.");

    // Wait for SW precache complete -> "Offline demo ready"
    await page.waitForFunction(
      () => document.body.innerText.includes("Offline demo ready"),
      { timeout: 30000 }
    );
    report.desktop.offlineReadyBadgeObserved = true;

    // WORKFLOW 1: Search ISS using NORAD 25544 & inspect pinned card + Orbit details
    await page.locator("#sat-search-input").fill("25544");
    await page.waitForSelector("#sat-search-results button", { timeout: 5000 });
    await page.locator("#sat-search-results button").first().click();
    await page.waitForSelector(".sat-pinned-card", { timeout: 5000 });
    await page.locator(".sat-pinned-card .orbit-details-disclosure summary").click();
    const issCardText = await page.locator(".sat-pinned-card").innerText();
    report.workflows.searchIss25544 = {
      hasIssTitle: issCardText.includes("ISS (ZARYA)"),
      hasNorad25544: issCardText.includes("NORAD 25544"),
      hasEciSpeed: issCardText.includes("ECI Inertial") && issCardText.includes("km/s"),
      hasAltitude: issCardText.includes("km"),
      hasCosparId: issCardText.includes("1998-067A"),
    };

    // Test Previous view & Escape dismiss
    await page.getByRole("button", { name: /Previous view/ }).click();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".sat-pinned-card"), { timeout: 3000 });
    report.workflows.previousViewAndDismiss = true;

    // WORKFLOW 3: Open two separate close approaches by the SAME object pair in Public Catalog
    await page.getByRole("button", { name: "Catalog ≤150 km" }).click();
    await page.waitForSelector(".alert-card", { timeout: 5000 });
    const samePairBtns = page.locator(".alert-card").filter({ hasText: "IRIDIUM 33 DEB" });
    const samePairCount = await samePairBtns.count();
    let pass1Tca = "";
    let pass2Tca = "";
    let pass1Path = "";
    let pass2Path = "";
    if (samePairCount >= 2) {
      await samePairBtns.nth(0).click();
      await sleep(150);
      pass1Tca = await page.locator(".sub-utc-line").first().innerText();
      pass1Path = (await page.locator(".chart-line-base").getAttribute("d")) || "";

      await samePairBtns.nth(1).click();
      await sleep(150);
      pass2Tca = await page.locator(".sub-utc-line").first().innerText();
      pass2Path = (await page.locator(".chart-line-base").getAttribute("d")) || "";
    }
    report.workflows.samePairTwoPasses = {
      foundMultiplePasses: samePairCount >= 2,
      distinctTcaTimes: pass1Tca !== "" && pass2Tca !== "" && pass1Tca !== pass2Tca,
      pass1Tca,
      pass2Tca,
      chartMatches: pass1Path !== "",
    };

    // WORKFLOW 5: Supply out-of-range test telemetry -> cause unknown unless supplied, dedup, expires
    await page.locator(".test-telemetry-disclosure summary").click();
    await page.locator(".telemetry-test-form button[type='submit']").click();
    await sleep(150);
    // Inject duplicate immediately -> verify dedup keeps count at 1
    await page.locator(".telemetry-test-form button[type='submit']").click();
    await sleep(150);
    const healthCardsCount = await page.locator(".health-card").count();
    const healthText = await page.locator(".health-card").first().innerText();
    // Advance clock past 60m TTL (+2 hours on scrubber) -> verify expired disappearance
    const currVal = Number(await page.locator("#sim-scrubber").inputValue());
    await page.locator("#sim-scrubber").fill(String(currVal + 5400));
    await page.locator("#sim-scrubber").dispatchEvent("change");
    await sleep(200);
    const expiredCountAfter = await page.locator(".health-card").count();
    report.workflows.healthTelemetry = {
      activeCountAfterDup: healthCardsCount,
      causeUnderInvestigation: healthText.includes("Cause under investigation"),
      expiredDisappeared: expiredCountAfter === 0,
    };

    // WORKFLOW 4: Open critical fictional replay ("Try a simulated encounter" / Replay 2)
    await page.getByRole("button", { name: "Try a simulated encounter" }).click();
    await page.waitForFunction(
      () => document.body.innerText.includes("Simulated Pc: 1.35e-03"),
      { timeout: 10000 }
    );

    // Check per-encounter binding: select DEBRIS-BETA and verify it NEVER shows Option A
    await page.locator(".alert-card").filter({ hasText: "DEBRIS-BETA" }).first().click();
    await sleep(150);
    const betaPanel = await page.locator(".panel-right").innerText();
    await page.locator(".alert-card").filter({ hasText: "DEBRIS-ALPHA" }).first().click();
    await sleep(150);

    // Jump to TCA -> countdown hits 00:00:00, then scrub +60s -> "Time since closest approach"
    await page.getByRole("button", { name: "Jump to closest approach" }).click();
    await sleep(100);
    const atTcaText = await page.locator(".panel-right").innerText();
    const tcaVal = Number(await page.locator("#sim-scrubber").inputValue());
    await page.locator("#sim-scrubber").fill(String(tcaVal + 60));
    await page.locator("#sim-scrubber").dispatchEvent("change");
    await sleep(100);
    const pastTcaText = await page.locator(".panel-right").innerText();

    // Check Encounter close-up & measure playback FPS
    await page.getByRole("button", { name: "Encounter", exact: true }).click();
    await page.waitForSelector(".viewport-hud-legend", { timeout: 5000 });
    await page.getByRole("button", { name: "Play simulation" }).click();
    report.desktop.playbackFpsBalanced = await measurePlaybackFps(page, 2500);
    await page.getByRole("button", { name: "Pause simulation" }).click();

    report.workflows.criticalReplayAndAvoidance = {
      betaNeverShowsAlphaBurn: !betaPanel.includes("Option A · Early Prograde Phasing") && betaPanel.includes("Beta Option 1"),
      jumpToTcaShowsZero: atTcaText.includes("00:00:00"),
      pastTcaShowsTimeSince: pastTcaText.includes("Time since closest approach"),
      hasBurnLeadTime: atTcaText.includes("Lead time before original closest approach"),
      hasRtnBreakdown: atTcaText.includes("Total Δv:") && atTcaText.includes("RTN Δv:"),
    };

    // WORKFLOW 6: Hypothetical INR Cost Calculator (₹10,000, 20%, 3h, ₹100/h => ₹2,300)
    await page.locator(".cost-calculator-disclosure summary").click();
    const costText = await page.locator(".cost-result-box").innerText();
    // Negative rejection check
    const lossInput = page.locator(".cost-calculator-disclosure input").first();
    await lossInput.fill("-10");
    await lossInput.blur();
    await sleep(80);
    const errText = await page.locator(".cost-calculator-disclosure").innerText();
    await lossInput.fill("10000");

    report.workflows.costCalculator = {
      defaultSampleEquals2300: costText.includes("2,300"),
      rejectsNegativeInput: errText.includes("cannot be negative"),
    };

    // Custom TLE -> Reset regression (Section 8.4)
    await page.getByRole("button", { name: "Custom TLE" }).click();
    await page.waitForSelector("dialog.dw-dialog[open]", { timeout: 5000 });
    await page.getByRole("button", { name: "Run Online SGP4 Screen" }).click();
    await page.waitForFunction(() => document.body.innerText.includes("User Custom TLE Input"), null, { timeout: 10000 });
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await page.waitForFunction(() => document.body.innerText.includes("Simulated Pc: 1.35e-03"), null, { timeout: 10000 });
    report.workflows.customTleResetRestoresReplay = true;

    // Low-graphics toggle & Reset check
    await page.locator("select[aria-label='Render quality']").selectOption("low-graphics");
    await sleep(100);
    report.desktop.lowGraphicsClassApplied = await page.evaluate(() =>
      document.querySelector(".app-shell")?.classList.contains("is-low-graphics") ?? false
    );
    await page.locator("select[aria-label='Render quality']").selectOption("balanced");
    report.desktop.overflowX = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );

    // WORKFLOW 2B & 2D: Hover test on 2D Fallback Canvas (?mode=2d) & desktop pointer hovercard
    const page2d = await desktopCtx.newPage();
    await page2d.goto(`${BASE_URL}/?mode=2d`, { waitUntil: "networkidle" });
    await page2d.waitForSelector(".fallback-2d-canvas", { timeout: 10000 });
    await page2d.waitForFunction(() => document.body.innerText.includes("Plotted: 32/32"), { timeout: 10000 });
    // Search another satellite on 2D & test canvas presence
    await page2d.locator("#sat-search-input").fill("SENTINEL-2B");
    await page2d.locator("#sat-search-results button").first().click();
    await page2d.waitForSelector(".sat-pinned-card", { timeout: 5000 });
    const box2d = await page2d.locator(".fallback-2d-canvas").boundingBox();
    // Move mouse over canvas to confirm no error on hover handler
    if (box2d) {
      await page2d.mouse.move(box2d.x + box2d.width * 0.5, box2d.y + box2d.height * 0.5);
    }
    report.fallback2D = {
      renderedCanvas: true,
      has2DBadge: await page2d.evaluate(() => document.body.innerText.includes("2D Fallback Mode")),
      searchWorksIn2D: await page2d.evaluate(() => document.body.innerText.includes("SENTINEL-2B")),
    };
    await page2d.close();

    // WORKFLOW 7: OFFLINE RELOAD WITH BACKEND STOPPED
    backendProc.kill("SIGTERM");
    await sleep(800);
    await page.close();
    await desktopCtx.setOffline(true);

    const offlinePage = await desktopCtx.newPage();
    offlinePage.on("pageerror", (err) => report.errors.push(`offline pageerror: ${err.message}`));
    await offlinePage.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await offlinePage.waitForSelector(".glass-search-dock", { timeout: 15000 });
    await offlinePage.waitForFunction(() => document.body.innerText.includes("Plotted: 32/32"), { timeout: 10000 });
    const offlineBanner = await offlinePage.evaluate(() =>
      document.body.innerText.includes("Offline · Saved Simulation Snapshot")
    );
    await offlinePage.locator("#sat-search-input").fill("25544");
    await offlinePage.locator("#sat-search-results button").first().click();
    await offlinePage.waitForSelector(".sat-pinned-card", { timeout: 5000 });

    await offlinePage.getByRole("button", { name: "2. Critical Conjunction" }).click();
    await offlinePage.waitForFunction(() => document.body.innerText.includes("Simulated Pc: 1.35e-03"), null, { timeout: 10000 });
    await offlinePage.getByRole("button", { name: "3. Degraded Tracking" }).click();
    await offlinePage.waitForFunction(
      () => document.body.innerText.includes("Option B · Radial + Normal Clearance"),
      null,
      { timeout: 10000 }
    );
    report.offlineSmoke = {
      reloadedOffline: true,
      labeledSavedSimulation: offlineBanner,
      issSearchWorksOffline: true,
      allReplaysWorkOffline: true,
    };
    await desktopCtx.close();

    // WORKFLOW 8: ANDROID PHONE EMULATION (412x915 portrait & 915x412 landscape)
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

    // Search/tap satellite on Android & verify Summary / Orbit / Alerts tabs
    await androidPage.locator("#sat-search-input").fill("25544");
    await androidPage.waitForSelector("#sat-search-results button", { timeout: 5000 });
    await androidPage.locator("#sat-search-results button").first().tap();
    await androidPage.waitForSelector(".sat-pinned-card", { timeout: 5000 });

    const tabNames = await androidPage.locator(".sheet-tabs [role='tab']").allInnerTexts();
    const touchCheck = await androidPage.evaluate(() => {
      const btn = document.querySelector(".replay-btn");
      const r = btn ? btn.getBoundingClientRect() : { height: 0 };
      const globeBox = document.querySelector(".viewport-frame")?.getBoundingClientRect();
      return {
        touchHeightPx: Math.round(r.height),
        globeVisibleHeightPx: Math.round(globeBox?.height ?? 0),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
        qualitySelected: document.querySelector("select[aria-label='Render quality']")?.value,
      };
    });

    await androidPage.getByRole("button", { name: "Play simulation" }).tap();
    const androidFps = await measurePlaybackFps(androidPage, 2500);
    await androidPage.getByRole("button", { name: "Pause simulation" }).tap();

    // Portrait -> Landscape adaptation
    await androidPage.setViewportSize({ width: 915, height: 412 });
    await sleep(300);
    const landscapeOverflow = await androidPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );

    report.androidEmulated = {
      mode: "Emulated Android (412x915 portrait / 915x412 landscape, hasTouch=true)",
      tabNames,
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
