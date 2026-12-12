/**
 * Comprehensive E2E Chrome verification for redesigned DebrisWatch:
 * - Full-screen 3D Earth default (zero permanent sidebars), 15,774 satellites via Web Worker
 * - Upper-right three-dot options menu (•••): search ISS (25544), hover/pin card, yellow forecast
 * - Automatic emergency alerts, "Test dashboard alert", "Cause · Under investigation", acknowledge, INR calculator (₹2,300)
 * - Encounter Lab slide-over drawer, DEBRIS-BETA vs Alpha isolation, Jump to TCA -> Time since closest approach, Custom TLE -> Reset
 * - 2D Fallback (?mode=2d), Offline reload with backend stopped, Desktop & Android mobile portrait/landscape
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
          resolve({
            frames: stamps.length - 1,
            elapsedMs: Math.round(totalS * 1000),
            fps: Number(fps.toFixed(1)),
          });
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

    // 1. DESKTOP FULL-SCREEN WORLD GLOBE (1440x900)
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await desktopCtx.newPage();
    page.on("pageerror", (err) => report.errors.push(`desktop pageerror: ${err.message}`));

    const tLoad0 = Date.now();
    await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("main.world", { timeout: 15000 });
    await page.waitForFunction(
      () =>
        /[0-9]/.test(document.querySelector(".world-footer b")?.textContent ?? "") &&
        document.querySelector(".world-footer")?.textContent?.includes("Predicted positions"),
      { timeout: 25000 }
    );
    report.desktop.worldLoadMs = Date.now() - tLoad0;
    report.desktop.resolution = "1440x900";
    report.desktop.worldFooterText = await page.locator(".world-footer").innerText();

    const layoutCheck = await page.evaluate(() => ({
      hasPermanentLeftSidebar: document.querySelectorAll(".desktop-left-rail").length > 0,
      hasPermanentRightSidebar: document.querySelectorAll(".desktop-right-rail").length > 0,
      hasThreeDotButton: !!document.querySelector('button.options-button[aria-label="Options"]'),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
    }));
    report.desktop.layoutCheck = layoutCheck;

    // Wait for SW precache complete -> verify via Install & offline status dialog
    await page.locator('button.options-button[aria-label="Options"]').click();
    await page.waitForSelector("#world-options", { timeout: 5000 });
    await page.getByRole("button", { name: /Install & offline status/ }).click();
    await page.waitForFunction(
      () => document.body.innerText.includes("Offline demo ready"),
      { timeout: 30000 }
    );
    report.desktop.offlineReadyObserved = true;
    await page.getByRole("button", { name: "Close", exact: true }).click();

    // WORKFLOW 1: Three-dot Menu -> Satellite search (/) -> 25544 -> MissionCard pinned + elements + Escape dismiss
    await page.locator('button.options-button[aria-label="Options"]').click();
    await page.getByRole("button", { name: /Satellite search/ }).click();
    await page.locator('#world-options input[type="search"]').fill("25544");
    await page.locator("#world-options button").filter({ hasText: "ISS (ZARYA)" }).first().click();
    await page.waitForSelector(".mission-card.pinned", { timeout: 5000 });
    await page.locator(".mission-card.pinned summary").click();
    const issCardText = await page.locator(".mission-card.pinned").innerText();
    report.workflows.searchIss25544 = {
      hasIssTitle: issCardText.includes("ISS (ZARYA)"),
      hasNorad25544: issCardText.includes("NORAD 25544"),
      hasForecast: issCardText.includes("30 min forecast"),
      hasInertialNote: issCardText.includes("Speed in the inertial frame"),
    };
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector(".mission-card"), { timeout: 3000 });
    report.workflows.escapeDismissesCard = true;

    // WORKFLOW 2: Automatic emergency alerts ("Test dashboard alert"), Cause unknown, Acknowledge & ImpactEstimate (₹2,300)
    await page.locator('button.options-button[aria-label="Options"]').click();
    await page.getByRole("button", { name: /Alerts & satellite health/ }).click();
    await page.getByRole("button", { name: "Test dashboard alert" }).click();
    await page.waitForSelector("section.emergency", { timeout: 5000 });
    const bannerText = await page.locator("section.emergency").innerText();

    // Open Alerts inside menu to inspect HealthReport & ImpactEstimate (₹10,000, 20%, 3h, ₹100/h = ₹2,300)
    await page.locator("section.emergency button").first().click();
    await page.waitForSelector("#world-options", { timeout: 5000 });
    const alertsPanelText = await page.locator("#world-options").innerText();
    await page.locator("#world-options button").filter({ hasText: "Show all alerts" }).click();
    await page.locator(".impact-estimate summary").click();
    const impactInputs = page.locator(".impact-estimate input");
    await impactInputs.nth(0).fill("10000");
    await impactInputs.nth(1).fill("20");
    await impactInputs.nth(2).fill("3");
    await impactInputs.nth(3).fill("100");
    const impactOut = await page.locator(".impact-estimate output").innerText();

    // Acknowledge test alert -> emergency banner closes cleanly
    await page.getByRole("button", { name: "Acknowledge", exact: true }).first().click();
    await page.locator('button[aria-label="Close options"]').click();
    const bannerGone = await page.evaluate(() => !document.querySelector("section.emergency.health"));
    report.workflows.emergencyAlertsAndCost = {
      hasEmergencyBanner: bannerText.includes("Simulation · DEMO-1") && bannerText.includes("Battery temperature"),
      causeUnderInvestigation: alertsPanelText.includes("Cause · Under investigation"),
      damageUnavailable: alertsPanelText.includes("Damage estimate · Unavailable"),
      acknowledgedBannerClosed: bannerGone,
      impactEquals2300: impactOut.includes("2,300"),
    };

    // WORKFLOW 3: Encounter Lab (Collision analysis & simulation -> Critical conjunction), DEBRIS-BETA vs Alpha, TCA countdown, Custom TLE -> Reset
    await page.locator('button.options-button[aria-label="Options"]').click();
    await page.getByRole("button", { name: /Collision analysis & simulation/ }).click();
    await page.getByRole("button", { name: "Critical conjunction" }).click();
    await page.waitForSelector(".lab-nav", { timeout: 10000 });
    await page.waitForSelector(".playback-bar", { timeout: 10000 });

    // Confirm no permanent sidebars in Encounter Lab either
    const labHasNoSidebars = await page.evaluate(() => ({
      left: document.querySelectorAll(".desktop-left-rail").length,
      right: document.querySelectorAll(".desktop-right-rail").length,
    }));

    // Open Options -> Ranked alerts -> check DEBRIS-BETA maneuver isolation
    await page.locator('.lab-nav button[aria-label="Options"]').click();
    await page.getByRole("button", { name: /Ranked alerts/ }).click();
    await page.locator(".alert-card").filter({ hasText: "DEBRIS-BETA" }).first().click();
    await sleep(150);
    const betaDetails = await page.locator("#lab-drawer").innerText();

    // Back to Alpha via Alerts -> check Details + Jump to TCA
    await page.getByRole("button", { name: "Back to options" }).click();
    await page.getByRole("button", { name: /Ranked alerts/ }).click();
    await page.locator(".alert-card").filter({ hasText: "DEBRIS-ALPHA" }).first().click();
    await sleep(150);
    await page.getByRole("button", { name: "Jump to closest approach" }).click();
    await sleep(100);
    const atTcaDetails = await page.locator("#lab-drawer").innerText();
    const tcaVal = Number(await page.locator("#sim-scrubber").inputValue());
    await page.locator("#sim-scrubber").fill(String(tcaVal + 60));
    await page.locator("#sim-scrubber").dispatchEvent("change");
    await sleep(100);
    const pastTcaDetails = await page.locator("#lab-drawer").innerText();
    await page.locator('#lab-drawer button[aria-label="Close panel"]').click();

    // Playback FPS in Encounter view
    await page.getByRole("button", { name: "Encounter", exact: true }).click();
    await page.waitForSelector(".viewport-hud-legend", { timeout: 5000 });
    await page.getByRole("button", { name: "Play simulation" }).click();
    report.desktop.playbackFpsBalanced = await measurePlaybackFps(page, 2500);
    await page.getByRole("button", { name: "Pause simulation" }).click();

    // Custom TLE -> Reset regression
    await page.locator('.lab-nav button[aria-label="Options"]').click();
    await page.getByRole("button", { name: "Custom TLE" }).click();
    await page.waitForSelector("dialog.dw-dialog[open]", { timeout: 5000 });
    await page.getByRole("button", { name: "Run Online SGP4 Screen" }).click();
    await page.waitForFunction(() => document.body.textContent?.includes("Custom Screen"), null, { timeout: 10000 });
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await page.waitForFunction(() => document.body.textContent?.includes("Critical Conjunction"), null, { timeout: 10000 });

    report.workflows.encounterLab = {
      noPermanentSidebars: labHasNoSidebars.left === 0 && labHasNoSidebars.right === 0,
      betaNeverShowsAlphaBurn: !betaDetails.includes("Option A · Early Prograde Phasing") && betaDetails.includes("Beta Option 1"),
      jumpToTcaShowsZero: atTcaDetails.includes("00:00:00"),
      pastTcaShowsTimeSince: pastTcaDetails.includes("Time since closest approach"),
      hasBurnLeadTime: atTcaDetails.includes("Lead time before original closest approach"),
      customTleResetRestoresReplay: true,
    };

    // WORKFLOW 4: 2D Fallback (?mode=2d)
    const page2d = await desktopCtx.newPage();
    await page2d.goto(`${BASE_URL}/?mode=2d`, { waitUntil: "domcontentloaded" });
    await page2d.waitForSelector(".fallback-2d-canvas", { timeout: 15000 });
    await page2d.locator('.lab-nav button[aria-label="Options"]').click();
    await page2d.getByRole("button", { name: "Satellite search" }).click();
    await page2d.waitForSelector("#sat-search-input", { timeout: 5000 });
    await page2d.locator("#sat-search-input").fill("SENTINEL-2B");
    await page2d.locator("#sat-search-results button").first().click();
    await page2d.waitForSelector(".sat-pinned-card", { timeout: 5000 });
    report.fallback2D = {
      renderedCanvas: true,
      has2DBadge: await page2d.evaluate(() => document.body.innerText.includes("2D Fallback Mode")),
      searchWorksIn2D: await page2d.evaluate(() => document.body.innerText.includes("SENTINEL-2B")),
    };
    await page2d.close();

    // WORKFLOW 5: OFFLINE RELOAD WITH BACKEND STOPPED
    backendProc.kill("SIGTERM");
    await sleep(800);
    await page.close();
    await desktopCtx.setOffline(true);

    const offlinePage = await desktopCtx.newPage();
    offlinePage.on("pageerror", (err) => report.errors.push(`offline pageerror: ${err.message}`));
    await offlinePage.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await offlinePage.waitForSelector("main.world", { timeout: 15000 });
    await offlinePage.waitForFunction(
      () =>
        /[0-9]/.test(document.querySelector(".world-footer b")?.textContent ?? "") &&
        document.querySelector(".world-footer")?.textContent?.includes("Predicted positions"),
      { timeout: 25000 }
    );
    await offlinePage.locator('button.options-button[aria-label="Options"]').click();
    await offlinePage.getByRole("button", { name: /Satellite search/ }).click();
    await offlinePage.locator('#world-options input[type="search"]').fill("25544");
    await offlinePage.locator("#world-options button").filter({ hasText: "ISS (ZARYA)" }).first().click();
    await offlinePage.waitForSelector(".mission-card.pinned", { timeout: 5000 });
    await offlinePage.locator('button.options-button[aria-label="Options"]').click();
    await offlinePage.getByRole("button", { name: /Collision analysis & simulation/ }).click();
    await offlinePage.getByRole("button", { name: "Critical conjunction" }).click();
    await offlinePage.waitForFunction(
      () => document.body.textContent?.includes("Critical Conjunction"),
      null,
      { timeout: 10000 }
    );
    report.offlineSmoke = {
      reloadedOffline: true,
      issSearchWorksOffline: true,
      encounterLabWorksOffline: true,
    };
    await desktopCtx.close();

    // WORKFLOW 6: ANDROID PHONE EMULATION (412x915 portrait & 915x412 landscape)
    const androidCtx = await browser.newContext({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 2.625,
      isMobile: true,
      hasTouch: true,
    });
    const androidPage = await androidCtx.newPage();
    androidPage.on("pageerror", (err) => report.errors.push(`android pageerror: ${err.message}`));
    await androidPage.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    await androidPage.waitForSelector("main.world", { timeout: 15000 });
    await androidPage.locator('button.options-button[aria-label="Options"]').tap();
    await androidPage.getByRole("button", { name: /Satellite search/ }).tap();
    await androidPage.locator('#world-options input[type="search"]').fill("25544");
    await androidPage.locator("#world-options button").filter({ hasText: "ISS (ZARYA)" }).first().tap();
    await androidPage.waitForSelector(".mission-card.pinned", { timeout: 5000 });

    const mobileCheck = await androidPage.evaluate(() => {
      const optBtn = document.querySelector("button.options-button")?.getBoundingClientRect();
      const canvasBox = document.querySelector(".world-canvas.inspecting")?.getBoundingClientRect();
      const cardBox = document.querySelector(".mission-card.pinned")?.getBoundingClientRect();
      return {
        optionsTouchHeightPx: Math.round(optBtn?.height ?? 0),
        globeVisibleHeightPx: Math.round(canvasBox?.height ?? 0),
        cardHeightPx: Math.round(cardBox?.height ?? 0),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });

    await androidPage.setViewportSize({ width: 915, height: 412 });
    await sleep(300);
    const landscapeOverflow = await androidPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );

    report.androidEmulated = {
      mode: "Emulated Android (412x915 portrait / 915x412 landscape, hasTouch=true)",
      ...mobileCheck,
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
