import { describe, expect, it } from "vitest";
import { between, flight, flightTime } from "./flight.ts";
import { fitBox, toBoard, type Viewport } from "./geometry.ts";

const size = { w: 1200, h: 800 };
const none = { top: 0, right: 0, bottom: 0, left: 0 };
const on = (x: number, y: number, w = 600, h = 400): Viewport =>
  fitBox({ x, y, w, h }, size, none, 8);
const middle = (v: Viewport) => toBoard(v, { x: size.w / 2, y: size.h / 2 });
const steps = Array.from({ length: 101 }, (_, i) => i / 100);

describe("a flight", () => {
  it.each([
    ["to the side", on(0, 0), on(700, 0)],
    ["far, and to something smaller", on(0, 0), on(9000, 4000, 200, 130)],
    ["to something inside it", on(0, 0), on(100, 100, 150, 100)],
    ["straight nearer", on(0, 0), on(200, 133.33, 200, 133.34)],
    ["nowhere", on(0, 0), on(0, 0)],
  ])("begins and ends exactly where it should: %s", (_name, a, b) => {
    const f = flight(a, b, size);
    expect(f.at(0)).toEqual(a);
    expect(f.at(1)).toEqual(b);
    for (const [near, end] of [
      [f.at(1e-6), a],
      [f.at(1 - 1e-6), b],
    ] as const) {
      expect(near.zoom).toBeCloseTo(end.zoom, 3);
      expect(middle(near).x).toBeCloseTo(middle(end).x, 1);
      expect(middle(near).y).toBeCloseTo(middle(end).y, 1);
    }
    expect(flightTime(f)).toBeGreaterThanOrEqual(500);
    expect(flightTime(f)).toBeLessThanOrEqual(1500);
  });

  it("lifts higher the further it goes, and takes longer", () => {
    const lift = (x: number) => {
      const f = flight(on(0, 0), on(x, 0), size);
      return { f, high: Math.min(...steps.map((s) => f.at(s).zoom)) };
    };
    const [near, far] = [lift(640), lift(6000)];
    // Both places are in sight for a moment, and the near one hardly shrinks.
    expect(near.high).toBeGreaterThan(on(0, 0).zoom * 0.7);
    expect(far.high).toBeLessThan(near.high / 2);
    expect(flightTime(far.f)).toBeGreaterThan(flightTime(near.f));
  });

  it("goes straight, never back", () => {
    const f = flight(on(0, 0), on(3000, 1500), size);
    const xs = steps.map((s) => middle(f.at(s)).x);
    for (const [i, x] of xs.entries()) if (i > 0) expect(x).toBeGreaterThanOrEqual(xs[i - 1] ?? 0);
    const at = middle(f.at(0.4));
    const [a, b] = [middle(on(0, 0)), middle(on(3000, 1500))];
    expect((at.y - a.y) / (at.x - a.x)).toBeCloseTo((b.y - a.y) / (b.x - a.x), 4);
  });

  it("is left for another one from either of them", () => {
    const [a, b] = [on(0, 0), on(300, 200, 300, 200)];
    expect(between(a, b, 0, size).x).toBeCloseTo(a.x, 6);
    expect(between(a, b, 1, size).zoom).toBeCloseTo(b.zoom, 6);
  });
});
