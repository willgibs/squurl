import { expect, test } from "vitest";
import {
  gapFor,
  layPicture,
  layWall,
  litMove,
  litNear,
  type WallThings,
  wallAt,
  wallMove,
  wallOrder,
  wallParts,
  wallRect,
} from "./layout.ts";

/** Things with shapes and colors that are the same at every run. */
function things(count: number, seed = 1): WallThings {
  let s = seed;
  const next = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const make = (of: () => number) => Float32Array.from({ length: count }, of);
  return {
    count,
    aspect: make(() => 0.5 + next() * 1.6),
    across: make(() => next() * 10),
    light: make(next),
  };
}
const BOX = { w: 1220, h: 836 };

test.each([60, 300, 8000, 50_000])("%i things fill the box to its edges", (n) => {
  const w = layWall(things(n), BOX);
  let area = 0;
  for (let i = 0; i < n; i++) {
    const r = wallRect(w, i);
    expect(r.x).toBeGreaterThanOrEqual(-0.01);
    expect(r.x + r.w).toBeLessThanOrEqual(BOX.w + 0.1);
    expect(r.y + r.h).toBeLessThanOrEqual(BOX.h + 0.1);
    area += (r.w + w.gap) * (r.h + w.gap);
  }
  // Each has its gap at the right and below, but for the last column and the foot of each.
  expect(area / ((BOX.w + w.gap) * (BOX.h + w.gap))).toBeCloseTo(1, 2);
  for (const rows of w.columns) {
    const last = wallRect(w, rows.at(-1) as number);
    expect(last.y + last.h).toBeCloseTo(BOX.h, 0);
  }
});

test.each([1, 2, 3, 5, 12, 24])("%i things stand whole in the middle of the box", (n) => {
  const w = layWall(things(n), BOX);
  let [left, top, right, foot] = [BOX.w, BOX.h, 0, 0];
  for (let i = 0; i < n; i++) {
    const r = wallRect(w, i);
    [left, top] = [Math.min(left, r.x), Math.min(top, r.y)];
    [right, foot] = [Math.max(right, r.x + r.w), Math.max(foot, r.y + r.h)];
  }
  expect(left).toBeGreaterThanOrEqual(-0.01);
  expect(top).toBeGreaterThanOrEqual(-0.01);
  expect(left).toBeCloseTo(BOX.w - right, 1);
  expect(top).toBeCloseTo(BOX.h - foot, 1);
  // One way or the other it reaches the edges.
  expect(Math.min(left, top)).toBeLessThan(0.1);
});

test("things keep their shapes: a tenth is the most that is cut, and of many hardly anything", () => {
  for (const n of [1, 2, 5, 12, 24, 60, 300, 8000]) {
    const { stretch } = layWall(things(n), BOX);
    expect(Math.abs(Math.log(stretch))).toBeLessThan(n < 60 ? 0.0954 : 0.06);
  }
});

test("a long page or a banner is cut to a shape that can be seen", () => {
  const t = things(400);
  t.aspect[0] = 0.02;
  t.aspect[1] = 40;
  const w = layWall(t, BOX);
  const [page, banner] = [wallRect(w, 0), wallRect(w, 1)];
  expect(page.h / page.w).toBeLessThan(3.2);
  expect(banner.w / banner.h).toBeLessThan(3.2);
});

test("a column goes from light to dark, and the columns from the first color to the last", () => {
  const t = things(8000);
  const w = layWall(t, BOX);
  for (const rows of w.columns)
    for (let k = 1; k < rows.length; k++)
      expect(t.light[rows[k] as number]).toBeLessThanOrEqual(
        t.light[rows[k - 1] as number] as number,
      );
  const mean = (rows: Int32Array) =>
    rows.reduce((sum, r) => sum + (t.across[r] as number), 0) / rows.length;
  expect(mean(w.columns[0] as Int32Array)).toBeLessThan(1);
  expect(mean(w.columns.at(-1) as Int32Array)).toBeGreaterThan(9);
});

