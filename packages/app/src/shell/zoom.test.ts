import { setPageZoom } from "@squurl/canvas/density";
import { afterEach, describe, expect, it } from "vitest";
import {
  clampView,
  clampZoom,
  closestOf,
  fitScale,
  isTall,
  MAX_ZOOM,
  maxZoom,
  openingRect,
  openingView,
  ownSize,
  type Size,
  type Stage,
  stopsShort,
  UNSIZED,
  usable,
  viewRect,
} from "./zoom.ts";
import {
  fitView,
  movable,
  movableAcross,
  moveBy,
  moveByOverview,
  overflows,
  overviewFrame,
  overviewSize,
  readout,
  zoomAbout,
  zoomName,
  zoomStep,
} from "./zooming.ts";

// The boards' window: 1200 by 750, and the room the Inspector's label takes beside the picture.
const S: Stage = { w: 1200, h: 750, inspector: 304 };
const POSTER: Size = { w: 1600, h: 2000 };
const TALLPAGE: Size = { w: 1170, h: 7800 };
const ICON: Size = { w: 32, h: 32 };
const WIDE: Size = { w: 6000, h: 1000 };
const SMALL: Size = { w: 500, h: 400 };

const round = (v: { k: number; x: number; y: number }) => ({
  k: Math.round(v.k * 10000) / 10000,
  x: Math.round(v.x * 10) / 10,
  y: Math.round(v.y * 10) / 10,
});

describe("opening view", () => {
  it.each([
    // name, size, scale, x, y
    [
      "a poster at Fit, centered in the stage, its top clear of the controls (193 from the left)",
      POSTER,
      0.319,
      192.8,
      64,
    ],
    ["a tall page at the width that fits, from under the controls", TALLPAGE, 0.7248, 24, 64],
    ["a 32 px icon at 800%, centered", ICON, 8, 320, 247],
    ["a wide panorama at Fit", WIDE, 0.1413, 24, 304.3],
    ["a small item at the largest whole-number zoom that fits: 100%", SMALL, 1, 198, 175],
    ["a 1 by 1 file at 800%", { w: 1, h: 1 }, 8, 444, 371],
    ["an unsized item as a square that fills the stage, not a dot", { w: 0, h: 0 }, 0.623, 129, 64],
    ["a broken size as the same square", { w: Number.NaN, h: 10 }, 0.623, 129, 64],
    ["1 by 4,000 at 100% from under the controls", { w: 1, h: 4000 }, 1, 447.5, 64],
    ["20,000 by 20 at Fit", { w: 20000, h: 20 }, 0.0424, 24, 374.6],
  ] as const)("%s", (_name, n, k, x, y) => {
    expect(round(openingView(n, S))).toEqual({ k, x, y });
  });

  it("a tall item whose width is above the stage's opens at the width that fits, never above 100%", () => {
    expect(openingView({ w: 300, h: 1200 }, S).k).toBe(1);
    expect(isTall({ w: 300, h: 1200 })).toBe(true);
    expect(isTall({ w: 300, h: 900 })).toBe(false);
  });

  it("the opening rect is on whole pixels and never empty", () => {
    for (const n of [POSTER, TALLPAGE, ICON, WIDE, SMALL, { w: 0, h: 0 }, { w: 20000, h: 1 }]) {
      const r = openingRect(n, S);
      for (const v of [r.x, r.y, r.w, r.h]) expect(Number.isInteger(v)).toBe(true);
      expect(r.w).toBeGreaterThanOrEqual(1);
      expect(r.h).toBeGreaterThanOrEqual(1);
    }
  });

  it("Fit never enlarges", () => {
    expect(fitScale(ICON, S)).toBe(1);
    expect(fitScale(POSTER, S)).toBeCloseTo(0.319, 4);
  });
});

describe("zoom steps", () => {
  it.each([
    ["in from Fit skips a stop too close to it", POSTER, 0.319, 1, 0.5],
    ["out from 50% goes to Fit", POSTER, 0.5, -1, 0.319],
    ["in from 100%", POSTER, 1, 1, 1.5],
    ["out from 150%", POSTER, 1.5, -1, 1],
    ["in at 800% stays", POSTER, 8, 1, 8],
    ["out at Fit stays", POSTER, 0.319, -1, 0.319],
    ["in between stops goes to the next", POSTER, 0.8, 1, 1],
    ["a tall page steps through Fit width", TALLPAGE, 0.6667, 1, 0.7248],
  ] as const)("%s", (_name, n, k, dir, want) => {
    expect(zoomStep(k, dir, n, S)).toBeCloseTo(want, 3);
  });
});

