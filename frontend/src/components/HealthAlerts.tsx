import { useEffect, useState } from "react";

export type Report = {
  norad_id: number;
  source: string;
  observed: string;
  expires: string;
  issue: string | null;
  cause: string | null;
  estimated_damage_inr: number | null;
  parameters: {
    name: string;
    unit: string;
    value: number;
    lower: number | null;
    upper: number | null;
  }[];
};

export function useHealthFeed() {
  const [feed, setFeed] = useState<{
    connected: boolean;
    reports: Report[];
  } | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch("/api/v1/world/health-reports", {
          signal: ac.signal,
          cache: "no-store",
        });
        if (!response.ok) throw Error();
        const next = await response.json();
        if (!Array.isArray(next.reports)) throw Error();
        if (!ac.signal.aborted) setFeed(next);
      } catch {
        if (!ac.signal.aborted) setFeed(null);
      }
      if (!ac.signal.aborted) timer = setTimeout(refresh, 30000);
    }
    void refresh();
    return () => {
      ac.abort();
      clearTimeout(timer);
    };
  }, []);
  return feed;
}
export function HealthReport({ report: r }: { report: Report }) {
  return (
    <article className="world-event">
      <strong>
        {r.norad_id === 0 ? "Simulation · DEMO-1" : "NORAD " + r.norad_id} ·{" "}
        {r.issue || "Telemetry outside limits"}
      </strong>
      {r.parameters.map((p) => (
        <p key={p.name}>
          {p.name} {p.value} {p.unit} · permitted {p.lower ?? "−∞"} to{" "}
          {p.upper ?? "∞"} {p.unit}
        </p>
      ))}
      <p>
        Cause · {r.cause || "Under investigation"}
        <br />
        Damage estimate ·{" "}
        {r.estimated_damage_inr === null
          ? "Unavailable"
          : "₹" + r.estimated_damage_inr.toLocaleString("en-IN")}
      </p>
      <small>
        {r.source} · {r.observed}
      </small>
    </article>
  );
}
