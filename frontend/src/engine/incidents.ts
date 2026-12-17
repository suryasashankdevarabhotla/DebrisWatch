import type { WorldEvent, Snapshot } from "./world";

export type Sample = { observed: string; value: number };
export type Metric = {
  name: string;
  unit: string;
  value: number;
  lower: number | null;
  upper: number | null;
  history?: Sample[];
  recovery_per_minute?: number | null;
};
export type Report = {
  norad_id: number;
  source: string;
  observed: string;
  expires: string;
  issue: string | null;
  cause: string | null;
  estimated_damage_inr: number | null;
  incident_id?: string | null;
  damage_status?: "unknown" | "none" | "confirmed" | "suspected";
  damage_details?: string | null;
  recommended_action?: string | null;
  parameters: Metric[];
};
export type HealthData = {
  connected: boolean;
  reports: Report[];
  monitoring?: Report[];
};
export type History = Map<string, Sample[]>;
export const fmt = (n: number) =>
  Number(n.toPrecision(5)).toLocaleString("en-IN", {
    maximumSignificantDigits: 5,
  });
export const utc = (ms: number) =>
  new Date(ms).toISOString().slice(11, 19) + " UTC";
export const eventKey = (e: WorldEvent) =>
  [Math.min(e.a, e.b), Math.max(e.a, e.b), e.utc, e.km, e.speed].join("/");
export const validAt = (r: Report, now: number) =>
  Date.parse(r.observed) <= now && now < Date.parse(r.expires);

export function attachHistory(rows: Report[], history: History, now: number) {
  const active = rows.filter((r) => validAt(r, now));
  const next = new Map<string, Sample[]>();
  const result = active.map((r) => ({
    ...r,
    parameters: r.parameters.map((p) => {
      const key = JSON.stringify([
        r.norad_id,
        r.source,
        p.name,
        p.unit,
        p.lower,
        p.upper,
      ]);
      const times = new Map<number, Sample>();
      for (const x of [
        ...(history.get(key) ?? []),
        ...(p.history ?? []),
        { observed: r.observed, value: p.value },
      ]) {
        const at = Date.parse(x.observed);
        if (
          at <= Date.parse(r.observed) &&
          at >= now - 15 * 60000 &&
          Number.isFinite(x.value)
        )
          times.set(at, x);
      }
      const ordered = [...times]
        .sort((a, b) => a[0] - b[0])
        .slice(-180)
        .map((x) => x[1]);
      next.set(key, ordered);
      return { ...p, history: ordered.slice(0, -1) };
    }),
  }));
  history.clear();
  next.forEach((v, k) => history.set(k, v));
  return result;
}

// Estimate a local slope only for recent, well-supported trends. Times are in minutes.
function trend(p: Metric, end: number, now: number) {
  if (end > now || now - end > 120000) return null;
  const unique = new Map<number, number>();
  for (const s of p.history ?? []) {
    const t = (Date.parse(s.observed) - end) / 60000;
    if (t >= -15 && t < 0 && Number.isFinite(s.value)) unique.set(t, s.value);
  }
  unique.set(0, p.value);
  const points = [...unique].sort((a, b) => a[0] - b[0]);
  const n = points.length;
  if (n < 3 || points[0][0] > -1) return null;
  const mx = points.reduce((a, [x]) => a + x, 0) / n;
  const my = points.reduce((a, [, y]) => a + y, 0) / n;
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const [x, y] of points) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
  }
  const slope = xy / xx;
  const fit = yy === 0 ? 1 : (xy * xy) / (xx * yy);
  return Number.isFinite(slope) &&
    fit >= 0.8 &&
    Number.isFinite(p.value + slope * 5)
    ? { slope, fit, n }
    : null;
}

