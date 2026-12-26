/**
 * Client for DebrisWatch AI supporting SSE streaming, abort/cancellation, status detection,
 * and a rich deterministic offline Local Assistant fallback when FastAPI/network is unavailable.
 */
import type {
  AIChatResponse,
  AIClientCommand,
  AIConversationTurn,
  AIEmergencyInvestigation,
  AISelectedSatelliteContext,
  AIStatusInfo,
  AIUploadedAttachment,
  SupportedLanguage,
} from "../types/ai";
import { apiUrl } from "./apiConfig";
import type { Satellite } from "./world";

export async function fetchAIStatus(): Promise<AIStatusInfo> {
  try {
    const res = await fetch(apiUrl("/api/v1/ai/status"));
    if (res.ok) return (await res.json()) as AIStatusInfo;
  } catch {
    // offline
  }
  return {
    status: "offline",
    label: "Offline Mode · Local Rules",
    provider: "browser-offline-fallback",
    model: "debriswatch-offline-planner-v1",
    vision_available: false,
    vision_mode: "Offline file check only",
    voice_provider: "browser-web-speech",
    api_key_configured: false,
  };
}

export async function fetchEmergencyInvestigation(
  scenarioMode: "collision_critical" | "battery_thermal",
  includeDegradedTracking = false
): Promise<AIEmergencyInvestigation | null> {
  try {
    const res = await fetch(apiUrl("/api/v1/ai/investigate-emergency"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario_mode: scenarioMode,
        include_degraded_tracking: includeDegradedTracking,
      }),
    });
    if (res.ok) return (await res.json()) as AIEmergencyInvestigation;
  } catch {
    // fallback handled below
  }
  const nowIso = new Date().toISOString();
  if (scenarioMode === "battery_thermal") {
    return {
      investigation_id: "offline-batt-01",
      is_simulation: true,
      severity: "PURPLE",
      severity_label: "PURPLE · Simulation (Offline Exercise)",
      satellite_name: "DW-SIM-SAT-07 (Exercise)",
      norad_id: 99007,
      emergency_type: "Battery Thermal Anomaly (Simulated)",
      timestamp_utc: nowIso,
      headline: "DW-SIM-SAT-07: Battery cell temp reached 56.4 °C vs [5.0, 38.0] °C band.",
      answers_15: [
        { q: "1. What happened?", a: "Simulated battery cell temperature rose above 38 °C upper limit to 56.4 °C." },
        { q: "5. Possible root causes?", a: "Cause under investigation (requires operator telemetry)." },
        { q: "8. Confirmed damage?", a: "None confirmed (simulated exercise)." },
        { q: "10. Financial impact?", a: "Unavailable automatically — use explicit INR estimator." },
        { q: "13. Best simulated option?", a: "Non-Essential Load Shedding (-35% Duty Cycle)." },
      ],
      affected_parameters: [
        { parameter: "Battery Pack Cell Temp", expected: "5.0–38.0 °C", observed: "56.4 °C", status: "CRITICAL" },
      ],
      recovery_comparison: [
        { label: "No intervention", residual_risk: "High", recovery_min: null },
        { label: "Load Shedding (-35%)", residual_risk: "Low", recovery_min: 4.2, recommended: true },
        { label: "Safe-Mode Hold", residual_risk: "Minimal", recovery_min: 3.1 },
      ],
      recommended_option: "Non-Essential Load Shedding (-35% Duty Cycle)",
      remaining_uncertainty: "Offline simulated exercise — no live telemetry connected.",
      sources: ["DebrisWatch Offline Simulation Fixture"],
      provenance: "simulated",
    };
  }
  return {
    investigation_id: includeDegradedTracking ? "offline-conj-stale" : "offline-conj-nom",
    is_simulation: true,
    severity: includeDegradedTracking ? "ORANGE" : "RED",
    severity_label: includeDegradedTracking ? "ORANGE · Uncertain Review (Stale)" : "RED · Critical Fictional Conjunction",
    satellite_name: "CIVSAT-1",
    emergency_type: "Predicted High-Risk Orbital Conjunction (Simulated)",
    timestamp_utc: nowIso,
    headline: includeDegradedTracking
      ? "CIVSAT-1 vs DEBRIS-ALPHA (STALE): Probability dilution widens covariance; Option B promoted."
      : "CIVSAT-1 vs DEBRIS-ALPHA (NOMINAL): 0.096 km min sep · Simulated Pc 1.35e-03.",
    answers_15: [
      { q: "1. What happened?", a: "Fictional high-risk conjunction between CIVSAT-1 and DEBRIS-ALPHA." },
      { q: "3. Detection method?", a: "Equal-UTC coarse screening + chord guard + Brent TCA + B-plane Pc." },
      { q: "8. Confirmed damage?", a: "None — predictive simulation before TCA." },
      { q: "13. Best simulated option?", a: includeDegradedTracking ? "Option B · Radial + Normal (0.922 m/s)" : "Option A · Early Prograde (0.36 m/s)" },
    ],
    affected_parameters: [
      { parameter: "Min Separation", expected: ">= 1.50 km", observed: includeDegradedTracking ? "1.567 km" : "0.096 km", status: "CRITICAL" },
      { parameter: "Collision Probability", expected: "<= 1.0e-4", observed: includeDegradedTracking ? "Simulated Pc 1.97e-05" : "Simulated Pc 1.35e-03", status: "CRITICAL" },
    ],
    recovery_comparison: [],
    recommended_option: includeDegradedTracking ? "Option B · Radial + Normal (0.922 m/s)" : "Option A · Early Prograde (0.36 m/s)",
    remaining_uncertainty: "Offline saved simulation snapshot.",
    sources: ["DebrisWatch offline-bundle.v1.json"],
    provenance: "simulated",
  };
}

