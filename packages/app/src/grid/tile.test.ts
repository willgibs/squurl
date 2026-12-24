import { expect, test } from "vitest";
import { pictureOnTile, roomOn } from "./tile.ts";

test("a logo has room on its card, a photograph fills it", () => {
  for (const tile of [0x2c2c2e, "#f0f0ee"])
    expect(roomOn(tile)).toEqual({ objectFit: "contain", scale: 0.88 });
  for (const color of [0x9e826d, "#ffffff", "", null, undefined])
    expect(roomOn(color)).toBeUndefined();
});

test("its flight starts from where it is drawn: in the middle, in its own shape", () => {
  const at = pictureOnTile({ x: 100, y: 40, w: 200, h: 50 });
  expect(at.w / at.h).toBeCloseTo(4);
  expect(at.x + at.w / 2).toBeCloseTo(200);
  expect(at.y + at.h / 2).toBeCloseTo(65);
  expect(at.w).toBeCloseTo(176);
});