test("many of one color are one group: its light ones stand over its dark ones in every column", () => {
  const t = things(4000);
  // Half of them are plain grays, given in their order: from white to black.
  for (let i = 2000; i < 4000; i++) {
    t.across[i] = 9.5;
    t.light[i] = 1 - (i - 2000) / 2000;
  }
  const w = layWall(t, BOX);
  const gray = w.columns.filter((rows) => rows.every((r) => r >= 2000));
  expect(gray.length).toBeGreaterThan(20);
  for (const rows of gray) {
    expect(t.light[rows[0] as number]).toBeGreaterThan(0.9);
    expect(t.light[rows.at(-1) as number]).toBeLessThan(0.1);
  }
  // And no column is much wider than another.
  const wide = [...w.columnW].sort((a, b) => a - b);
  expect((wide.at(-1) as number) / (wide[0] as number)).toBeLessThan(1.35);
});

test("one more thing moves the others by little", () => {
  const t = things(4000);
  const more: WallThings = {
    count: 4001,
    aspect: Float32Array.from([...t.aspect, 1]),
    across: Float32Array.from([...t.across, 5]),
    light: Float32Array.from([...t.light, 0.5]),
  };
  const [a, b] = [layWall(t, BOX), layWall(more, BOX)];
  const moved = Array.from({ length: 4000 }, (_, i) =>
    Math.abs(wallRect(a, i).x - wallRect(b, i).x),
  ).sort((x, y) => x - y);
  expect(moved[2000]).toBeLessThan(20);
});

test("every thing is found where it stands, and a gap belongs to a neighbor", () => {
  const w = layWall(things(300), BOX);
  for (let i = 0; i < 300; i++) {
    const r = wallRect(w, i);
    expect(wallAt(w, r.x + r.w / 2, r.y + r.h / 2)).toBe(i);
  }
  for (const rows of w.columns)
    for (let k = 1; k < rows.length; k++) {
      const [above, below] = [rows[k - 1] as number, rows[k] as number];
      const r = wallRect(w, above);
      expect([above, below]).toContain(wallAt(w, r.x + r.w / 2, r.y + r.h + w.gap / 2));
    }
  expect(wallAt(w, -1, 10)).toBe(-1);
  expect(wallAt(w, 10, BOX.h + 1)).toBe(-1);
});

test("arrows go along a column and to what is level beside, and stop at the edges", () => {
  const w = layWall(things(300), BOX);
  const first = wallMove(w, 5, "home");
  expect(wallMove(w, first, "up")).toBe(first);
  expect(wallMove(w, first, "left")).toBe(first);
  const last = wallMove(w, 5, "end");
  expect(wallMove(w, last, "down")).toBe(last);
  expect(wallMove(w, last, "right")).toBe(last);
  for (let i = 0; i < 300; i++) {
    const right = wallMove(w, i, "right");
    if (right === i) continue;
    const [a, b] = [wallRect(w, i), wallRect(w, right)];
    const middle = a.y + a.h / 2;
    expect(b.y).toBeLessThanOrEqual(middle);
    expect(b.y + b.h + w.gap).toBeGreaterThanOrEqual(middle);
  }
});

test("in reading order every thing comes once, or those alone that a search lit", () => {
  const w = layWall(things(300), BOX);
  const all = [...wallOrder(w, null)];
  expect([...all].sort((a, b) => a - b)).toEqual(Array.from({ length: 300 }, (_, i) => i));
  expect(all[0]).toBe(wallMove(w, 0, "home"));
  expect(all.at(-1)).toBe(wallMove(w, 0, "end"));
  const lit = new Set([4, 90, 211, 299]);
  expect([...wallOrder(w, lit)]).toEqual(all.filter((i) => lit.has(i)));
});

test("under a search the arrows reach every lit thing, never another, and never turn round", () => {
  const w = layWall(things(300), BOX);
  const lit = wallOrder(w, new Set([4, 90, 211, 299, 17, 160]));
  const middle = (i: number) => {
    const r = wallRect(w, i);
    return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  };
  const ways = ["left", "right", "up", "down"] as const;
  const reached = new Set([litMove(w, lit, -1, "right")]);
  for (const i of reached)
    for (const way of ways) {
      const to = litMove(w, lit, i, way);
      expect(lit).toContain(to);
      reached.add(to);
      if (to === i) continue;
      const [a, b] = [middle(i), middle(to)];
      if (way === "left") expect(b.x).toBeLessThan(a.x);
      if (way === "right") expect(b.x).toBeGreaterThan(a.x);
      if (way === "up") expect(b.y).toBeLessThan(a.y);
      if (way === "down") expect(b.y).toBeGreaterThan(a.y);
    }
  expect(reached.size).toBe(lit.length);
  expect(litMove(w, lit, 4, "home")).toBe(lit[0]);
  expect(litMove(w, lit, 4, "end")).toBe(lit.at(-1));
  expect(litMove(w, new Int32Array(0), 4, "left")).toBe(-1);
});

