import { describe, expect, it } from "vitest";
import { fitRect } from "./morph.ts";

describe("fitRect", () => {
  it("never gives an empty rect, so the flight never scales by a division by zero", () => {
    for (const natural of [
      { w: 1, h: 1e12 },
      { w: 1e12, h: 1 },
      { w: Number.POSITIVE_INFINITY, h: 100 },
      { w: Number.NaN, h: 0 },
    ]) {
      const r = fitRect(natural, { w: 1200, h: 800 });
      expect(r.w).toBeGreaterThanOrEqual(1);
      expect(r.h).toBeGreaterThanOrEqual(1);
      expect(Object.values(r).every(Number.isFinite)).toBe(true);
    }
  });

  it("fits a square into the viewport", () => {
    expect(fitRect({ w: 1, h: 1 }, { w: 1200, h: 800 })).toEqual({ x: 240, y: 40, w: 720, h: 720 });
  });
});
