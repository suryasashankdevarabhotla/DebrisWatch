import { expect, it } from "vitest";
import {
  findPlaces,
  coord,
  wantsStreets,
  type Place,
} from "../src/engine/geography";
import index from "../public/atlas/places.json";
const places = index as Place[];
it("distinguishes city and district and finds a state", () => {
  const res = findPlaces("Kakinada", places);
  expect(res.map((p) => p[4])).toEqual(expect.arrayContaining([2, 3]));
  expect(findPlaces("Andhra Pradesh", places)[0][4]).toBe(1);
});
it("handles coordinates and bounds", () => {
  expect(coord("16.97, 82.23")?.slice(2, 4)).toEqual([82.23, 16.97]);
  expect(coord("91,0")).toBeNull();
  expect(coord("32,182")).toBeNull();
});
it("switches to streets only for local views or by explicit choice", () => {
  expect(wantsStreets("Globe", 1000)).toBe(false);
  expect(wantsStreets("Auto", 130000)).toBe(true);
  expect(wantsStreets("Auto", 6000000)).toBe(false);
  expect(wantsStreets("Streets", 6000000)).toBe(true);
});