describe("zoom about a point", () => {
  it("keeps the picture's point under the pointer", () => {
    const v = fitView(POSTER, S);
    const p = { x: 300, y: 300 };
    const z = zoomAbout(v, 1, p, POSTER, S);
    // The file pixel under p before and after.
    const before = { x: (p.x - v.x) / v.k, y: (p.y - v.y) / v.k };
    const after = { x: (p.x - z.x) / z.k, y: (p.y - z.y) / z.k };
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("clamps the scale to Fit and 800%", () => {
    const v = fitView(POSTER, S);
    expect(zoomAbout(v, 50, { x: 0, y: 0 }, POSTER, S).k).toBe(MAX_ZOOM);
    expect(zoomAbout(v, 0.01, { x: 0, y: 0 }, POSTER, S).k).toBeCloseTo(0.319, 4);
  });
});

describe("the limits of moving", () => {
  const at100 = clampView({ k: 1, x: -400, y: -500 }, POSTER, S);
  it.each([
    ["left until the right edge is 24 inside the stage", -9999, 0, -728, -500],
    ["right until the left edge is 24 inside", 9999, 0, 24, -500],
    ["up until the bottom edge is 48 inside", 0, -9999, -400, -1298],
    ["down until the top edge is 64 inside, clear of the controls", 0, 9999, -400, 64],
  ] as const)("%s", (_name, dx, dy, x, y) => {
    const v = moveBy(at100, dx, dy, POSTER, S);
    expect([v.x, v.y]).toEqual([x, y]);
  });

  it("an axis that fits is centered and does not move", () => {
    const v = moveBy(fitView(POSTER, S), 100, 100, POSTER, S);
    expect(round(v)).toEqual(round(fitView(POSTER, S)));
    expect(movable(v, POSTER, S)).toBe(false);
    expect(movable(at100, POSTER, S)).toBe(true);
  });

  it("an 800% icon fits the stage: it neither moves nor shows the overview", () => {
    const v = openingView(ICON, S);
    expect(movable(v, ICON, S)).toBe(false);
    expect(overflows(v, ICON, S)).toBe(false);
  });

  it("the tall page at Fit width overflows: the overview shows", () => {
    expect(overflows(openingView(TALLPAGE, S), TALLPAGE, S)).toBe(true);
    expect(overflows(fitView(TALLPAGE, S), TALLPAGE, S)).toBe(false);
  });
});

it("a tall page as it opens moves up and down alone; closer in it moves across too", () => {
  const v = openingView(TALLPAGE, S);
  expect(movable(v, TALLPAGE, S)).toBe(true);
  expect(movableAcross(v, TALLPAGE, S)).toBe(false);
  expect(movableAcross({ ...v, k: 1 }, TALLPAGE, S)).toBe(true);
});

describe("the capsule's readout", () => {
  it.each([
    ["Fit", POSTER, 0.319, { on: "fit" }],
    ["100%", POSTER, 1, { on: "100" }],
    ["between Fit and 100%", POSTER, 0.5, { on: "readout", text: "50%", after: false }],
    ["after 100%", POSTER, 2, { on: "readout", text: "200%", after: true }],
    [
      "a tall page at Fit width",
      TALLPAGE,
      openingView(TALLPAGE, S).k,
      { on: "readout", text: "Fit Width", after: false },
    ],
    ["an icon at 800%", ICON, 8, { on: "readout", text: "800%", after: true }],
    ["an icon at Fit, which is 100%", ICON, 1, { on: "fit" }],
  ] as const)("%s", (_name, n, k, want) => {
    expect(readout(k, n, S)).toEqual(want);
  });

  it("names the zoom for the announcer", () => {
    expect(zoomName(fitScale(POSTER, S), POSTER, S)).toBe("Fit");
    expect(zoomName(2.5, POSTER, S)).toBe("250%");
  });
});

describe("the overview", () => {
  it.each([
    ["a poster fills the 96 px width", POSTER, { w: 96, h: 120 }],
    ["a tall page fills the 200 px height", TALLPAGE, { w: 30, h: 200 }],
    ["a wide panorama", WIDE, { w: 96, h: 16 }],
  ] as const)("%s", (_name, n, want) => {
    expect(overviewSize(n)).toEqual(want);
  });

  it("frames the part in view, left of the Inspector", () => {
    const f = overviewFrame({ k: 1, x: -400, y: -500 }, POSTER, S);
    expect(f.x).toBeCloseTo(24, 6);
    expect(f.y).toBeCloseTo(30, 6);
    expect(f.w).toBeCloseTo(53.76, 6);
    expect(f.h).toBeCloseTo(45, 6);
  });

  it("dragging the frame moves the picture the other way, within the limits", () => {
    const v = { k: 1, x: -400, y: -500 };
    const m = moveByOverview(v, 6, 3, POSTER, S);
    expect(m.x).toBeCloseTo(-500, 6);
    expect(m.y).toBeCloseTo(-550, 6);
    const f = overviewFrame(m, POSTER, S);
    expect(f.x).toBeCloseTo(30, 6);
    expect(moveByOverview(v, 999, 999, POSTER, S)).toEqual({ k: 1, x: -728, y: -1298 });
  });
});

describe("room for what stands around the picture", () => {
  // The rail's 204 px at the left, 16 px at the sides, 88 px under the picture for a bar.
  const R: Stage = { w: 1200, h: 780, inspector: 0, left: 204, margin: { side: 16, foot: 88 } };

  it("fits the picture between the rail, the edge and the bar, and centers it there", () => {
    expect(openingRect({ w: 3400, h: 2624 }, R)).toEqual({ x: 295, y: 64, w: 814, h: 628 });
    expect(openingRect({ w: 6000, h: 1000 }, R)).toEqual({ x: 220, y: 298, w: 964, h: 161 });
  });

  it("moves a zoomed picture until its edge is that far inside, under the bar never", () => {
    const far = moveBy(
      zoomAbout(fitView(POSTER, R), 1, { x: 0, y: 0 }, POSTER, R),
      -1e6,
      -1e6,
      POSTER,
      R,
    );
    expect(movable(far, POSTER, R)).toBe(true);
    expect(round(far)).toEqual({ k: 1, x: 1200 - 16 - 1600, y: 780 - 88 - 2000 });
  });

  it("is the focused view's own when a way says nothing", () => {
    expect(openingRect(POSTER, { ...S, left: 0, margin: {} })).toEqual(openingRect(POSTER, S));
  });
});

describe("an SVG", () => {
  const LOGO: Size = { w: 200, h: 80, paper: { most: MAX_ZOOM, pages: 1, least: 1 } };
  const POSTER_SVG: Size = { ...POSTER, paper: { most: MAX_ZOOM, pages: 1, least: 1 } };
  const fit = fitScale(LOGO, S);

  it("fills the stage, and goes out to its own size", () => {
    expect(fit).toBeGreaterThan(4);
    expect(openingView(LOGO, S).k).toBe(fit);
    const own = zoomAbout(fitView(LOGO, S), 1, { x: 0, y: 0 }, LOGO, S);
    expect(own.k).toBe(1);
    expect(readout(own.k, LOGO, S)).toEqual({ on: "100" });
    // In the middle of the room between the Inspector and the edge.
    expect(own.x + 100).toBeCloseTo((S.w - S.inspector) / 2, 0);
    expect(zoomAbout(own, 0.2, { x: 0, y: 0 }, LOGO, S).k).toBe(1);
  });

  it("steps from its own size over Fit to 800 percent and back", () => {
    const steps = [1];
    for (let i = 0; i < 12; i++) steps.push(zoomStep(steps.at(-1) ?? 1, 1, LOGO, S));
    expect(steps).toContain(fit);
    expect(steps.at(-1)).toBe(MAX_ZOOM);
    for (let i = 0; i < 12; i++) steps.push(zoomStep(steps.at(-1) ?? 1, -1, LOGO, S));
    expect(steps.at(-1)).toBe(1);
  });

  it("goes no farther out than Fit where that is smaller, nor does a page of a PDF", () => {
    expect(zoomAbout(fitView(POSTER_SVG, S), 0.01, { x: 0, y: 0 }, POSTER_SVG, S).k).toBe(
      fitScale(POSTER_SVG, S),
    );
    const page: Size = { w: 200, h: 80, paper: { most: MAX_ZOOM, pages: 3 } };
    expect(zoomAbout(fitView(page, S), 1, { x: 0, y: 0 }, page, S).k).toBe(fitScale(page, S));
  });
});

describe("a picture of more pixels than a window may hold", () => {
  const s: Stage = { w: 1440, h: 900, inspector: 304 };
  const at = (w: number, h: number, ratio: number): Size => ({
    w,
    h,
    closest: closestOf({ w, h }, ratio),
  });

  it("is seen no closer than WebKit reads at half its size, or a quarter of a very large one", () => {
    expect(at(14_000, 10_000, 2).closest).toBe(1 / 4);
    expect(at(14_000, 10_000, 1).closest).toBe(1 / 2);
    expect(at(30_000, 30_000, 2).closest).toBe(1 / 8);
  });

  it("steps from Fit to there and stops, however it is asked for", () => {
    const map = at(14_000, 10_000, 2);
    const fit = fitScale(map, s);
    expect(openingView(map, s).k).toBeCloseTo(fit, 9);
    expect(zoomStep(fit, 1, map, s)).toBe(1 / 4);
    expect(zoomStep(1 / 4, 1, map, s)).toBe(1 / 4);
    expect(clampZoom(1, map, s)).toBe(1 / 4);
    expect(stopsShort(map, s)).toBe(true);
  });

  it("is always seen whole, also on a stage larger than that", () => {
    const wide = at(60_000, 2_000, 2);
    const wall: Stage = { w: 20_000, h: 9_000, inspector: 0 };
    expect(wide.closest).toBeLessThan(fitScale(wide, wall));
    expect(maxZoom(wide, wall)).toBe(fitScale(wide, wall));
  });

  it("is not what a camera makes", () => {
    // The largest photograph of a medium format camera, and a common phone's.
    for (const [w, h] of [
      [11_656, 8_742],
      [8_064, 6_048],
    ] as const) {
      expect(maxZoom(at(w, h, 2), s)).toBe(MAX_ZOOM);
      expect(stopsShort(at(w, h, 2), s)).toBe(false);
    }
  });
});

describe("a page that is drawn larger", () => {
  afterEach(() => setPageZoom(1));

  it("shows a file as large as at any other text size, and at 100% a pixel of it as one point", () => {
    // A window of the same points has fewer of the page's pixels.
    const seen = (zoom: number) => {
      setPageZoom(zoom);
      const s: Stage = { w: 1800 / zoom, h: 1200 / zoom, inspector: 0 };
      const opens = viewRect(openingView(ownSize(SMALL), s), ownSize(SMALL));
      const n = ownSize(POSTER);
      const full = zoomAbout(openingView(n, s), 1, { x: 300, y: 300 }, n, s);
      expect(readout(full.k, n, s)).toEqual({ on: "100" });
      const at = viewRect(full, n);
      return [opens.w, opens.h, at.w, at.h].map((v) => Math.round(v * zoom));
    };
    expect(seen(1)).toEqual([1000, 800, 1600, 2000]);
    for (const zoom of [1.1, 1.25, 1.5]) expect(seen(zoom)).toEqual(seen(1));
  });

  it("reads no more of a picture of very many pixels than at any other text size", () => {
    const map = { w: 14_000, h: 10_000 };
    // How many of the screen's pixels it is wide at its closest.
    const read = (zoom: number) => {
      setPageZoom(zoom);
      const s: Stage = { w: 1440 / zoom, h: 900 / zoom, inspector: 0 };
      const n = { ...ownSize(map), closest: closestOf(map, 2) };
      return maxZoom(n, s) * n.w * zoom * 2;
    };
    expect(read(1)).toBe(7000);
    for (const zoom of [1.1, 1.25, 1.5]) expect(read(zoom)).toBeCloseTo(7000);
  });

  it("leaves one without a stated size to fill the stage", () => {
    setPageZoom(1.5);
    expect(usable(ownSize({ w: 0, h: 0 }))).toEqual(UNSIZED);
  });
});
