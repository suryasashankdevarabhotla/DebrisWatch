export type Place = [
  name: string,
  context: string,
  lon: number,
  lat: number,
  level: number,
  rank: number,
  height: number,
];
export const levels = [
  "Country",
  "State / region",
  "District",
  "City / town",
  "Locality",
  "Coordinates",
];
export type MapMode = "Auto" | "Globe" | "Streets";
export const clean = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
export function coord(q: string): Place | null {
  const m = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m || Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) return null;
  return [m[1] + ", " + m[2], "", +m[2], +m[1], 5, 0, 4200];
}
export function wantsStreets(mode: MapMode, height: number) {
  return mode === "Streets" || (mode === "Auto" && height < 610000);
}
export function findPlaces(q: string, places: Place[], extra: Place[] = []) {
  const query = clean(q);
  const xy = coord(query);
  if (xy) return [xy];
  if (!query) return [];
  const results: Place[] = [];
  const other: Place[] = [];
  for (const p of [...places, ...extra]) {
    const n = clean(p[0]);
    if (n === query) {
      if (
        !results.some(
          (o) =>
            o[4] === p[4] &&
            Math.abs(o[2] - p[2]) + Math.abs(o[3] - p[3]) < 0.12,
        )
      )
        results.push(p);
    } else if (other.length < 25 && n.startsWith(query)) other.push(p);
  }
  return [...results, ...other].slice(0, 25);
}
let districts: Record<string, [string, string]> | undefined;
let last: { key: string; lines: string[] } | undefined;
export async function localities(q: string, signal: AbortSignal) {
  const query = clean(q);
  if (query.length < 2 || coord(q) || !("DecompressionStream" in window))
    return [];
  const key = /^[a-z]/.test(query) ? query[0] : "misc";
  if (!districts)
    districts = await (await fetch("/atlas/districts.json", { signal })).json();
  if (!last || last.key !== key) {
    const res = await fetch("/atlas/index-" + key + ".bin", { signal });
    if (!res.ok || !res.body) throw Error("Index unavailable");
    const lines = (
      await new Response(
        res.body.pipeThrough(new DecompressionStream("gzip")),
      ).text()
    ).split("\n");
    if (signal.aborted) return [];
    last = { key, lines };
  }
  const exact: Place[] = [],
    more: Place[] = [];
  for (const line of last.lines) {
    if (line.slice(0, query.length).toLowerCase() !== query) continue;
    const [name, country, lon, lat, district, , pop] = line.split("\t");
    if (!lon || !lat) continue;
    const found = name.toLowerCase() === query;
    if (!found && more.length >= 25) continue;
    const context =
      country === "IN" ? districts?.[district]?.join(", ") || "India" : country;
    (found ? exact : more).push([
      name,
      context,
      +lon,
      +lat,
      +pop >= 20000 ? 3 : 4,
      8,
      +pop > 500000 ? 40000 : +pop > 20000 ? 14000 : 3500,
    ]);
    if (exact.length >= 25) break;
  }
  return [...exact, ...more];
}

// Five-degree chunks, requested only when looking at a local area without street imagery.
export async function nearby(
  lon: number,
  lat: number,
  signal: AbortSignal,
): Promise<Place[]> {
  if (
    lon < 66 ||
    lon > 100 ||
    lat < 5 ||
    lat > 39 ||
    !("DecompressionStream" in window)
  )
    return [];
  const keys: string[] = await (
    await fetch("/atlas/near.json", { signal })
  ).json();
  const groups = await Promise.all(
    keys
      .filter((key) => {
        const [x, y] = key.split("-").map(Number);
        return (
          Math.abs(x * 5 + 2.5 - lon) < 3.8 && Math.abs(y * 5 + 2.5 - lat) < 3.8
        );
      })
      .map(async (key) => {
        const data = await fetch("/atlas/near-" + key + ".bin", { signal });
        if (!data.ok || !data.body) throw Error("Locality labels unavailable");
        const rows: [string, number, number, number][] = await new Response(
          data.body.pipeThrough(new DecompressionStream("gzip")),
        ).json();
        return rows.filter(
          ([, x, y]) => Math.abs(x - lon) < 1.3 && Math.abs(y - lat) < 1.3,
        );
      }),
  );
  return groups
    .flat()
    .sort((a, b) => b[3] - a[3])
    .map(([name, x, y]) => [name, "India", x, y, 3, 10, 3500] as Place);
}
