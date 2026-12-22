import { expect, it } from "vitest";
import { apart, colorWords, labOf } from "./colors.ts";

it.each([
  ["#000000", "Black"],
  ["#161616", "Black"],
  ["#ffffff", "White"],
  ["#808080", "Gray"],
  ["#dddddd", "Light gray"],
  ["#1b3c6e", "Dark blue"],
  ["#407396", "Blue"],
  ["#8fc3e8", "Light blue"],
  ["#e4422b", "Red"],
  ["#1f5c3f", "Dark green"],
  ["#2f6f6a", "Teal"],
  ["#f2c230", "Light yellow"],
  ["#a35e33", "Brown"],
  ["#f29bb8", "Light pink"],
  ["#d7d3c0", "Beige"],
  ["#7a3fb0", "Purple"],
])("%s is called %s", (hex, name) => expect(colorWords(hex)).toBe(name));

it("tells how alike two colors look", () => {
  expect(apart(labOf("#13203b"), labOf("#14213c"))).toBeLessThan(0.02);
  expect(apart(labOf("#13203b"), labOf("#db9010"))).toBeGreaterThan(0.4);
});
