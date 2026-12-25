import { expect, it } from "vitest";
import { type Copy, inksOf } from "./ink.ts";

/** A picture of 100 by 100, dark on its left half and white on its right, on a dark ground. */
function half(): Copy {
  const w = 101;
  const h = 100;
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = x < 50 || x === 100 ? 10 : 255;
      pixels.set([v, v, v, 255], (y * w + x) * 4);
    }
  return { pixels, w, h, ground: 0.05 };
}
const on = { x: 0, y: 0, w: 1000, h: 1000 };

it("takes the ink that reads on what lies under each corner", () => {
  const inks = inksOf({ x: 0.3, y: 0.3, width: 0.4, height: 0.4 }, half(), on, 12);
  expect(inks.map((i) => i.ink)).toEqual(["light", "dark", "dark", "light"]);
  expect(inks.every((i) => !i.soft)).toBe(true);
});

it("reads the ground where a corner stands beside the picture", () => {
  const inks = inksOf({ x: 0, y: 0, width: 1, height: 1 }, half(), { ...on, w: 100, h: 100 }, 4);
  expect(inks.map((i) => i.ink)).toEqual(["light", "light", "light", "light"]);
});

it("asks for an edge where it is light and dark by turns, and before anything is known", () => {
  const f = { x: 0.5, y: 0.3, width: 0.3, height: 0.3 };
  expect(inksOf(f, half(), on, 12)[0]?.soft).toBe(true);
  expect(inksOf(f, null, on, 12)).toEqual(Array(4).fill({ ink: "light", soft: true }));
});
