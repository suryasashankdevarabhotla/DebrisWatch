import data from "./categoryData.json";
import type { Satellite } from "./world";

// One colour per point. Specific applications override broader catalogue roles.
export const palette = {
  defence: ["Defence", "#ff5369"],
  agriculture: ["Agriculture", "#6ef456"],
  mapping: ["Mapping & geodesy", "#ff9c37"],
  inactive: ["Non-operational", "#a6adbd"],
  communications: ["Communications", "#58d4fa"],
  navigation: ["Navigation", "#ffdc59"],
  weather: ["Weather", "#9388ff"],
  imaging: ["Optical imaging", "#14dcac"],
  radar: ["Radar imaging", "#fc72ce"],
  earth: ["Earth science", "#288dff"],
  science: ["Space & life science", "#ce8cff"],
  astronomy: ["Astronomy", "#ffb9a5"],
  crew: ["Human spaceflight", "#ffffff"],
  technology: ["Technology & calibration", "#b9df69"],
  signal: ["Signal observation", "#d28757"],
  unknown: ["Other / unknown", "#8299bd"],
} as const;
export type Group = keyof typeof palette;
export const groups = Object.keys(palette) as Group[];
export const inactiveRows = data.retired as unknown as Satellite[];
export const pastRoles: Record<string, string> = data.pastRoles;
const defence: Record<string, number> = data.defence;
const farms = new Set([
  "2011-015A",
  "2016-074A",
  "2013-008A",
  "2021-088A",
  "2015-028A",
  "2017-013A",
  "2024-157A",
]);
const maps = new Set([
  "2005-017A",
  "2008-021A",
  "2010-035A",
  "2016-040A",
  "2017-008A",
  "2017-036C",
  "2018-004A",
  "2019-081A",
]);
const byCode: Record<string, Group> = {
  COM: "communications",
  NAV: "navigation",
  MET: "weather",
  "MET-RO": "weather",
  IMG: "imaging",
  "IMG-R": "radar",
  GEOD: "mapping",
  EOSCI: "earth",
  SCI: "science",
  AST: "astronomy",
  BIO: "science",
  MGRAV: "science",
  SS: "crew",
  TECH: "technology",
  CAL: "technology",
  SIG: "signal",
};
export function categoryOf(
  s: Satellite,
  code: string | undefined,
  inactive = false,
): Group {
  if (inactive) return "inactive";
  if (farms.has(s.OBJECT_ID)) return "agriculture";
  if (maps.has(s.OBJECT_ID)) return "mapping";
  if (defence[s.OBJECT_ID] === Number(s.NORAD_CAT_ID)) return "defence";
  const primary = code?.split("/")[0].replaceAll("*", "") || "";
  if (primary.includes("?")) return "unknown";
  return byCode[primary] ?? "unknown";
}
export function combineRows(active: Satellite[]) {
  const numbers = new Set(active.map((s) => Number(s.NORAD_CAT_ID)));
  const pieces = new Set(active.map((s) => s.OBJECT_ID));
  return active.concat(
    inactiveRows.filter(
      (s) => !numbers.has(Number(s.NORAD_CAT_ID)) && !pieces.has(s.OBJECT_ID),
    ),
  );
}
export function countGroups(ids: Group[], frame?: Float64Array) {
  const counts = Object.fromEntries(groups.map((k) => [k, 0])) as Record<
    Group,
    number
  >;
  ids.forEach((k, i) => {
    if (!frame || Number.isFinite(frame[i * 3])) counts[k]++;
  });
  return counts;
}
