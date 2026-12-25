import { expect, test } from "vitest";
import { wholeSize } from "./whole.ts";

test("the kept picture is 4,096 wide, and smaller where the window is tall", () => {
  expect(wholeSize({ w: 1220, h: 836 })).toMatchObject({ width: 4096, height: 2806 });
  const tall = wholeSize({ w: 400, h: 1900 });
  expect(tall.height).toBeLessThanOrEqual(8192);
  expect(tall.width / tall.height).toBeCloseTo(400 / 1900, 2);
  for (const box of [
    { w: 688, h: 420 },
    { w: 3000, h: 1600 },
    { w: 900, h: 2400 },
  ]) {
    const { width, height, scale } = wholeSize(box);
    expect(width * height).toBeLessThanOrEqual(32 * 1024 * 1024);
    expect(Math.max(width, height)).toBeLessThanOrEqual(8192);
    expect(Math.abs(width - box.w * scale)).toBeLessThan(1);
  }
});

test("it is 4,096 wide in every window it fits, not one pixel less for how the sum comes out", () => {
  for (let w = 300; w <= 2600; w += 0.5)
    expect(wholeSize({ w, h: w * 0.7 })).toMatchObject({ width: 4096 });
});
