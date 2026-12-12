import { it, expect } from "vitest";
import { importTle } from "../src/engine/importTle";
const first =
  "1 25544U 98067A   26339.90769925  .00008573  00000+0  15939-3 0  9992\n2 25544  51.6301 170.2480 0007327  98.9691 261.2127 15.49739650598373";
const second =
  "1 48274U 21035A   26339.43265460  .00022282  00000+0  27045-3 0  9995\n2 48274  41.4712   1.2774 0008253 359.6585   0.4247 15.60035577319915";
it("loads named records with Windows line endings", () => {
  const x = importTle(
    ("\uFEFF0 ISS\n" + first + "\n\nCSS\n" + second).replaceAll("\n", "\r\n"),
  );
  expect(x.first.name).toBe("ISS");
  expect(x.rest).toBe("CSS\n" + second);
});
it("does not leave sample data in the secondary field", () =>
  expect(importTle(first)).toMatchObject({
    rest: "",
    first: { name: "NORAD 25544" },
  }));
it("rejects duplicate entries, broken lines and checksum errors", () => {
  for (const input of [
    "",
    first + "\n" + first,
    first.slice(0, -1),
    first.slice(0, -1) + "1",
  ])
    expect(() => importTle(input)).toThrow();
});
