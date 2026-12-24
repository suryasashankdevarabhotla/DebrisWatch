import type { Satellite, Snapshot, WorldEvent } from "./world";

export function ownerFields(row: Satellite) {
  const record = row as unknown as Record<string, unknown>;
  const read = (...keys: string[]) => {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "Unavailable";
  };
  return {
    country: read("COUNTRY", "COUNTRY_CODE", "OWNER_COUNTRY"),
    operator: read("OPERATOR", "OPERATOR_NAME"),
    status: read("OPS_STATUS", "OPERATIONAL_STATUS"),
  };
}

// This feed contains public screening results, not collision probabilities.
export function encounterSummary(id: number, feed: Snapshot<WorldEvent> | null, now: number) {
  if (!feed) return "Close-approach data unavailable.";
  const age = now - Date.parse(feed.captured);
  if (!(age >= 0 && age < 86400000)) return "Current risk unknown. The encounter snapshot is stale or has an invalid date.";
  const matches = feed.rows.filter(e => {
    const time = Date.parse(e.utc);
    return (e.a === id || e.b === id) && time >= now && time <= now + 86400000 &&
      Number.isFinite(e.km) && e.km >= 0 && Number.isFinite(e.speed) && e.speed >= 0;
  }).sort((a,b) => a.km - b.km);
  if (!matches.length) return "No matching approach listed for the next 24 hours. Coverage may be incomplete.";
  const e = matches[0];
  const other = e.a === id ? e.nameB : e.nameA;
  return matches.length + " listed in 24 h. Closest predicted approach to " + other +
    " at " + new Date(e.utc).toISOString().slice(0,19).replace("T"," ") +
    " UTC, " + e.km.toFixed(3) + " km at " + e.speed.toFixed(2) + " km/s relative speed. Collision probability unavailable.";
}
