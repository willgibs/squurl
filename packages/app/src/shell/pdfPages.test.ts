import { setPageZoom } from "@squurl/canvas/density";
import { describe, expect, it } from "vitest";
import { partOf, pdfDoc, pointsOf, sizeOf, stripOf } from "./pdfPages.ts";
import { fitArea, openingRect, type Stage } from "./zoom.ts";

const s: Stage = { w: 1200, h: 780, inspector: 304 };
const LETTER = { width: 612, height: 792 };
const SLIDE = { width: 960, height: 540 };
const doc = (count: number, sizes: { page: number; width: number; height: number }[]) => {
  const d = pdfDoc(count, sizes);
  if (!d) throw new Error("no pages");
  return d;
};
const mixed = doc(9, [
  { page: 1, ...LETTER },
  { page: 3, ...SLIDE },
  { page: 4, width: 200, height: 2000 },
  { page: 5, ...LETTER },
]);

describe("the strip of pages", () => {
  it("stands where the picture from the card lands, and Fit fills the stage above 100%", () => {
    const small = doc(3, [{ page: 1, width: 200, height: 260 }]);
    for (const d of [mixed, small]) {
      const { h: _, ...at } = openingRect(sizeOf(d, 1), s);
      expect(stripOf(d, s, null).rect(1)).toMatchObject(at);
    }
    expect(stripOf(small, s, null).rect(1).h).toBe(fitArea(s).h);
  });

  it("takes the picture's place to the pixel, whatever the shape", () => {
    for (let h = 40; h < 400; h += 7) {
      const d = doc(1, [{ page: 1, width: 200, height: h }]);
      expect(stripOf(d, s, null).rect(1)).toEqual(openingRect(sizeOf(d, 1), s));
    }
  });

  it("shows no neighbor while a page rests, whatever their sizes", () => {
    for (const zoom of [null, 0.9, 3]) {
      const strip = stripOf(mixed, s, zoom);
      for (let p = 1; p < 9; p++) {
        const [a, b] = [strip.rect(p), strip.rect(p + 1)];
        const foot = Math.max(strip.rest(p), a.y + a.h + 48 - s.h);
        expect(b.y - foot).toBeGreaterThanOrEqual(s.h);
        expect(a.y + a.h - strip.rest(p + 1)).toBeLessThanOrEqual(0);
      }
    }
  });

  it("ends with the first page at the top and the last one at rest", () => {
    const strip = stripOf(mixed, s, null);
    expect(strip.rest(1)).toBe(0);
    expect(strip.height - s.h).toBe(strip.rest(9));
    expect(strip.width).toBe(s.w);
  });

  it("finds the page at a height, the gap going to the nearer one", () => {
    for (const zoom of [null, 2]) {
      const strip = stripOf(mixed, s, zoom);
      expect(strip.at(0)).toBe(1);
      expect(strip.at(strip.height)).toBe(9);
      for (let p = 1; p <= 9; p++) {
        const r = strip.rect(p);
        expect(strip.at(r.y - 5)).toBe(p);
        expect(strip.at(r.y + r.h / 2)).toBe(p);
        expect(strip.at(r.y + r.h + 5)).toBe(p);
      }
    }
  });

  it("shares one zoom, and no page is smaller than its own Fit", () => {
    const strip = stripOf(mixed, s, 0.5);
    expect(strip.scale(1)).toBeCloseTo(fitArea(s).h / 792);
    expect(strip.scale(4)).toBe(0.5);
  });

  it("holds ten thousand pages inside what WebKit can lay out", () => {
    const long = doc(10_000, [{ page: 1, ...LETTER }]);
    const most = sizeOf(long, 1).paper?.most ?? 0;
    expect(most).toBeGreaterThan(3);
    expect(stripOf(long, s, most).height).toBeLessThan(33_000_000);
    expect(stripOf(long, s, most).at(stripOf(long, s, most).rect(7000).y + 9)).toBe(7000);
  });
});

describe("the part on screen", () => {
  const size = { w: 612, h: 792 };
  const win = { w: 1200, h: 780 };
  it("is no larger than the window at any zoom, and inside the page", () => {
    for (const k of [2, 4, 8]) {
      const part = partOf(size, k, { x: -300, y: -900, w: 612 * k, h: 792 * k }, win, 2, 1000);
      if (!part) throw new Error("no part");
      expect(part.scale).toBe(k * 2000);
      expect(part.w).toBeLessThanOrEqual(2400 + 128);
      expect(part.h).toBeLessThanOrEqual(1560 + 128);
      expect(part.x + part.w).toBeLessThanOrEqual(612 * k * 2);
    }
  });
  it("is asked for where a logo stands smaller than at Fit", () => {
    const logo = sizeOf(pdfDoc(1, [{ page: 1, width: 200, height: 80 }], 1) as never, 1);
    const at = { x: 300, y: 200, w: 200, h: 80 };
    expect(partOf(logo, 1, at, win, 2, 1856)).toEqual({ scale: 2000, x: 0, y: 0, w: 400, h: 160 });
    expect(partOf(logo, 4.64, { ...at, w: 928, h: 371 }, win, 2, 1856)).toBeNull();
  });
  it("is the same of the file, and as sharp, however large the page is drawn", () => {
    // Looked at from as close, in a window of as many points: 200% at the same place.
    const seen = (zoom: number) => {
      setPageZoom(zoom);
      const view = { w: 1200 / zoom, h: 780 / zoom, inspector: 0 };
      const strip = stripOf(mixed, view, 2);
      expect(strip.rect(1).w * zoom).toBeCloseTo(612 * 2);
      const at = { ...strip.rect(1), x: -96 / zoom, y: -300 / zoom };
      return partOf(pointsOf(mixed, 1), strip.scale(1) / zoom, at, view, 2 * zoom, 1000);
    };
    try {
      expect(seen(1.5)).toEqual(seen(1));
      expect(seen(1)?.scale).toBe(4000);
    } finally {
      setPageZoom(1);
    }
  });
  it("is not asked for where the whole page is as sharp, or out of sight", () => {
    expect(partOf(size, 1, { x: 0, y: 0, w: 612, h: 792 }, win, 2, 1224)).toBeNull();
    expect(partOf(size, 2, { x: 0, y: 900, w: 1224, h: 1584 }, win, 2, 900)).toBeNull();
  });
});
