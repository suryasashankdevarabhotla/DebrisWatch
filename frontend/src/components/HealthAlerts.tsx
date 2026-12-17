import { damageLabels, type Report } from "../engine/incidents";
export function HealthReport({
  report: r,
  forecast,
}: {
  report: Report;
  forecast: boolean;
}) {
  return (
    <article className="world-event">
      <strong>
        {r.norad_id === 0 ? "Simulation · DEMO-1" : "NORAD " + r.norad_id} ·{" "}
        {r.issue ||
          (forecast ? "Projected limit crossing" : "Operator warning")}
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
        Damage · {damageLabels[r.damage_status ?? "unknown"]}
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
