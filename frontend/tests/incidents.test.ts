import { it, expect } from "vitest";
import {
  assess,
  analyseMetric,
  attachHistory,
  demo,
  urgentApproaches,
  flyby,
  validAt,
  type History,
} from "../src/engine/incidents";
const now = Date.parse("2026-12-12T08:00:00Z");
const iso = (m: number) => new Date(now + m * 60000).toISOString();
it("predicts a threshold crossing on a consistent rising trend", () => {
  const item = assess(demo("trend", now), now)!;
  expect(item.kind).toBe("forecast");
  expect(item.metrics[0].crossingTime).toBe(now + 120000);
  expect(item.metrics[0].samples.at(-1)).toMatchObject({
    baseline: 43,
    alternative: 38,
  });
});
it("automatically compares a continuing rise with an assumed recovery", () => {
  const r = demo("fault", now),
    item = assess(r, now)!;
  const m = item.metrics[0];
  expect(m.eta).toBeCloseTo(3.5);
  expect(m.distance).toBe(7);
  expect(m.samples.at(-1)).toMatchObject({ baseline: 52, alternative: 40 });
  expect(r.parameters[0].value).toBe(47);
});
it("never extrapolates from one reading, repeated timestamps or stale samples", () => {
  const r = demo("trend", now);
  expect(assess(r, now + 121000)).toBe(null);
  const p = r.parameters[0];
  p.history = Array(4).fill({ observed: iso(-1), value: 37 });
  expect(assess(r, now)).toBe(null);
  p.history = [];
  p.value = 41;
  const m = assess(r, now)!.metrics[0];
  expect(m.model).toBe(null);
  expect(m.eta).toBe(null);
  expect(m.samples.at(-1)).toMatchObject({ baseline: 41, alternative: 40 });
});
it("handles lower limits and rejects noisy trends", () => {
  const p = {
    name: "Battery",
    lower: 12,
    upper: 16,
    value: 13,
    unit: "V",
    history: [
      { observed: iso(-2), value: 15 },
      { observed: iso(-1), value: 14 },
    ],
  };
  expect(analyseMetric(p, iso(0), now).crossingTime).toEqual(now + 60000);
  p.history[1].value = 3;
  expect(analyseMetric(p, iso(0), now).model).toBeNull();
  p.value = 11;
  expect(analyseMetric(p, iso(0), now)).toMatchObject({
    violated: true,
    low: true,
    distance: 1,
  });
});
it("accumulates rolling measurements without combining sources or duplicate polls", () => {
  const history: History = new Map();
  const r = demo("trend", now);
  r.parameters[0].history = [];
  for (const t of [-2, -2, -1, 0]) {
    const value = 38 + t;
    const [v] = attachHistory(
      [{ ...r, observed: iso(t), parameters: [{ ...r.parameters[0], value }] }],
      history,
      now + 60000 * t,
    );
    if (t === 0) expect(assess(v, now)!.metrics[0].model?.n).toBe(3);
  }
  expect(
    assess(attachHistory([{ ...r, source: "Other" }], history, now)[0], now),
  ).toBeNull();
});
it("does not suppress escalation and accepts a damage report without any samples", () => {
  const r = { ...demo("trend", now), incident_id: "A", norad_id: 100001 };
  expect(assess(r, now)!.key).not.toBe(
    assess({ ...r, damage_status: "confirmed" }, now)!.key,
  );
  expect(
    assess({ ...r, parameters: [], damage_status: "confirmed" }, now)?.priority,
  ).toBe(0);
  expect(validAt(r, now + 300000)).toBe(false);
  expect(validAt(r, now - 1)).toBe(false);
});
it("restricts approach review to relevant and fresh predictions", () => {
  const event = {
    a: 123,
    b: 456,
    nameA: "A",
    nameB: "B",
    utc: iso(50),
    km: 0.05,
    speed: 7,
  };
  const events = {
    source: "fixture",
    captured: iso(-60),
    rows: [
      event,
      { ...event, km: 0.11 },
      { ...event, utc: iso(-1) },
      { ...event, utc: iso(61) },
    ],
  };
  expect(urgentApproaches(events, now)).toEqual([event]);
  expect(urgentApproaches({ ...events, captured: iso(-1440) }, now)).toEqual(
    [],
  );
  expect(flyby(event)[2].distance).toBeCloseTo(0.05);
});
