import { describe, expect, test } from "vitest";
import {
  boxFromPoints,
  clampZoom,
  containsBox,
  fitBox,
  HANDLES,
  intersects,
  MAX_ZOOM,
  MIN_ZOOM,
  resizeBox,
  snapBox,
  toScreen,
  toWorld,
  union,
  visibleWorld,
  zoomAt,
} from "./geometry.ts";
import { MIN_SIZE } from "./model.ts";
import { int, rng } from "./testing/gen.ts";

const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);

describe("viewport", () => {
  test("clamps zoom", () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(clampZoom(1)).toBe(1);
  });

  test("screen and world round-trip, and zoom keeps the point under the pointer", () => {
    const r = rng(5);
    for (let i = 0; i < 2000; i++) {
      const v = { x: int(r, -5000, 5000), y: int(r, -5000, 5000), zoom: clampZoom(r() * 9) };
      const p = { x: int(r, 0, 1600), y: int(r, 0, 1000) };
      const w = toWorld(v, p);
      const back = toScreen(v, w);
      close(back.x, p.x);
      close(back.y, p.y);
      const z = zoomAt(v, p, 0.2 + r() * 4);
      expect(z.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
      expect(z.zoom).toBeLessThanOrEqual(MAX_ZOOM);
      const after = toWorld(z, p);
      close(after.x, w.x);
      close(after.y, w.y);
    }
  });

  test("zoom to fit shows the whole box, centred, never above the cap", () => {
    const size = { w: 1200, h: 800 };
    const b = { x: -300, y: 200, w: 3000, h: 900 };
    const v = fitBox(b, size, 64);
    const seen = visibleWorld(v, size);
    expect(containsBox(seen, b)).toBe(true);
    close(seen.x + seen.w / 2, b.x + b.w / 2);
    close(seen.y + seen.h / 2, b.y + b.h / 2);
    expect(fitBox({ x: 0, y: 0, w: 10, h: 10 }, size).zoom).toBe(1);
  });
});

describe("rectangles", () => {
  test("union, intersection and marquee boxes", () => {
    expect(union([])).toBeNull();
    expect(
      union([
        { x: 0, y: 0, w: 10, h: 10 },
        { x: 20, y: -5, w: 5, h: 5 },
      ]),
    ).toEqual({ x: 0, y: -5, w: 25, h: 15 });
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(false);
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 9, y: 9, w: 10, h: 10 })).toBe(true);
    expect(boxFromPoints({ x: 10, y: 0 }, { x: 0, y: 10 })).toEqual({ x: 0, y: 0, w: 10, h: 10 });
  });
});

describe("resize", () => {
  const start = { x: 100, y: 100, w: 200, h: 100 };

  test("each handle keeps the opposite corner fixed", () => {
    expect(resizeBox(start, "se", { x: 400, y: 260 })).toEqual({ x: 100, y: 100, w: 300, h: 160 });
    expect(resizeBox(start, "nw", { x: 50, y: 80 })).toEqual({ x: 50, y: 80, w: 250, h: 120 });
    expect(resizeBox(start, "ne", { x: 350, y: 50 })).toEqual({ x: 100, y: 50, w: 250, h: 150 });
    expect(resizeBox(start, "sw", { x: 0, y: 300 })).toEqual({ x: 0, y: 100, w: 300, h: 200 });
  });

  test("never flips or shrinks below the minimum, and keeps a ratio when asked", () => {
    const r = rng(9);
    for (let i = 0; i < 3000; i++) {
      const h = HANDLES[i % 4] as (typeof HANDLES)[number];
      const p = { x: int(r, -1000, 1000), y: int(r, -1000, 1000) };
      const free = resizeBox(start, h, p);
      expect(free.w).toBeGreaterThanOrEqual(MIN_SIZE);
      expect(free.h).toBeGreaterThanOrEqual(MIN_SIZE);
      const kept = resizeBox(start, h, p, 2);
      close(kept.w / kept.h, 2);
      expect(kept.h).toBeGreaterThanOrEqual(MIN_SIZE - 1e-9);
      // The fixed corner stays put.
      const fixedX = h === "ne" || h === "se" ? start.x : start.x + start.w;
      const fixedY = h === "sw" || h === "se" ? start.y : start.y + start.h;
      for (const b of [free, kept]) {
        expect([b.x, b.x + b.w].some((v) => Math.abs(v - fixedX) < 1e-9)).toBe(true);
        expect([b.y, b.y + b.h].some((v) => Math.abs(v - fixedY) < 1e-9)).toBe(true);
      }
    }
  });
});

