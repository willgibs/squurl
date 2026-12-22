// The layout rule against conformance/layout-pairs.json (the list the Swift core's test reads too),
// and what the rule promises, checked on the boxes alone: whole pictures, even rows that all fill
// the width, no short last row, the order kept, nothing on top of anything, and a second time
// changes nothing.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  type BoardLayoutName,
  boundsOf,
  hundredth,
  type LayoutBox,
  type LayoutThing,
  layoutBoxes,
  newItem,
  placeAgain,
  placeNew,
  readingOrder,
  sizeOf,
} from "./board-layout.ts";

type Four = [number, number, number, number];
interface Case {
  name: string;
  layout: BoardLayoutName;
  gap: number;
  frame?: Four;
  pictures: ([number, number] | null)[];
  boxes: Four[];
  frameHeight?: number;
}
interface NewCase extends Case {
  at?: [number, number];
  bounds?: Four;
  held?: Four;
  pictures: [number, number][];
}
interface AgainCase extends Case {
  order: "place" | "given";
  now: Four[];
  reads: number[];
}
const list = JSON.parse(
  readFileSync(new URL("../conformance/layout-pairs.json", import.meta.url), "utf8"),
) as { sizes: Four[]; new: NewCase[]; again: AgainCase[] };

const box = ([x, y, w, h]: Four): LayoutBox => ({ x, y, w, h });
const four = (b: LayoutBox): Four => [b.x, b.y, b.w, b.h];
const maybe = (f: Four | undefined) => (f ? box(f) : undefined);
const right = (b: LayoutBox) => b.x + b.w;
const bottom = (b: LayoutBox) => b.y + b.h;
/** Rounding to a hundredth moves an edge by half of one, so two edges by one. */
const NEAR = 0.011;

test("a new item is 400 by 300 large, in its own shape", () => {
  for (const [width, height, w, h] of list.sizes) {
    expect(sizeOf(newItem(width, height))).toEqual({ w, h });
  }
  expect(sizeOf(newItem(0, 0))).toEqual({ w: 400, h: 300 });
});

test("a hundredth is rounded halves up, below 0 too", () => {
  expect([0.125, -0.125, 2.375, -2.375].map(hundredth)).toEqual([0.13, -0.12, 2.38, -2.37]);
});

describe("new things are placed as the shared list says", () => {
  test.each(list.new.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const things = c.pictures.map(([w, h]) => newItem(w, h));
    const placed = placeNew(c.layout, things, c.gap, {
      at: c.at && { x: c.at[0], y: c.at[1] },
      bounds: maybe(c.bounds),
      frame: maybe(c.frame),
      held: maybe(c.held),
    });
    expect(placed.boxes.map(four)).toEqual(c.boxes);
    expect(placed.frameHeight).toBe(c.frameHeight);
    promises(c.layout, things, placed.boxes, c.gap);
    // Never on top of what is there, unless the caller chose the place.
    const there = c.held ?? (c.frame ? undefined : c.bounds);
    if (there && !c.at) for (const b of placed.boxes) expect(apart(b, box(there))).toBe(true);
    if (c.frame) for (const b of placed.boxes) inside(b, c.frame, placed.frameHeight ?? 0, c.gap);
  });
});

describe("things are arranged as the shared list says", () => {
  test.each(list.again.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const now = c.now.map(box);
    const order = c.order === "given" ? now.map((_, i) => i) : readingOrder(c.layout, now);
    expect(order).toEqual(c.reads);
    const things = order.map((i): LayoutThing => {
      const b = now[i] as LayoutBox;
      const picture = c.pictures[i];
      return { ratio: picture ? picture[0] / picture[1] : b.w / b.h, area: b.w * b.h };
    });
    const placed = placeAgain(
      c.layout,
      things,
      order.map((i) => now[i] as LayoutBox),
      c.gap,
      maybe(c.frame),
    );
    expect(placed.boxes.map(four)).toEqual(order.map((i) => c.boxes[i]));
    expect(placed.frameHeight).toBe(c.frameHeight);
    promises(c.layout, things, placed.boxes, c.gap);
    if (c.name.includes("nothing moves")) expect(c.boxes).toEqual(c.now);
  });
});