function runOfflineFallback(
  message: string,
  language: SupportedLanguage,
  selectedSat: AISelectedSatelliteContext | null,
  catalogRows: Satellite[]
): AIChatResponse {
  const low = message.toLowerCase();
  const now = new Date().toISOString();
  const commands: AIClientCommand[] = [];
  let reply = "";
  let prov: AIChatResponse["provenance_tags"] = ["public_catalog"];

  const noradMatch = message.match(/\b(\d{4,6})\b/);
  if (low.includes("whole earth") || low.includes("reset view")) {
    commands.push({ command: "show_whole_earth", label: "Show Whole Earth" });
    reply = "Offline Local Rules: returned camera to whole-Earth view.";
  } else if (low.includes("point nemo")) {
    commands.push({ command: "toggle_point_nemo", params: { visible: true } });
    commands.push({ command: "fly_to_location", params: { name: "Point Nemo", lat: -48.8767, lon: -123.3933, alt_m: 2600000 } });
    reply = "Offline Local Rules: flying to Point Nemo (-48.88°, -123.39°). Geographic reference only — not a guaranteed impact site.";
  } else if (low.includes("kakinada") && (low.includes("footprint") || low.includes("re-entry") || low.includes("reentry") || low.includes("debris"))) {
    commands.push({ command: "open_reentry_kakinada", label: "Show Kakinada Footprint" });
    reply = "Offline Local Rules: opened fictional SIM-SAT-4 Kakinada re-entry footprint from bundled practice data.";
    prov = ["simulated"];
  } else if (low.includes("kakinada")) {
    commands.push({ command: "fly_to_location", params: { name: "Kakinada", lat: 16.96, lon: 82.25, alt_m: 220000 } });
    reply = "Offline Local Rules: navigated to Kakinada (16.96°, 82.25°). Live Sentinel-2 STAC imagery requires a connection; showing local base map.";
  } else if (low.includes("oil rig")) {
    commands.push({ command: "toggle_oil_rigs", params: { visible: true } });
    reply = "Offline Local Rules: enabled purple 2023 Offshore Archive markers. Live 2026 positions unavailable offline.";
    prov = ["historical"];
  } else if (low.includes("2009") || low.includes("iridium")) {
    commands.push({ command: "open_historical_iridium" });
    reply = "Offline Local Rules: opened Iridium 33 × Cosmos 2251 (10 Feb 2009) orbital collision illustration.";
    prov = ["historical"];
  } else if (low.includes("ers-2") || low.includes("ers2")) {
    commands.push({ command: "open_historical_ers2" });
    reply = "Offline Local Rules: opened ERS-2 (21 Feb 2024) historical re-entry replay (zero fabricated recovery coordinates).";
    prov = ["historical"];
  } else if (!/demo|simulat|fictional|exercise/.test(low) && /highest|collision|risk|approaching|emergency|battery|alert/.test(low)) {
    reply = "Offline. I cannot verify current risks or health. Review the dated dashboard data or explicitly request a simulation.";
    prov = ["unavailable"];
  } else if (low.includes("highest") || low.includes("collision") || low.includes("avoidance")) {
    commands.push({ command: "open_encounter_lab", params: { scenario_id: low.includes("degraded") || low.includes("stale") ? "replay-3-degraded-tracking" : "replay-2-critical-conjunction" } });
    reply = "Offline Local Rules: backend is disconnected, so I opened the cached fictional **CIVSAT-1 vs DEBRIS-ALPHA** replay from `offline-bundle.v1.json`. Public TLE Pc stays unavailable.";
    prov = ["simulated"];
  } else if (low.includes("emergency") || low.includes("battery")) {
    commands.push({ command: "open_alerts_window", params:{demo:"battery"} });
    reply = "Offline Local Rules: opened the simulated emergency investigation window (DW-SIM-SAT-07 battery thermal exercise).";
    prov = ["simulated"];
  } else if (noradMatch || low.includes("iss") || low.includes("hubble")) {
    const q = noradMatch ? noradMatch[1] : low.includes("hubble") ? "20580" : "25544";
    const found = catalogRows.find((r) => String(r.NORAD_CAT_ID) === q || r.OBJECT_NAME.toLowerCase().includes(q));
    if (found) {
      commands.push({ command: "focus_satellite", params: { norad_id: Number(found.NORAD_CAT_ID), name: found.OBJECT_NAME } });
      reply = `Offline Local Rules: located **${found.OBJECT_NAME}** (NORAD ${found.NORAD_CAT_ID}) in the cached catalogue (inclination ${Number(found.INCLINATION).toFixed(2)}°). Health is UNKNOWN offline.`;
    } else {
      reply = `Offline Local Rules: satellite '${q}' not found in loaded ${catalogRows.length.toLocaleString()}-object snapshot.`;
      prov = ["unavailable"];
    }
  } else if (selectedSat && (low.includes("this") || low.includes("mission") || low.includes("detail"))) {
    reply = `Offline Local Rules: **${selectedSat.object_name}** (NORAD ${selectedSat.norad_id ?? "N/A"}) — Alt ${selectedSat.altitude_km?.toFixed(1) ?? "—"} km, Inc ${selectedSat.inclination_deg?.toFixed(2) ?? "—"}°, Health: ${selectedSat.health_status}.`;
  } else if (low.includes("report") || low.includes("pdf")) {
    commands.push({ command: "generate_report" });
    reply = "Offline Local Rules: generating a local PDF 1.4 investigation summary report.";
    prov = ["calculated"];
  } else {
    reply =
      "Backend AI endpoint is offline — running in **Offline Mode (Local Rules)**. I can still search cached satellites (`ISS`, `25544`), navigate (`Point Nemo`, `Kakinada`), open **DEMO 2 / DEMO 3 / DEMO 7 / DEMO 8**, or export reports.";
    prov = ["unavailable"];
  }

  return {
    status: "offline",
    status_label: "Offline Mode · Local Rules",
    language,
    reply,
    technical_explanation: "No backend connection or external LLM active; deterministic client-side rules executed locally.",
    provenance_tags: prov,
    confidence_note: "Offline deterministic fallback (no fabricated AI answers)",
    sources: ["Local Browser Catalogue & Cached Offline Bundles"],
    timestamp_utc: now,
    tools_executed: [],
    blocks: [],
    commands,
    actions: commands.length
      ? [{ label: commands[0].label || "Execute on Globe", action_type: "show_on_globe", command: commands[0] }]
      : [],
    suggestions: [
      "Which satellite is currently at the highest predicted collision risk?",
      "Show me the International Space Station",
      "Take me to Point Nemo",
    ],
    safety_notice: "Civilian orbital safety education & simulation only.",
  };
}

