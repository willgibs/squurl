import { expect, test } from "vitest";
import { pictureOnTile, roomOn, wholeOn } from "./tile.ts";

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

test("in a place of any shape it is whole, as large as the card's own rule has it there", () => {
  // A word six times as wide as high, in a place three times as wide: all of its width is in it.
  const word = wholeOn({ w: 600, h: 100 }, 3);
  expect(word.w).toBeCloseTo(0.88);
  expect(word.h).toBeCloseTo(0.44);
  expect(word.x).toBeCloseTo(0.06);
  expect(word.y).toBeCloseTo(0.28);
  // In a place of its own shape as on its card.
  const card = pictureOnTile({ x: 0, y: 0, w: 1, h: 1 });
  for (const [side, v] of Object.entries(wholeOn({ w: 640, h: 360 }, 640 / 360)))
    expect(v).toBeCloseTo(card[side as keyof typeof card]);
  const tall = wholeOn({ w: 100, h: 400 }, 1);
  expect(tall.h).toBeCloseTo(0.88);
  expect(tall.w).toBeCloseTo(0.22);
});