describe("snapping", () => {
  const other = { x: 300, y: 0, w: 100, h: 100 };

  test("snaps an edge within the threshold and draws one guide spanning both boxes", () => {
    const moving = { x: 197, y: 200, w: 100, h: 50 };
    const s = snapBox(moving, [other], 6);
    expect(s.dx).toBe(3); // right edge 297 -> 300
    expect(s.dy).toBe(0);
    expect(s.guides).toEqual([{ axis: "x", at: 300, from: 0, to: 250 }]);
  });

  test("snaps centres too, and picks the nearest stop", () => {
    const moving = { x: 302, y: 24, w: 100, h: 50 }; // centre y 49 -> 50; left 302 -> 300
    const s = snapBox(moving, [other], 6);
    expect(s.dx).toBe(-2);
    expect(s.dy).toBe(1);
  });

  test("leaves a box alone beyond the threshold", () => {
    const s = snapBox({ x: 500, y: 500, w: 10, h: 10 }, [other], 6);
    expect(s).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  test("snapped stops always line up with a guide", () => {
    const r = rng(77);
    for (let i = 0; i < 1000; i++) {
      const others = Array.from({ length: 5 }, () => ({
        x: int(r, 0, 800),
        y: int(r, 0, 800),
        w: int(r, 8, 200),
        h: int(r, 8, 200),
      }));
      const m = { x: int(r, 0, 800), y: int(r, 0, 800), w: int(r, 8, 200), h: int(r, 8, 200) };
      const s = snapBox(m, others, 8);
      expect(Math.abs(s.dx)).toBeLessThanOrEqual(8);
      expect(Math.abs(s.dy)).toBeLessThanOrEqual(8);
      if (s.dx !== 0) expect(s.guides.some((g) => g.axis === "x")).toBe(true);
      if (s.dy !== 0) expect(s.guides.some((g) => g.axis === "y")).toBe(true);
    }
  });
});

describe("long sessions and extremes", () => {
  test("hundreds of zoom steps about one pointer never drift, even against the limits", () => {
    const r = rng(2024);
    for (let run = 0; run < 20; run++) {
      let v = { x: int(r, -3000, 3000), y: int(r, -3000, 3000), zoom: 1 };
      const p = { x: int(r, 0, 1600), y: int(r, 0, 1000) };
      const w = toWorld(v, p);
      for (let i = 0; i < 600; i++) {
        // Trackpad-sized steps, with runs that push well past both limits.
        const step = i % 200 < 100 ? -25 : 25;
        v = zoomAt(v, p, Math.exp(-(step + (r() - 0.5) * 10) * 0.01));
        expect(v.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
        expect(v.zoom).toBeLessThanOrEqual(MAX_ZOOM);
        const now = toWorld(v, p);
        expect(Math.abs(now.x - w.x)).toBeLessThan(1e-6);
        expect(Math.abs(now.y - w.y)).toBeLessThan(1e-6);
      }
    }
  });

  test("resizing from every handle through zero stops at the minimum and never flips", () => {
    const start = { x: 100, y: 100, w: 120, h: 60 };
    for (const h of HANDLES) {
      for (const aspect of [undefined, 2, 0.25, 40]) {
        const east = h === "ne" || h === "se";
        const south = h === "sw" || h === "se";
        const fixedX = east ? start.x : start.x + start.w;
        const fixedY = south ? start.y : start.y + start.h;
        // Sweep the pointer from beyond the moving corner, across the fixed one, and far past it.
        for (let t = -300; t <= 300; t += 1) {
          const p = { x: fixedX + (east ? t : -t), y: fixedY + (south ? t : -t) };
          const b = resizeBox(start, h, p, aspect);
          expect(b.w).toBeGreaterThanOrEqual(MIN_SIZE - 1e-9);
          expect(b.h).toBeGreaterThanOrEqual(MIN_SIZE - 1e-9);
          // The fixed corner stays exactly where it was: the box never jumps to the other side.
          expect(east ? b.x : b.x + b.w).toBeCloseTo(fixedX, 9);
          expect(south ? b.y : b.y + b.h).toBeCloseTo(fixedY, 9);
          if (aspect) expect(b.w / b.h).toBeCloseTo(aspect, 9);
          if (t <= 0 && !aspect) expect(b).toMatchObject({ w: MIN_SIZE, h: MIN_SIZE });
        }
      }
    }
  });
});
