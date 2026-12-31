import { describe, expect, it } from "vitest";
import {
  appendRows,
  cardHeight,
  computeLayout,
  contentHeight,
  createLayout,
  hitTest,
  isPlainRow,
  type Layout,
  type LayoutRow,
  naturalSize,
  neighbor,
  type PlainRule,
  pageNeighbor,
  pictureOnPage,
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

/** Every column's cards sit one gap apart from its top down: the masonry packs without gaps. */
function packed(l: Layout): boolean {
  for (let c = 0; c < l.cols; c++) {
    let y = 0;
    for (let k = 0; k < (l.colLen[c] as number); k++) {
      const r = rectOf(l, l.columns[c]?.[k] as number);
      if (r.y !== y || r.x !== l.colX[c]) return false;
      y = r.y + r.h + l.gap;
    }
    if (y !== l.colHeights[c]) return false;
  }
  return true;
}

describe("cards with no picture to keep (lane CD1)", () => {
  const mixed: LayoutRow<number>[] = rows(300, 7).map((r, i) =>
    i % 5 === 0 ? [r[0], 0, 0, null] : i % 7 === 0 ? [r[0], r[1], r[2], null] : r,
  );
  const missing = (id: number) => id % 7 === 0 && id % 5 !== 0;

  it("lays an item with no size out at the plain height, and one the rule names", () => {
    const l = computeLayout<number>(
      [
        [1, 0, 0, null],
        [2, 400, 300, 0],
        [3, 300, 600, 0],
        [4, Number.NaN, 10, null],
      ],
      2,
      10,
      210,
      { height: 112, of: (id) => id === 3 },
    );
    expect(rectOf(l, 0).h).toBe(112);
    expect(rectOf(l, 1).h).toBe(75);
    expect(rectOf(l, 2).h).toBe(112);
    expect(rectOf(l, 3).h).toBe(112);
  });

  it("keeps the 4 by 3 placeholder without a rule, or with a height of 0", () => {
    for (const rule of [undefined, null, { height: 0 }]) {
      const l = computeLayout<number>([[1, 0, 0, null]], 2, 10, 210, rule);
      expect(rectOf(l, 0).h).toBe(75);
    }
    expect(isPlainRow({ height: 0, of: () => true }, [1, 0, 0, null])).toBe(false);
    expect(isPlainRow({ height: 88 }, [1, 4, 3, null])).toBe(false);
  });

  it("makes a height of how much text a row holds, for its column, in place of the plain one", () => {
    const text = (amount: number, w: number) => (amount * 1000) / w;
    const rows: LayoutRow<number>[] = [
      [1, 0, 0, null, 20],
      [2, 0, 0, null],
      [3, 0, 0, null, 20],
      // A size of its own comes first.
      [4, 20, 20, null, 20],
    ];
    const heights = (rule: PlainRule<number>) => {
      const l = computeLayout(rows, 2, 10, 210, rule);
      return [0, 1, 2, 3].map((i) => rectOf(l, i).h);
    };
    expect(heights({ height: 112, text })).toEqual([200, 112, 200, 100]);
    // A row the rule names is laid out plain whatever it holds; so is text when no one sizes it.
    expect(heights({ height: 112, text, of: (id) => id === 3 })).toEqual([200, 112, 112, 100]);
    expect(heights({ height: 112 })).toEqual([112, 112, 112, 100]);
    // Never an unusable height.
    expect(heights({ height: 112, text: () => Number.NaN })).toEqual([112, 112, 112, 100]);
  });

  it("still packs every column without gaps, whole and page by page", () => {
    const rule = { height: 88, of: missing };
    for (const cols of [2, 3, 5, 8]) {
      const whole = computeLayout(mixed, cols, 12, 1180, rule);
      expect(packed(whole)).toBe(true);
      const paged = createLayout(cols, 12, 1180);
      for (let i = 0; i < mixed.length; i += 37) appendRows(paged, mixed.slice(i, i + 37), rule);
      expect(paged.rects.subarray(0, paged.count * 4)).toEqual(
        whole.rects.subarray(0, whole.count * 4),
      );
    }
  });
});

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

  it("falls back to 4 by 3 cards for degenerate sizes", () => {
    expect(cardHeight(200, 0, 100)).toBe(150);
    expect(cardHeight(200, 100, 0)).toBe(150);
    expect(cardHeight(200, 1000, 1)).toBe(1);
  });

  it("gives an unsized item (0 by 0 until ingest measures it) a 4 by 3 natural size", () => {
    expect(cardHeight(200, 0, 0)).toBe(150);
    expect(cardHeight(200, Number.NaN, Number.NaN)).toBe(150);
    expect(cardHeight(200, -4, 3)).toBe(150);
    expect(naturalSize(0, 0)).toEqual({ w: 4, h: 3 });
    expect(naturalSize(0, 100)).toEqual({ w: 4, h: 3 });
    expect(naturalSize(Number.POSITIVE_INFINITY, 100)).toEqual({ w: 4, h: 3 });
    expect(naturalSize(640, 480)).toEqual({ w: 640, h: 480 });
  });

  it("keeps absurd and non-finite sizes from corrupting the layout", () => {
    expect(cardHeight(200, Number.POSITIVE_INFINITY, 100)).toBe(150);
    expect(cardHeight(200, 100, Number.POSITIVE_INFINITY)).toBe(150);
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

describe("pictureOnPage", () => {
  const card = { x: 100, y: 200, w: 300, h: 250 };

  it("is the part over the foot when the card shows the whole picture", () => {
    expect(pictureOnPage(card, 50, 1500, 1000)).toEqual({ x: 100, y: 200, w: 300, h: 200 });
  });

  it("runs on under the foot when the picture is taller, and says how much is cut there", () => {
    expect(pictureOnPage(card, 50, 1000, 2000)).toEqual({
      x: 100,
      y: 200,
      w: 300,
      h: 600,
      cut: { top: 0, right: 0, bottom: 400 / 600, left: 0 },
    });
  });

  it("runs out evenly at the sides when the picture is wider", () => {
    expect(pictureOnPage(card, 50, 3000, 1000)).toEqual({
      x: -50,
      y: 200,
      w: 600,
      h: 200,
      cut: { top: 0, right: 0.25, bottom: 0, left: 0.25 },
    });
  });

  it("is the card where the picture's size is not known", () => {
    expect(pictureOnPage(card, 50, 0, 0)).toEqual(card);
    expect(pictureOnPage(card, 250, 1500, 1000)).toEqual(card);
  });
});