test.each([60, 8000, 50_000])("of %i, those brought in one go stand in one place", (n) => {
  const w = layWall(things(n), BOX);
  const order = wallParts(w, 64);
  expect(new Set(order).size).toBe(n);
  let widest = 0;
  for (let from = 0; from + 64 <= n; from += 64) {
    const xs = [...order.subarray(from, from + 64)].map((i) => wallRect(w, i).x);
    widest += Math.max(...xs) - Math.min(...xs);
  }
  // Far less than the whole width: a part, or the end of one and the beginning of the next.
  if (n > 1000) expect(widest / Math.floor(n / 64)).toBeLessThan(BOX.w / 3);
});

test("the lit thing nearest to a point is the one under it, or the closest beside", () => {
  const w = layWall(things(300), BOX);
  const lit = wallOrder(w, new Set([4, 90, 211]));
  for (const i of lit) {
    const r = wallRect(w, i);
    expect(litNear(w, lit, r.x + r.w / 2, r.y + r.h / 2)).toBe(i);
  }
  const far = (i: number, x: number, y: number) => {
    const r = wallRect(w, i);
    return Math.hypot(Math.max(r.x - x, x - r.x - r.w, 0), Math.max(r.y - y, y - r.y - r.h, 0));
  };
  const [x, y] = [BOX.w / 2, BOX.h / 2];
  const got = litNear(w, lit, x, y);
  for (const i of lit) expect(far(got, x, y)).toBeLessThanOrEqual(far(i, x, y));
  expect(litNear(w, new Int32Array(0), x, y)).toBe(-1);
});

test("nothing at all is a wall too", () => {
  const w = layWall(things(0), BOX);
  expect(wallAt(w, 10, 10)).toBe(-1);
  expect(wallMove(w, -1, "down")).toBe(-1);
});

test.each([1, 2, 5, 24, 118, 8000])(
  "in a picture of %i things the margin is the gap, on all four sides, and nothing else is in it",
  (n) => {
    // Every fourth has no picture, and is not among them.
    const all = things(Math.ceil((n * 4) / 3) + 1, 5);
    const rows = Array.from({ length: all.count }, (_, i) => i)
      .filter((i) => i % 4 !== 3)
      .slice(0, n);
    const { box, rects } = layPicture(all, rows, BOX);
    expect(rects.length).toBe(n * 4);
    const at = Array.from({ length: n }, (_, i) => [...rects.subarray(i * 4, i * 4 + 4)]);
    const of = (side: (r: number[]) => number) => at.map(side);
    const least = (v: number[]) => v.reduce((a, b) => Math.min(a, b));
    const margins = [
      least(of(([x = 0]) => x)),
      least(of(([, y = 0]) => y)),
      least(of(([x = 0, , w = 0]) => box.w - x - w)),
      least(of(([, y = 0, , h = 0]) => box.h - y - h)),
    ];
    const gap = gapFor(Math.sqrt((BOX.w * BOX.h) / n));
    for (const margin of margins) expect(margin).toBeCloseTo(gap, 1);
    // Many fill about the room the window has; a few are as large as they are.
    if (n >= 24) expect(Math.abs(box.w / box.h / (BOX.w / BOX.h) - 1)).toBeLessThan(0.1);
  },
);

test("gaps go down with the things and are gone at a few points", () => {
  const sides = [400, 200, 140, 60, 24, 12, 9, 5, 2];
  const gaps = sides.map(gapFor);
  expect(gaps).toEqual([...gaps].sort((a, b) => b - a));
  expect(gaps.at(0)).toBe(16);
  expect(gaps.at(-1)).toBe(0);
});