// Reserve a little of the four-second target for rendering and speech startup.
export const CHAT_WAIT_MS = 3600;

export function quickAnswer(
  message: string, lang: SupportedLanguage, sat: AISelectedSatelliteContext | null,
  catalogCount: number
): string | null {
  const text = message.trim().toLowerCase().replace(/[?!.।]+$/, "").replace(/\s+/g, " ");
  if (/^(hi|hey|hello|namaste|హాయ్|నమస్తే|नमस्ते)( bruno)?$/.test(text)) {
    return {
      en: "Hi! Which satellite would you like to explore?",
      te: "నమస్తే! మీరు ఏ ఉపగ్రహం గురించి తెలుసుకోవాలనుకుంటున్నారు?",
      hi: "नमस्ते! आप किस उपग्रह के बारे में जानना चाहते हैं?",
    }[lang];
  }
  if (lang !== "en") return null;
  if (catalogCount && /^(how many (satellites|objects) (are (there|loaded)|do you track)|catalogue count)$/.test(text))
    return "The loaded catalogue contains " + catalogCount.toLocaleString("en-US") + " objects. Filters can hide some markers.";
  if (!sat) return null;
  const match = text.match(/^(?:what(?:'s| is) |show (?:me )?)?(?:its |this satellite['’]s |the selected satellite['’]s )(altitude|speed|velocity|inclination|orbital period|period|mission|norad id)$/);
  if (!match) return null;
  const field = match[1];
  const values: Record<string, [number | null | undefined, string, number]> = {
    altitude: [sat.altitude_km, " km", 1], speed: [sat.velocity_km_s, " km/s", 2],
    velocity: [sat.velocity_km_s, " km/s", 2], inclination: [sat.inclination_deg, "°", 2],
    "orbital period": [sat.period_min, " min", 1], period: [sat.period_min, " min", 1],
    "norad id": [sat.norad_id, "", 0],
  };
  if (field === "mission") {
    const goal = sat.mission_objective || sat.mission_description;
    return goal ? sat.object_name + " · " + goal : null;
  }
  const [value, unit, digits] = values[field];
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const label = field === "norad id" ? "NORAD ID" : "predicted " + field;
  return sat.object_name + " · " + label + " " + value.toFixed(digits) + unit + ".";
}

function timedOut(lang: SupportedLanguage): AIChatResponse {
  return {
    status: "provider_error", status_label: "Response timed out", language: lang,
    reply: {
      en: "I couldn’t get a verified answer in time. Retry or select a satellite and ask about its orbit.",
      hi: "समय पर उत्तर नहीं मिला। फिर प्रयास करें या एक उपग्रह चुनकर उसकी कक्षा के बारे में पूछें।",
      te: "సకాలంలో సమాధానం రాలేదు. మళ్లీ ప్రయత్నించండి లేదా ఒక ఉపగ్రహాన్ని ఎంచుకుని దాని కక్ష్య గురించి అడగండి.",
    }[lang],
    confidence_note: "Request timed out. No result was verified.",
    provenance_tags: ["unavailable"], sources: [], timestamp_utc: new Date().toISOString(),
    tools_executed: [], blocks: [], commands: [], actions: [], suggestions: [],
    safety_notice: "No current risk or health assessment was made.",
  };
}

type ChatOptions = {
  message: string;
  language: SupportedLanguage;
  selectedSatellite: AISelectedSatelliteContext | null;
  activeAlert: Record<string, unknown> | null;
  activeScanSummary?: Record<string, unknown> | null;
  history: AIConversationTurn[];
  attachment: AIUploadedAttachment | null;
  externalUploadConsent?: boolean;
  catalogRows: Satellite[];
  signal: AbortSignal;
  onChunk: (partialText: string) => void;
};

export async function sendAIChatStream(opts: ChatOptions): Promise<AIChatResponse> {
  opts.signal.throwIfAborted();
  const controller = new AbortController();
  const stop = () => controller.abort(opts.signal.reason);
  opts.signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException("Response deadline", "TimeoutError")), CHAT_WAIT_MS);
  try {
    // Race the whole exchange, including interrupted streams and slow body reads.
    return await Promise.race([
      readAnswer(opts, controller.signal),
      new Promise<never>((_, reject) =>
        controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true })
      ),
    ]);
  } catch (err) {
    if (opts.signal.aborted) throw err;
    if (controller.signal.aborted) return timedOut(opts.language);
    const offline = runOfflineFallback(opts.message, opts.language, opts.selectedSatellite, opts.catalogRows);
    opts.onChunk(offline.reply);
    return offline;
  } finally {
    clearTimeout(timer);
    opts.signal.removeEventListener("abort", stop);
  }
}

