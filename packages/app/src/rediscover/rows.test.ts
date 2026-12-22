import { describe, expect, it } from "vitest";
import { ROWS_GAP, rowsOf } from "./rows.ts";

const long = (row: { w: number }[]) =>
  row.reduce((sum, t) => sum + t.w, 0) + ROWS_GAP * (row.length - 1);
const sizes = (ratios: number[], room: { w: number; h: number }) =>
  rowsOf(ratios, room).map((r) => r.length);

// The seven of the drawing: three upright, one wide, three upright.
const SEVEN = [0.7, 0.68, 0.7, 1.52, 0.68, 0.72, 0.73];

describe("the seven together", () => {
  it("keeps their order, one height, and stays in the room", () => {
    const room = { w: 1104, h: 484 };
    const rows = rowsOf(SEVEN, room);
    expect(rows.flat().map((t) => t.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(new Set(rows.flat().map((t) => t.h)).size).toBe(1);
    for (const row of rows) expect(long(row)).toBeLessThanOrEqual(room.w);
    expect((rows[0]?.[0]?.h ?? 0) * rows.length + ROWS_GAP).toBeLessThanOrEqual(room.h);
    expect(rows).toHaveLength(2);
  });

  it("takes more rows in a narrow window and fewer in a low one", () => {
    expect(sizes(SEVEN, { w: 620, h: 520 }).length).toBeGreaterThan(2);
    expect(sizes(SEVEN, { w: 1600, h: 220 })).toEqual([7]);
  });

  it("lays three in one row", () => {
    expect(sizes([0.7, 1.5, 1], { w: 1104, h: 484 })).toEqual([3]);
  });

  it("does not let one very wide or very tall save shrink the others", () => {
    const [wide] = rowsOf([8, 0.7, 0.7], { w: 1104, h: 484 });
    expect(wide?.[0]?.h).toBeGreaterThan(200);
    const [tall] = rowsOf([0.05, 0.7, 0.7], { w: 1104, h: 484 });
    expect(tall?.[0]?.w).toBeGreaterThan(80);
  });

  it("takes a size nobody knows as a square, and nothing as nothing", () => {
    expect(rowsOf([Number.NaN], { w: 500, h: 200 })).toEqual([[{ index: 0, w: 200, h: 200 }]]);
    expect(rowsOf([], { w: 500, h: 200 })).toEqual([]);
  });

  it("gives every row an even length, so that it is centered on whole pixels", () => {
    for (let w = 500; w < 1500; w += 7)
      for (const row of rowsOf(SEVEN, { w, h: 484 })) expect(long(row) % 2).toBe(0);
  });

  it("scrolls rather than draw them too small to see", () => {
    expect(rowsOf(SEVEN, { w: 300, h: 60 }).flat()[0]?.h).toBe(96);
  });
});
