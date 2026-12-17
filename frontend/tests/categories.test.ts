import { expect, it } from "vitest";
import {
  categoryOf,
  combineRows,
  countGroups,
  groups,
  inactiveRows,
  palette,
} from "../src/engine/categories";
import type { Satellite } from "../src/engine/world";
import source from "../public/data/world-catalog.json";
import roles from "../public/data/mission-types.json";
const active = source.rows as unknown as Satellite[];
const pool = combineRows(active);
const classes = pool.map((s, i) =>
  categoryOf(
    s,
    (roles as Record<string, string>)[s.OBJECT_ID],
    i >= active.length,
  ),
);
it("uses one distinct colour for each group and counts each satellite once", () => {
  const counts = countGroups(classes);
  console.log(counts);
  expect(new Set(groups.map((k) => palette[k][1])).size).toBe(groups.length);
  expect(Object.values(counts).reduce((x, y) => x + y, 0)).toBe(pool.length);
  expect(new Set(pool.map((x) => x.NORAD_CAT_ID)).size).toBe(pool.length);
  expect(counts.inactive).toBe(38);
  expect(counts.agriculture).toBe(7);
  expect(counts.mapping).toBeGreaterThanOrEqual(8);
  expect(counts.defence).toBeGreaterThan(0);
});
it("keeps retired satellites separate from unknown missions", () => {
  expect(
    categoryOf(
      { OBJECT_ID: "?", NORAD_CAT_ID: 123 } as unknown as Satellite,
      undefined,
    ),
  ).toBe("unknown");
  expect(categoryOf(inactiveRows[0], "IMG", true)).toBe("inactive");
  expect(combineRows([inactiveRows[0]])).toHaveLength(inactiveRows.length);
});
it("ignores invalid positions in the rendered count", () => {
  expect(
    countGroups(
      ["weather", "mapping"],
      new Float64Array([NaN, NaN, NaN, 1, 2, 3]),
    ).weather,
  ).toBe(0);
});
it("supports application categories and retains primary categories for mixed data", () => {
  expect(categoryOf({ OBJECT_ID: "2013-008A" } as Satellite, "IMG")).toBe(
    "agriculture",
  );
  expect(categoryOf({ OBJECT_ID: "2005-017A" } as Satellite, "IMG")).toBe(
    "mapping",
  );
  expect(categoryOf({ OBJECT_ID: "other" } as Satellite, "NAV/COM")).toBe(
    "navigation",
  );
  expect(categoryOf({ OBJECT_ID: "other" } as Satellite, "IMG?")).toBe(
    "unknown",
  );
});