test("the promises hold for a thousand boards of any shape, and a second time changes nothing", () => {
  let seed = 11;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let n = 0; n < 1000; n++) {
    const layout = (["rows", "columns", "grid"] as const)[n % 3] as BoardLayoutName;
    const gap = [0, 8, 16, 40][Math.floor(random() * 4)] as number;
    const things = Array.from({ length: 1 + Math.floor(random() * 40) }, () =>
      newItem(200 + Math.floor(random() * 1800), 200 + Math.floor(random() * 1800)),
    );
    const w = 200 + Math.floor(random() * 900);
    const h = things.reduce((sum, t) => sum + t.area, 0) / w;
    const inFrame = random() < 0.4;
    const first = layoutBoxes(layout, things, gap, inFrame ? { w, h } : undefined);
    promises(layout, things, first, gap);
    const again = layoutBoxes(
      layout,
      things.map((t, i) => ({ ...t, area: (first[i] as LayoutBox).w * (first[i] as LayoutBox).h })),
      gap,
      inFrame ? { w, h: (boundsOf(first) as LayoutBox).h } : undefined,
    );
    expect(again, `${layout} ${things.length} gap ${gap} ${inFrame ? w : "free"}`).toEqual(first);
  }
});

function apart(a: LayoutBox, b: LayoutBox): boolean {
  return (
    right(a) <= b.x + NEAR ||
    right(b) <= a.x + NEAR ||
    bottom(a) <= b.y + NEAR ||
    bottom(b) <= a.y + NEAR
  );
}

function inside(b: LayoutBox, [x, y, w]: Four, height: number, gap: number): void {
  expect(b.x).toBeGreaterThanOrEqual(x + gap - NEAR);
  expect(right(b)).toBeLessThanOrEqual(x + w - gap + NEAR);
  expect(b.y).toBeGreaterThanOrEqual(y + gap - NEAR);
  expect(bottom(b)).toBeLessThanOrEqual(y + height - gap + NEAR);
}

/** What every layout promises, read from the boxes without asking how they were made. */
function promises(
  layout: BoardLayoutName,
  things: readonly LayoutThing[],
  placed: readonly LayoutBox[],
  gap: number,
): void {
  // Columns are rows on their side.
  const turned = layout === "columns";
  const boxes = turned ? placed.map((b) => ({ x: b.y, y: b.x, w: b.h, h: b.w })) : placed;
  const all = boundsOf(boxes) as LayoutBox;
  expect(boxes).toHaveLength(things.length);
  boxes.forEach((b, i) => {
    // Whole: the box has the picture's shape, as far as a hundredth of a pixel can say.
    const ratio = (things[i] as LayoutThing).ratio;
    const shape = turned ? 1 / ratio : ratio;
    expect(Math.abs(b.w - b.h * shape)).toBeLessThanOrEqual(NEAR * (1 + shape));
  });
  // In order: they are read back in the order they were given.
  expect(readingOrder(layout, placed)).toEqual(things.map((_, i) => i));

  // Rows: a thing starts a new row when it does not start to the right of the one before.
  const rows: LayoutBox[][] = [];
  for (const b of boxes) {
    const row = rows.at(-1);
    const last = row?.at(-1);
    if (row && last && b.x >= right(last) + gap - NEAR) row.push(b);
    else rows.push([b]);
  }
  for (const [k, row] of rows.entries()) {
    if (layout === "grid") {
      // Equal cells: every picture's middle is in the middle of its share of the width, and no row
      // holds two fewer than another.
      const counts = rows.map((r) => r.length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      const middle = (row[0] as LayoutBox).y + (row[0] as LayoutBox).h / 2;
      for (const b of row) expect(Math.abs(b.y + b.h / 2 - middle)).toBeLessThanOrEqual(NEAR * 2);
    } else {
      // Even: one height in a row, one gap between things, and every row fills the same width, the
      // last one too.
      for (const [i, b] of row.entries()) {
        expect(Math.abs(b.h - (row[0] as LayoutBox).h)).toBeLessThanOrEqual(NEAR);
        const next = row[i + 1];
        if (next) expect(Math.abs(next.x - right(b) - gap)).toBeLessThanOrEqual(NEAR);
      }
      expect(Math.abs((row[0] as LayoutBox).x - all.x)).toBeLessThanOrEqual(NEAR);
      expect(Math.abs(right(row.at(-1) as LayoutBox) - right(all))).toBeLessThanOrEqual(NEAR);
    }
    const below = rows[k + 1];
    if (below) {
      const lowest = Math.max(...row.map(bottom));
      expect(Math.min(...below.map((b) => b.y))).toBeGreaterThanOrEqual(lowest + gap - NEAR * 2);
    }
  }
}
