// The curve that `by_likeness` is laid along: it reaches all of the square and never jumps.
import { expect, test } from "vitest";
import { curvePlace } from "./likeness-order.ts";

const walk = (count: number) =>
  Array.from({ length: count }, (_, i) => curvePlace((i + 0.5) / count));

test("each step of the curve goes to the cell beside", () => {
  const cells = walk(32 * 32);
  expect(new Set(cells.map(({ x, y }) => `${Math.floor(x * 32)} ${Math.floor(y * 32)}`)).size).toBe(
    32 * 32,
  );
  for (const [i, at] of cells.slice(1).entries()) {
    const from = cells[i] as { x: number; y: number };
    expect(Math.hypot(at.x - from.x, at.y - from.y) * 32).toBeCloseTo(1, 1);
  }
});

test("one picture more moves every other by a step at most", () => {
  const [before, after] = [walk(500), walk(501)];
  const step = 1 / Math.sqrt(500);
  before.forEach((at, i) => {
    // The new one stands in the middle.
    const to = after[i < 250 ? i : i + 1] as { x: number; y: number };
    expect(Math.hypot(at.x - to.x, at.y - to.y)).toBeLessThan(2 * step);
  });
});

test("the ends are the square's own", () => {
  expect(curvePlace(0).x).toBeLessThan(0.01);
  expect(curvePlace(0).y).toBeLessThan(0.01);
  expect(curvePlace(1)).toEqual(curvePlace(1 - 1e-9));
});
