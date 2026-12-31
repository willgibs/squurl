import { describe, expect, it } from "vitest";
import { driftOf, placeOf } from "./place.ts";

const VIEW = { w: 1280, h: 800 };

describe("where a thing stands", () => {
  it("shows a picture whole, as large as the window lets it, with room for its drift", () => {
    for (const size of [
      { w: 4000, h: 3000 },
      { w: 3000, h: 4000 },
      { w: 9000, h: 700 },
      { w: 1000, h: 2900 },
    ]) {
      const p = placeOf(size, VIEW);
      expect(p.travel).toBe(0);
      expect(p.w / p.h).toBeCloseTo(size.w / size.h, 1);
      expect(Math.min(p.x, p.y)).toBeGreaterThan(driftOf(VIEW));
      expect(Math.min(p.x, p.y)).toBeLessThan(50);
    }
  });

  it("draws a small one twice its size and no larger", () => {
    expect(placeOf({ w: 160, h: 120 }, VIEW)).toMatchObject({ w: 320, h: 240, x: 480, y: 280 });
  });

  it("has a tall page go up until its foot stands where its top stood", () => {
    const p = placeOf({ w: 1290, h: 4658 }, VIEW);
    expect(p.travel).toBeGreaterThan(0);
    expect(p.y + p.h - p.travel).toBe(VIEW.h - p.y);
    expect(p.w).toBeLessThan(VIEW.w * 0.7);
  });
});
