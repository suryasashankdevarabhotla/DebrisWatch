import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  damageLabels,
  fmt,
  utc,
  guidance,
  flyby,
  type Analysis,
  type Case,
} from "../engine/incidents";
import { intervalText, type WorldEvent } from "../engine/world";
import "../styles/incidents.css";

export type Incident = {
  key: string;
  priority: number;
  health?: Case;
  approach?: WorldEvent;
  system?: { title: string; explanation: string; next: string };
};
const fullTime = (t: number) =>
  new Date(t).toISOString().slice(0, 19).replace("T", " ") + " UTC";

function Simulation({
  m,
  observed,
  now,
}: {
  m: Analysis;
  observed: string;
  now: number;
}) {
  const { p, model, limit, samples, violated, projected, crossingTime, eta } =
    m;
  const baseline = samples[10].baseline,
    comparison = samples[10].alternative;
  const v = (x: number) => fmt(x) + " " + p.unit;
  const altLabel = violated
    ? eta != null
      ? "Recovery scenario"
      : "Five-minute target"
    : "Stable scenario";
  const values = samples
    .flatMap((s) => [s.baseline, s.alternative])
    .concat(limit)
    .filter((x): x is number => x !== null);
  const min = Math.min(...values),
    max = Math.max(...values);
  const y = (x: number) =>
    max === min ? 35 : 61 - (52 * (x - min)) / (max - min);
  const future = Date.parse(observed) + 300000;
  const latest = Date.parse(observed);
  const old = now - latest > 120000;
  return (
    <div className="sim-block">
      <div className="sim-top">
        <b>{p.name}</b>
        <strong>{v(p.value)}</strong>
      </div>
      {violated && limit != null ? (
        <div className="evidence">
          {v(m.distance)} {m.high ? "above the upper" : "below the lower"} limit
          of {v(limit)}.
        </div>
      ) : projected && limit != null ? (
        <div className="evidence">
          Projected to reach {v(limit)} at {utc(crossingTime!)}.
          {crossingTime! <= now ? " Awaiting a confirming measurement." : ""}
        </div>
      ) : (
        <div>Operator report · no measured limit breach here.</div>
      )}
      {!old && (violated || projected) ? (
        <>
          <div className="scenario-title">
            Automatic simulation · 5 min from reading
          </div>
          <svg
            viewBox="0 0 316 74"
            className="incident-plot"
            role="img"
            aria-label={
              "Five-minute " +
              p.name +
              " comparison. " +
              (model ? "Trend" : "Held reading") +
              " ends at " +
              v(baseline) +
              ". " +
              altLabel +
              " ends at " +
              v(comparison!)
            }
          >
            {[8, 83, 158, 233, 308].map((x) => (
              <path key={x} d={"M" + x + " 6V65"} stroke="#263f54" />
            ))}
            {limit != null && (
              <path
                d={"M8 " + y(limit) + "H308"}
                stroke="#9ab6ca"
                strokeDasharray="4 4"
              />
            )}
            <polyline
              points={samples
                .map((s, i) => 8 + i * 30 + "," + y(s.baseline))
                .join(" ")}
              stroke="#ffad76"
              fill="none"
              strokeWidth="2.5"
            />
            {comparison !== null && (
              <polyline
                points={samples
                  .map((s, i) => 8 + i * 30 + "," + y(s.alternative!))
                  .join(" ")}
                stroke="#5ce4d3"
                fill="none"
                strokeWidth="2.5"
              />
            )}
            <circle cx="8" cy={y(p.value)} r="3.5" fill="#fff" />
          </svg>
          <div className="plot-key">
            <span>
              {model ? "Trend" : "Held reading"} <b>{v(baseline)}</b>
            </span>
            {comparison !== null && (
              <span>
                {altLabel} <b>{v(comparison)}</b>
              </span>
            )}
          </div>
          <p>
            {model
              ? model.n +
                " readings · " +
                (model.slope > 0 ? "+" : "") +
                v(model.slope) +
                "/min linear trend."
              : "Insufficient consistent history for a forecast. Baseline holds the reading fixed."}{" "}
            {violated
              ? eta !== null
                ? "Assumed net recovery of " +
                  v(p.recovery_per_minute!) +
                  "/min reaches the limit " +
                  (eta > 5 ? "after this window." : "in " + fmt(eta) + " min.")
                : "Returning to the limit by " +
                  utc(future) +
                  " would require a net " +
                  (m.high ? "drop" : "rise") +
                  " of " +
                  v(m.distance / 5) +
                  "/min. Feasibility unknown."
              : "The stable scenario holds the latest reading fixed."}
          </p>
        </>
      ) : old ? (
        <p>
          Reading over two minutes old. Simulation paused pending fresh
          telemetry.
        </p>
      ) : (
        <p>
          No limit violation or supported five-minute crossing for this
          measurement.
        </p>
      )}
    </div>
  );
}
function HealthBody({
  item,
  now,
  connected,
}: {
  item: Case;
  now: number;
  connected: boolean;
}) {
  const { r, metrics } = item;
  const projected = item.kind === "forecast";
  const primary = metrics[0];
  const important = metrics.filter((m) => m.violated || m.projected);
  return (
    <>
      {r.norad_id !== 0 && !connected && (
        <p className="evidence">
          Feed interrupted · last known report only. Verify with the operator.
        </p>
      )}
      <div className="incident-data">
        <div>
          <small>
            Cause{" "}
            {r.cause ? (r.norad_id === 0 ? "· simulated" : "· operator") : ""}
          </small>
          {r.cause || "Unknown. The trigger alone cannot establish a cause."}
        </div>
        <div>
          <small>Damage</small>
          {damageLabels[r.damage_status ?? "unknown"]}
          {r.damage_details && " · " + r.damage_details}
          <br />
          {r.estimated_damage_inr == null
            ? "Cost unknown"
            : "Estimated ₹" + r.estimated_damage_inr.toLocaleString("en-IN")}
        </div>
      </div>
      {primary && (primary.violated || primary.projected) ? (
        <Simulation m={primary} observed={r.observed} now={now} />
      ) : (
        <p>
          <b>Trigger</b> · Operator report. No usable limit crossing. A
          numerical simulation needs fresh measurements and limits.
        </p>
      )}
      {metrics
        .slice(primary && (primary.violated || primary.projected) ? 1 : 0)
        .map((m, i) => (
          <details key={m.p.name + i}>
            <summary>
              {m.p.name} · {fmt(m.p.value)} {m.p.unit}{" "}
              {m.violated
                ? "· outside limits"
                : m.projected
                  ? "· predicted crossing"
                  : ""}
            </summary>
            <Simulation m={m} observed={r.observed} now={now} />
          </details>
        ))}
      <div className="next-step">
        <b>{projected ? "Preventive review" : "Suggested response"}</b>
        <p>
          {r.recommended_action
            ? (r.norad_id === 0 ? "Demo · " : "Operator guidance · ") +
              r.recommended_action
            : guidance(
                important.map((m) => m.p.name).join(" ") || r.issue || "",
              )}
        </p>
        <p>
          {projected
            ? "Confirm the trend with the next reading."
            : "Verify recovery with new readings before closing the incident."}
        </p>
      </div>
      <div className="incident-footnote">
        {r.source} · {fullTime(Date.parse(r.observed))}
        <br />
        Illustrative projections only. No spacecraft actions sent.
      </div>
    </>
  );
}
function EncounterBody({ event: e, now }: { event: WorldEvent; now: number }) {
  const curve = flyby(e);
  return (
    <>
      <div className="incident-data">
        <div>
          <small>Closest approach</small>
          {fullTime(Date.parse(e.utc))}
        </div>
        <div>
          <small>Time remaining</small>
          {intervalText((Date.parse(e.utc) - now) / 1000)}
        </div>
      </div>
      <p>
        <b>Why flagged</b> · Predicted separation of {fmt(e.km * 1000)} m at{" "}
        {fmt(e.speed)} km/s relative speed is inside the 100 m review limit
        within one hour.
      </p>
      <p>
        Trajectories pass close together. Impact, hardware damage and cost are
        unconfirmed. Collision probability unavailable.
      </p>
      <div className="sim-block">
        <b>Simulated separation · km</b>
        <div className="pass-grid">
          {curve.map((s) => (
            <span key={s.t}>
              <small>
                {s.t === 0 ? "Closest" : (s.t > 0 ? "+" : "") + s.t + " s"}
              </small>
              {s.distance.toFixed(3)}
            </span>
          ))}
        </div>
        <p>
          Short straight-line flyby using the reported relative speed and miss
          distance. No manoeuvre assumed.
        </p>
      </div>
      <div className="next-step">
        <b>Suggested response</b>
        <p>
          Request updated tracking and uncertainty data. Have the responsible
          operators re-screen the encounter and coordinate their review.
        </p>
      </div>
      <div className="incident-footnote">
        CelesTrak SOCRATES · public prediction
      </div>
    </>
  );
}
export function IncidentPanel({
  items,
  now,
  dismiss,
  connected,
}: {
  items: Incident[];
  now: number;
  dismiss: (key: string) => void;
  connected: boolean;
}) {
  const [large, enlarge] = useState(false);
  const [chosen, choose] = useState<string | null>(null);
  const [collapsed, collapse] = useState<string | null>(null);
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    const watch = () => setHost(document.querySelector("dialog[open]"));
    watch();
    const observer = new MutationObserver(watch);
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    return () => observer.disconnect();
  }, []);
  const index = Math.max(
    0,
    items.findIndex((x) => x.key === chosen),
  );
  const entry = items[index];
  const signature = items.map((x) => x.key).join("|");
  useEffect(() => {
    choose(null);
    collapse(null);
    enlarge(false);
  }, [signature]);
  if (!entry) return null;
  const { health: h, approach: e, system } = entry;
  const title = h
    ? h.r.issue ||
      (h.kind === "forecast"
        ? "Limit crossing predicted"
        : h.metrics[0]?.violated
          ? "Measurement outside limits"
          : "Operator damage report")
    : e
      ? e.nameA + " / " + e.nameB
      : system!.title;
  const kind = h
    ? (h.r.norad_id === 0 ? "Simulation · DEMO-1" : "NORAD " + h.r.norad_id) +
      " · " +
      (h.kind === "forecast" ? "Early warning" : "Health alert")
    : e
      ? "Close approach · Review"
      : "Monitoring issue";
  const hide = collapsed === signature;
  const body = (
    <section
      key={entry.key}
      className={
        "incident-panel glass " +
        (large ? "expanded " : "") +
        (hide ? "folded " : "") +
        (h?.r.norad_id === 0
          ? "trial"
          : h?.kind === "observed"
            ? "alarm"
            : "review")
      }
      aria-label="Incident analysis"
      onPointerDown={(ev) => ev.stopPropagation()}
    >
      <header>
        <div role="alert" aria-atomic="true">
          <small>{kind}</small>
          <h2>{title}</h2>
        </div>
        {!hide && (
          <button
            className="resize-incident"
            aria-label={large ? "Compact view" : "Expand details"}
            onClick={() => enlarge(!large)}
          >
            {large ? "↙" : "↗"}
          </button>
        )}
        <button
          aria-label={hide ? "Expand alert" : "Minimise alert"}
          onClick={() => collapse(hide ? null : signature)}
        >
          {hide ? "＋" : "−"}
        </button>
      </header>
      {!hide && (
        <div tabIndex={0} className="incident-content">
          {h ? (
            <HealthBody item={h} now={now} connected={connected} />
          ) : e ? (
            <EncounterBody event={e} now={now} />
          ) : (
            <>
              <p>{system!.explanation}</p>
              <p>
                Spacecraft condition unknown. A monitoring failure does not
                establish physical damage. No flight simulation available.
              </p>
              <div className="next-step">
                <b>Suggested response</b>
                <p>{system!.next}</p>
              </div>
            </>
          )}
        </div>
      )}
      {!hide && (
        <footer>
          <span>
            {index + 1} of {items.length}
          </span>
          {items.length > 1 && (
            <button
              onClick={() => choose(items[(index + 1) % items.length].key)}
            >
              Next
            </button>
          )}
          <button
            aria-label="Acknowledge alert"
            onClick={() => dismiss(entry.key)}
          >
            Acknowledge
          </button>
        </footer>
      )}
    </section>
  );
  return host ? createPortal(body, host) : body;
}
