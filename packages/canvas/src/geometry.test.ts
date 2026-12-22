import { describe, expect, it } from "vitest";
import {
  boxToScreen,
  edgePull,
  fitBox,
  type Handle,
  resized,
  scaledWith,
  toBoard,
  toScreen,
  withinReach,
  zoomTo,
} from "./geometry.ts";

const box = { x: 100, y: 200, w: 400, h: 300 };
const size = { w: 1200, h: 780 };
const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe("the viewport", () => {
  it("goes there and back, and zooms about a point", () => {
    const v = { x: 30, y: -40, zoom: 0.5 };
    expect(toBoard(v, toScreen(v, { x: 7, y: 9 }))).toEqual({ x: 7, y: 9 });
    const at = { x: 300, y: 200 };
    const under = toBoard(v, at);
    expect(toBoard(zoomTo(v, at, 3), at).x).toBeCloseTo(under.x, 9);
    expect(zoomTo(v, at, 900).zoom).toBe(8);
  });

  it("fits a board into the room the controls leave, never past 100%", () => {
    const insets = { top: 76, right: 408, bottom: 92, left: 28 };
    const v = fitBox({ x: 0, y: 0, w: 2000, h: 900 }, size, insets);
    const b = boxToScreen(v, { x: 0, y: 0, w: 2000, h: 900 });
    expect(b.x).toBeCloseTo(28, 6);
    expect(b.x + b.w).toBeCloseTo(1200 - 408, 6);
    expect(b.y).toBeGreaterThanOrEqual(76);
    expect(fitBox({ x: 5, y: 5, w: 10, h: 10 }, size, insets).zoom).toBe(1);
  });

  it("never loses what is on the board", () => {
    const v = withinReach({ x: 9000, y: 0, zoom: 1 }, box, size, none);
    expect(boxToScreen(v, box).x).toBe(1200 - 80);
    const inside = { x: 10, y: 10, zoom: 1 };
    expect(withinReach(inside, box, size, none)).toBe(inside);
    expect(withinReach({ x: 9000, y: 0, zoom: 1 }, null, size, none).x).toBe(9000);
  });

  it("scrolls faster the nearer a drag is to the edge, and not at all inside", () => {
    expect(edgePull({ x: 600, y: 400 }, size)).toEqual({ x: 0, y: 0 });
    const near = edgePull({ x: 20, y: 400 }, size).x;
    const at = edgePull({ x: 0, y: 400 }, size).x;
    expect(near).toBeGreaterThan(0);
    expect(at).toBeGreaterThan(near * 2);
    expect(edgePull({ x: 600, y: 900 }, size).y).toBe(-at);
  });
});

describe("resizing", () => {
  it.each<[Handle, object]>([
    ["se", { x: 100, y: 200, w: 410, h: 320 }],
    ["nw", { x: 110, y: 220, w: 390, h: 280 }],
    ["ne", { x: 100, y: 220, w: 410, h: 280 }],
    ["e", { x: 100, y: 200, w: 410, h: 300 }],
    ["n", { x: 100, y: 220, w: 400, h: 280 }],
  ])("%s moves its own edges only", (h, to) => {
    expect(resized(box, h, 10, 20)).toEqual(to);
  });

  it("keeps the shape, the opposite corner and a least size", () => {
    const b = resized(box, "nw", -40, 0, { ratio: 4 / 3 });
    expect(b.w / b.h).toBeCloseTo(4 / 3, 9);
    expect([b.x + b.w, b.y + b.h]).toEqual([500, 500]);
    const small = resized(box, "se", -900, -900, { ratio: 4 / 3 });
    expect(Math.min(small.w, small.h)).toBeCloseTo(8, 9);
    expect(small.w / small.h).toBeCloseTo(4 / 3, 9);
  });

  it("from the center grows both ways", () => {
    expect(resized(box, "se", 10, 10, { fromCenter: true })).toEqual({
      x: 90,
      y: 190,
      w: 420,
      h: 320,
    });
  });

  it("carries what is inside along", () => {
    const to = { x: 0, y: 0, w: 200, h: 150 };
    expect(scaledWith({ x: 300, y: 350, w: 100, h: 50 }, box, to)).toEqual({
      x: 100,
      y: 75,
      w: 50,
      h: 25,
    });
    // Things in one upright line have no width to scale by.
    expect(
      scaledWith(
        { x: 5, y: 0, w: 0, h: 10 },
        { x: 5, y: 0, w: 0, h: 10 },
        { x: 5, y: 0, w: 0, h: 20 },
      ),
    ).toEqual({ x: 5, y: 0, w: 0, h: 20 });
  });
});