export function analyseMetric(p: Metric, observed: string, now: number) {
  const end = Date.parse(observed);
  const model = trend(p, end, now);
  const rate = model?.slope ?? 0;
  const high = p.upper != null && p.value > p.upper;
  const low = p.lower != null && p.value < p.lower;
  const violated = high || low;
  const limit = high
    ? p.upper
    : low
      ? p.lower
      : rate > 0
        ? p.upper
        : rate < 0
          ? p.lower
          : null;
  const crossing =
    !violated && limit != null && rate !== 0 ? (limit - p.value) / rate : null;
  const projected = crossing != null && crossing >= 0 && crossing <= 5;
  const crossingTime = projected ? end + 60000 * crossing! : null;
  const distance = violated && limit != null ? Math.abs(p.value - limit) : 0;
  const recovery = p.recovery_per_minute;
  const direction = high ? -1 : low ? 1 : 0;
  // A supplied net return rate stops at the allowed boundary. No rate implies no promised outcome.
  const samples = Array.from({ length: 11 }, (_, i) => {
    const minutes = i / 2;
    return {
      minutes,
      baseline: p.value + rate * minutes,
      alternative: violated
        ? recovery != null && recovery > 0
          ? p.value + direction * Math.min(distance, recovery * minutes)
          : p.value + (direction * distance * minutes) / 5
        : projected
          ? p.value
          : null,
    };
  });
  const eta =
    violated && recovery != null && recovery > 0 ? distance / recovery : null;
  return {
    p,
    model,
    high,
    low,
    violated,
    projected,
    limit,
    crossingTime,
    distance,
    samples,
    eta,
  };
}
export type Analysis = ReturnType<typeof analyseMetric>;
export function assess(r: Report, now: number) {
  const metrics = r.parameters
    .map((p) => analyseMetric(p, r.observed, now))
    .sort(
      (a, b) =>
        Number(b.violated) - Number(a.violated) ||
        Number(b.projected) - Number(a.projected) ||
        (a.crossingTime ?? Infinity) - (b.crossingTime ?? Infinity),
    );
  const actual =
    !!r.issue ||
    r.damage_status === "confirmed" ||
    r.damage_status === "suspected" ||
    metrics.some((m) => m.violated);
  const forecast = metrics.some((m) => m.projected);
  if (!actual && !forecast) return null;
  const kind = actual ? "observed" : "forecast";
  const key = JSON.stringify([
    r.norad_id,
    r.source,
    r.incident_id || r.observed,
    kind,
    r.issue,
    r.damage_status,
    r.cause,
    r.estimated_damage_inr,
    r.damage_details,
    r.recommended_action,
    metrics
      .filter((m) => m.violated || m.projected)
      .map((m) => [
        m.p.name,
        m.high ? "high" : m.low ? "low" : "risk",
        m.limit,
        m.p.unit,
      ]),
  ]);
  return {
    key,
    r,
    kind,
    metrics,
    priority:
      r.norad_id === 0
        ? 9
        : r.damage_status === "confirmed"
          ? 0
          : actual
            ? 1
            : 3,
  };
}
export type Case = NonNullable<ReturnType<typeof assess>>;
export function urgentApproaches(
  events: Snapshot<WorldEvent> | null,
  now: number,
) {
  if (!events) return [];
  const age = now - Date.parse(events.captured);
  if (!(age >= 0 && age < 86400000)) return [];
  return events.rows
    .filter((e) => {
      const left = Date.parse(e.utc) - now;
      return (
        left >= 0 && left <= 3600000 && e.km >= 0 && e.km <= 0.1 && e.speed >= 1
      );
    })
    .sort((a, b) => Date.parse(a.utc) - Date.parse(b.utc));
}
export function flyby(e: WorldEvent) {
  // Short, straight-line approximation using closest distance and reported relative speed.
  return [-2, -1, 0, 1, 2].map((t) => ({
    t,
    distance: Math.hypot(e.km, t * e.speed),
  }));
}
export const damageLabels = {
  unknown: "Unconfirmed",
  none: "None reported by operator",
  suspected: "Suspected by operator",
  confirmed: "Confirmed by operator",
};
export function guidance(s: string) {
  const key = s.toLowerCase();
  if (/temp|heat|thermal/.test(key))
    return "Compare the reading with a second sensor and recent load changes. Ask the thermal team to review its approved recovery procedure.";
  if (/power|volt|battery|current|charge/.test(key))
    return "Check independent power readings and the load history. Have the power team review the approved contingency plan.";
  if (/signal|link|telemetry|packet|radio/.test(key))
    return "Verify the contact window and ground receiver logs. Check for a second independent signal report before attributing a fault to the spacecraft.";
  if (/attitude|pointing|spin|gyro/.test(key))
    return "Compare independent attitude sensors and recent mode changes. Request a flight dynamics review.";
  return "Cross-check the source and timestamp against independent telemetry. Ask the responsible operator to review the fault procedure.";
}
export function demo(mode: "fault" | "trend", now: number): Report {
  const at = (n: number) => new Date(now + n * 60000).toISOString();
  const fault = mode === "fault";
  const value = fault ? 47 : 38;
  return {
    norad_id: 0,
    source: "Local simulation",
    observed: at(0),
    expires: at(5),
    issue: fault ? "Battery temperature above limit" : null,
    cause: fault ? "Increased load in the test scenario" : null,
    estimated_damage_inr: null,
    recommended_action: fault
      ? "Pause the extra workload in the simulator and compare the cooling curve with the original trend."
      : "Defer the extra simulated workload and check whether the trend flattens.",
    parameters: [
      {
        name: "Battery temperature",
        value,
        unit: "°C",
        lower: null,
        upper: 40,
        recovery_per_minute: fault ? 2 : null,
        history: [-4, -3, -2, -1].map((t) => ({
          observed: at(t),
          value: value + t,
        })),
      },
    ],
  };
}
