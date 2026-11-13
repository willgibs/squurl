import { describe, expect, it } from "vitest";
import { computeLayout, type LayoutRow } from "./layout.ts";
import {
  autoscrollVelocity,
  estimatedHeight,
  LAYER_CHUNK,
  layerPlacement,
  mergeIndices,
  scrollMapping,
  scrollSpeed,
  toContent,
  toScroll,
  visibleIndices,
} from "./window.ts";

describe("scroll mapping", () => {
  it("is the identity when content fits", () => {
    const m = scrollMapping(20_000_000, 900);
    expect(m).toEqual({ spacer: 20_000_000, ratio: 1 });
    expect(layerPlacement(m, 123_456)).toEqual({ base: 0, offset: 0 });
  });

  it("scales when content exceeds the cap, and maps both ends exactly", () => {
    const doc = 60_000_000;
    const vh = 1000;
    const m = scrollMapping(doc, vh, 30_000_000);
    expect(m.spacer).toBe(30_000_000);
    const maxScroll = m.spacer - vh;
    expect(toContent(m, 0)).toBe(0);
    expect(toContent(m, maxScroll)).toBeCloseTo(doc - vh, 3);
    expect(toScroll(m, toContent(m, 12_345))).toBeCloseTo(12_345, 6);
  });

  it("keeps card offsets inside the layer small in scaled mode", () => {
    const m = scrollMapping(80_000_000, 900, 30_000_000);
    for (const s of [0, 1, 5_000_000, 29_000_000]) {
      const { base, offset } = layerPlacement(m, s);
      const c = toContent(m, s);
      expect(c - base).toBeGreaterThanOrEqual(0);
      expect(c - base).toBeLessThan(LAYER_CHUNK);
      // A card at content y = c (top of the viewport) lands at scrollTop in the scroller.
      expect(offset + (c - base)).toBeCloseTo(s, 0);
    }
  });
});

describe("visible window", () => {
  const rows = Array.from(
    { length: 1000 },
    (_, i): LayoutRow<number> => [i, 100, 100 + (i % 7) * 30, 0],
  );
  const l = computeLayout(rows, 4, 10, 430);

  it("returns sorted unique indices for the viewport plus overscan", () => {
    const v = visibleIndices(l, 5000, 800, 600);
    expect(v.length).toBeGreaterThan(10);
    for (let i = 1; i < v.length; i++) expect(v[i] as number).toBeGreaterThan(v[i - 1] as number);
    for (const i of v) {
      const y = l.rects[i * 4 + 1] as number;
      const h = l.rects[i * 4 + 3] as number;
      expect(y + h).toBeGreaterThan(5000 - 600);
      expect(y).toBeLessThan(5000 + 800 + 600);
    }
  });

  it("always includes pinned indices", () => {
    const v = visibleIndices(l, 0, 800, 0, [999, 3]);
    expect(v).toContain(999);
    expect(v.filter((i) => i === 3)).toHaveLength(1);
  });

  it("mergeIndices ignores negatives", () => {
    expect(mergeIndices([5, 1], [1, -1, 9])).toEqual([1, 5, 9]);
  });
});

describe("scroll rules", () => {
  it("measures speed in px/ms", () => {
    expect(scrollSpeed(0, 0, 100, 20)).toBe(5);
    expect(scrollSpeed(0, 10, 100, 10)).toBe(0);
  });

  it("autoscrolls only near the edges, capped at max", () => {
    expect(autoscrollVelocity(500, 0, 1000)).toBe(0);
    expect(autoscrollVelocity(0, 0, 1000)).toBeCloseTo(-2.4);
    expect(autoscrollVelocity(-500, 0, 1000)).toBeCloseTo(-2.4);
    expect(autoscrollVelocity(1000, 0, 1000)).toBeCloseTo(2.4);
    const mid = autoscrollVelocity(1000 - 28, 0, 1000);
    expect(mid).toBeCloseTo(0.6);
  });

  it("estimates the full height from the pages so far", () => {
    expect(estimatedHeight(1000, 10, 100)).toBe(10_000);
    expect(estimatedHeight(1000, 100, 100)).toBe(1000);
    expect(estimatedHeight(0, 0, 100)).toBe(0);
  });
});
