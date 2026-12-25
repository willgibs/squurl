import { setPageZoom } from "@squurl/canvas/density";
import { afterEach, describe, expect, it } from "vitest";
import { coverRect, LENS, middleOf, pickPlace, pixelAt } from "./pick.ts";

describe("where the lens stands", () => {
  const HEIGHT = 24 + 8 + LENS;
  afterEach(() => setPageZoom(1));
  it("stands as near the point with a larger text, which the lens does not grow with", () => {
    setPageZoom(1.5);
    expect(pickPlace({ x: 600, y: 500 }, 1200).y).toBe(Math.round(500 - 16 - 24 - 8 - LENS / 1.5));
  });
  it("stands over the point, its value on top, and clear of the pointer", () => {
    expect(pickPlace({ x: 600, y: 500 }, 1200)).toEqual({
      x: 600,
      y: 500 - 16 - HEIGHT,
      below: false,
    });
  });
  it("turns under the point where the window ends above it", () => {
    expect(pickPlace({ x: 600, y: 16 + HEIGHT + 8 }, 1200).below).toBe(false);
    expect(pickPlace({ x: 600, y: 16 + HEIGHT + 7 }, 1200)).toEqual({
      x: 600,
      y: 16 + HEIGHT + 7 + 16,
      below: true,
    });
  });
  it("never leaves the window at its sides", () => {
    for (const x of [0, 5, 69]) expect(pickPlace({ x, y: 500 }, 1200).x).toBe(70);
    for (const x of [1131, 1200]) expect(pickPlace({ x, y: 500 }, 1200).x).toBe(1130);
  });
});

describe("the pixel under a point", () => {
  const at = { x: 100, y: 50, w: 200, h: 100 };
  it("is the one that is drawn there", () => {
    expect(pixelAt({ x: 100, y: 50 }, at, 1000, 500)).toEqual({ x: 0, y: 0 });
    expect(pixelAt({ x: 200, y: 100 }, at, 1000, 500)).toEqual({ x: 500, y: 250 });
  });
  it("is the last one at the far edges, and never one beside the picture", () => {
    expect(pixelAt({ x: 300, y: 150 }, at, 1000, 500)).toEqual({ x: 999, y: 499 });
    expect(pixelAt({ x: 90, y: 400 }, at, 1000, 500)).toEqual({ x: 0, y: 499 });
  });
  it("comes back from its own middle, however small it is drawn", () => {
    for (const x of [0, 1, 333, 6999])
      expect(pixelAt(middleOf({ x, y: 7 }, at, 7000, 3500), at, 7000, 3500)).toEqual({ x, y: 7 });
  });
  it("goes by the picture as it is cut to its place", () => {
    // A picture twice as wide as high, in a square: the middle half of it shows.
    const all = coverRect({ x: 0, y: 0, w: 100, h: 100 }, 400, 200);
    expect(all).toEqual({ x: -50, y: 0, w: 200, h: 100 });
    expect(pixelAt({ x: 0, y: 0 }, all, 400, 200)).toEqual({ x: 100, y: 0 });
    expect(coverRect(at, 1000, 500)).toEqual(at);
  });
});
