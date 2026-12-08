import { describe, expect, it } from "vitest";
import {
  appendRows,
  cardHeight,
  computeLayout,
  contentHeight,
  createLayout,
  hitTest,
  type Layout,
  type LayoutRow,
  naturalSize,
  neighbor,
  pageNeighbor,
  queryRect,
  rectOf,
} from "./layout.ts";

function rows(n: number, seed = 1): LayoutRow<number>[] {
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  return Array.from({ length: n }, (_, i) => [
    i,
    400 + Math.floor(rnd() * 1600),
    200 + Math.floor(rnd() * 2400),
    0x808080,
  ]);
}

function bruteQuery(l: Layout, x0: number, y0: number, x1: number, y1: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < l.count; i++) {
    const r = rectOf(l, i);
    if (r.x < x1 && r.x + r.w > x0 && r.y < y1 && r.y + r.h > y0) out.push(i);
  }
  return out;
}

describe("layout", () => {
  it("places each item in the shortest column, ties to the left", () => {
    const l = computeLayout<number>(
      [
        [1, 100, 100, 0],
        [2, 100, 50, 0],
        [3, 100, 100, 0],
        [4, 100, 10, 0],
      ],
      3,
      10,
      320,
    );
    // columns: width 100, x = 0, 110, 220
    expect(rectOf(l, 0)).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    expect(rectOf(l, 1)).toEqual({ x: 110, y: 0, w: 100, h: 50 });
    expect(rectOf(l, 2)).toEqual({ x: 220, y: 0, w: 100, h: 100 });
    expect(rectOf(l, 3)).toEqual({ x: 110, y: 60, w: 100, h: 10 });
    expect(contentHeight(l)).toBe(100);
  });

  it("uses whole pixels and never overlaps", () => {
    const l = computeLayout(rows(2000), 7, 12, 1333);
    for (let i = 0; i < l.count; i++) {
      const r = rectOf(l, i);
      for (const v of [r.x, r.y, r.w, r.h]) expect(Number.isInteger(v)).toBe(true);
    }
    for (let c = 0; c < l.cols; c++) {
      const list = l.columns[c] as Int32Array;
      for (let p = 1; p < (l.colLen[c] as number); p++) {
        const a = rectOf(l, list[p - 1] as number);
        const b = rectOf(l, list[p] as number);
        expect(b.y).toBe(a.y + a.h + 12);
      }
    }
  });

  it("is prefix-stable: appending pages never moves earlier items", () => {
    const all = rows(3000);
    const whole = computeLayout(all, 5, 12, 1200);
    const paged = createLayout(5, 12, 1200, 10);
    for (let p = 0; p < 3000; p += 700) appendRows(paged, all.slice(p, p + 700));
    expect(paged.count).toBe(3000);
    expect(Array.from(paged.rects.subarray(0, 12000))).toEqual(
      Array.from(whole.rects.subarray(0, 12000)),
    );
  });

  it("falls back to square cards for degenerate sizes", () => {
    expect(cardHeight(200, 0, 100)).toBe(200);
    expect(cardHeight(200, 100, 0)).toBe(200);
    expect(cardHeight(200, 1000, 1)).toBe(1);
  });

  it("gives an unsized item (0 by 0 until ingest measures it) a square natural size", () => {
    expect(cardHeight(200, 0, 0)).toBe(200);
    expect(cardHeight(200, Number.NaN, Number.NaN)).toBe(200);
    expect(cardHeight(200, -4, 3)).toBe(200);
    expect(naturalSize(0, 0)).toEqual({ w: 1, h: 1 });
    expect(naturalSize(0, 100)).toEqual({ w: 1, h: 1 });
    expect(naturalSize(Number.POSITIVE_INFINITY, 100)).toEqual({ w: 1, h: 1 });
    expect(naturalSize(640, 480)).toEqual({ w: 640, h: 480 });
  });

  it("keeps absurd and non-finite sizes from corrupting the layout", () => {
    expect(cardHeight(200, Number.POSITIVE_INFINITY, 100)).toBe(200);
    expect(cardHeight(200, 100, Number.POSITIVE_INFINITY)).toBe(200);
    const l = computeLayout<number>(
      [
        [1, 1, 1e12, 0],
        [2, 100, 100, 0],
        [3, 100, 100, 0],
      ],
      2,
      10,
      210,
    );
    // Every rectangle stays a positive, finite Int32 and the columns stay ordered.
    for (let i = 0; i < l.count; i++) {
      const r = rectOf(l, i);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.h).toBeGreaterThan(0);
    }
    expect(contentHeight(l)).toBeLessThan(2 ** 31);
    expect(rectOf(l, 0).y + rectOf(l, 0).h).toBe(contentHeight(l));
  });

  it("rejects bad column counts", () => {
    expect(() => createLayout(0, 0, 100)).toThrow(RangeError);
    expect(() => createLayout(2.5, 0, 100)).toThrow(RangeError);
  });

  it("queryRect matches brute force", () => {
    const l = computeLayout(rows(1500, 7), 6, 12, 1400);
    const h = contentHeight(l);
    for (let k = 0; k < 200; k++) {
      const x0 = ((k * 97) % 1500) - 50;
      const y0 = ((k * 7919) % h) - 100;
      const x1 = x0 + 10 + ((k * 31) % 900);
      const y1 = y0 + 10 + ((k * 13) % 3000);
      const got = queryRect(l, x0, y0, x1, y1).sort((a, b) => a - b);
      expect(got).toEqual(bruteQuery(l, x0, y0, x1, y1));
    }
  });

  it("hitTest finds the item under a point and -1 in gaps", () => {
    const l = computeLayout(rows(800, 3), 4, 12, 1000);
    for (let k = 0; k < 500; k++) {
      const x = (k * 37) % 1000;
      const y = (k * 7717) % contentHeight(l);
      const brute = bruteQuery(l, x, y, x + 1, y + 1);
      expect(hitTest(l, x, y)).toBe(brute.length ? brute[0] : -1);
    }
    const r = rectOf(l, 0);
    expect(hitTest(l, r.x + r.w + 6, r.y + 1)).toBe(-1); // column gap
  });

  it("neighbor walks columns and sideways picks the item level with the center", () => {
    const l = computeLayout<number>(
      [
        [0, 100, 100, 0], // col 0, y 0..100
        [1, 100, 300, 0], // col 1, y 0..300
        [2, 100, 100, 0], // col 0, y 110..210
        [3, 100, 100, 0], // col 0, y 220..320
        [4, 100, 50, 0], // col 1, y 310..360
      ],
      2,
      10,
      210,
    );
    expect(neighbor(l, 0, "down")).toBe(2);
    expect(neighbor(l, 2, "up")).toBe(0);
    expect(neighbor(l, 0, "up")).toBe(0);
    expect(neighbor(l, 3, "right")).toBe(1); // 1 spans 3's centre
    expect(neighbor(l, 4, "left")).toBe(3);
    expect(neighbor(l, 2, "right")).toBe(1);
    expect(neighbor(l, 1, "left")).toBe(2);
    expect(neighbor(l, 1, "right")).toBe(1);
    expect(neighbor(l, -1, "down")).toBe(0);
  });

  it("pageNeighbor moves about a page within the column", () => {
    const l = computeLayout<number>(
      Array.from({ length: 50 }, (_, i): LayoutRow<number> => [i, 100, 100, 0]),
      1,
      0,
      100,
    );
    expect(pageNeighbor(l, 0, 450)).toBe(4);
    expect(pageNeighbor(l, 10, -1000)).toBe(0);
    expect(pageNeighbor(l, 45, 10_000)).toBe(49);
  });

  it("lays out 50,000 items quickly", () => {
    const all = rows(50_000);
    // The fastest of several runs: one run can be descheduled for longer than the whole limit
    // on a busy machine, which says nothing about the layout. About 2 ms on an M3.
    let fastest = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 7; run++) {
      const t = performance.now();
      const l = computeLayout(all, 2, 12, 1400);
      fastest = Math.min(fastest, performance.now() - t);
      expect(l.count).toBe(50_000);
    }
    expect(fastest).toBeLessThan(100);
  });
});