async function readAnswer(opts: ChatOptions, signal: AbortSignal): Promise<AIChatResponse> {
  const res = await fetch(apiUrl("/api/v1/ai/chat/stream"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message: opts.message,
      language: opts.language,
      selected_satellite: opts.selectedSatellite,
      active_alert: opts.activeAlert,
      active_scan_summary: opts.activeScanSummary ?? null,
      history: opts.history.slice(-10),
      attachment: opts.attachment,
      use_external_llm: !opts.activeAlert,
      external_upload_consent: Boolean(opts.externalUploadConsent),
    }),
    signal,
  });

  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accText = "";


  while (true) {
    const { value, done } = await reader.read();
    signal.throwIfAborted();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const lines = frame.split("\n");
      let eventType = "message";
      let dataRaw = "";
      for (const ln of lines) {
        if (ln.startsWith("event:")) eventType = ln.slice(6).trim();
        else if (ln.startsWith("data:")) dataRaw += ln.slice(5).trim();
      }
      if (!dataRaw) continue;
      if (eventType === "chunk") {
        const parsed = JSON.parse(dataRaw) as { text: string };
        accText += parsed.text;
        opts.onChunk(accText);
      } else if (eventType === "complete") {
        const result = JSON.parse(dataRaw) as AIChatResponse;
        // A complete event is terminal. A proxy can keep the socket open indefinitely.
        void reader.cancel().catch(() => {});
        return result;
      }
    }
  }

  throw new Error("Stream ended without final response.");
}
