// Zooming and moving a save in the focused view, and the readout and overview that go with it.
// Where a save opens (zoom.ts) is asked for before that view has been fetched.
import {
  clampView,
  clampZoom,
  fitArea,
  fitScale,
  fitWidthScale,
  isTall,
  minZoom,
  type Point,
  type Rect,
  type Size,
  type Stage,
  stageRect,
  usable,
  type View,
} from "./zoom.ts";

/** Zoom in and out step through these, and Fit. */
export const STOPS: readonly number[] = [0.25, 1 / 3, 0.5, 2 / 3, 1, 1.5, 2, 3, 4, 6, 8];

/** A stop this close above Fit is skipped: a step should be one you can see. */
const STEP_MIN = 1.15;

/** The overview's picture fits this box. */
export const OVERVIEW: Size = { w: 96, h: 200 };

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-3 * Math.max(b, 1e-6);

export function fitView(n: Size, s: Stage): View {
  return clampView({ k: fitScale(n, s), x: 0, y: 0 }, n, s);
}

/** The next zoom in (`1`) or out (`-1`) from `k`: the stops, Fit and, for a tall item, Fit width. */
export function zoomStep(k: number, dir: 1 | -1, n: Size, s: Stage): number {
  const fit = fitScale(n, s);
  const least = minZoom(n, s);
  const stops = [
    fit,
    ...STOPS.filter((z) => z >= fit * STEP_MIN || (z >= least && z * STEP_MIN <= fit)),
  ];
  if (isTall(n)) stops.push(fitWidthScale(n, s));
  stops.sort((a, b) => a - b);
  if (dir > 0) return stops.find((z) => z > k && !near(z, k)) ?? clampZoom(k, n, s);
  return [...stops].reverse().find((z) => z < k && !near(z, k)) ?? least;
}

/** Zooms to `k` keeping the picture's point under `p` (window px) where it is. */
export function zoomAbout(v: View, k: number, p: Point, n: Size, s: Stage): View {
  const k2 = clampZoom(k, n, s);
  const f = k2 / v.k;
  return clampView({ k: k2, x: p.x - (p.x - v.x) * f, y: p.y - (p.y - v.y) * f }, n, s);
}

export function moveBy(v: View, dx: number, dy: number, n: Size, s: Stage): View {
  return clampView({ k: v.k, x: v.x + dx, y: v.y + dy }, n, s);
}

/** The picture is larger than the stage less its margins on some axis, so it can be moved. */
export function movable(v: View, n: Size, s: Stage): boolean {
  return movableAcross(v, n, s) || usable(n).h * v.k > fitArea(s).h + 0.5;
}

/** The picture is wider than the stage less its margins: ← and → have something to move. */
export function movableAcross(v: View, n: Size, s: Stage): boolean {
  return usable(n).w * v.k > fitArea(s).w + 0.5;
}

/** Part of the picture lies outside the stage: the overview shows. */
export function overflows(v: View, n: Size, s: Stage): boolean {
  const m = usable(n);
  const r = stageRect(s);
  const e = 0.5;
  return (
    v.x < r.x - e ||
    v.y < r.y - e ||
    v.x + m.w * v.k > r.x + r.w + e ||
    v.y + m.h * v.k > r.y + r.h + e
  );
}

/** What the zoom capsule shows: which of Fit and 100% is on, or a readout placed before or
 * after 100%. */
export type Readout =
  | { readonly on: "fit" | "100" }
  | { readonly on: "readout"; readonly text: string; readonly after: boolean };

export const percent = (k: number): string => `${Math.round(k * 100)}%`;

export function readout(k: number, n: Size, s: Stage): Readout {
  if (near(k, fitScale(n, s))) return { on: "fit" };
  if (near(k, 1)) return { on: "100" };
  const text = isTall(n) && near(k, fitWidthScale(n, s)) ? "Fit Width" : percent(k);
  return { on: "readout", text, after: k > 1 };
}

/** The zoom's name, as the announcer says it. */
export function zoomName(k: number, n: Size, s: Stage): string {
  const r = readout(k, n, s);
  if (r.on === "readout") return r.text;
  return r.on === "fit" ? "Fit" : "100%";
}

/** The overview's picture: the whole item within `OVERVIEW`. */
export function overviewSize(n: Size): Size {
  const m = usable(n);
  const t = Math.min(OVERVIEW.w / m.w, OVERVIEW.h / m.h);
  return { w: Math.max(1, Math.round(m.w * t)), h: Math.max(1, Math.round(m.h * t)) };
}

/** The frame for the part of the picture in view, in the overview's px. */
export function overviewFrame(v: View, n: Size, s: Stage): Rect {
  const m = usable(n);
  const o = overviewSize(m);
  const r = stageRect(s);
  const W = m.w * v.k;
  const H = m.h * v.k;
  const x0 = Math.max(r.x, v.x);
  const y0 = Math.max(r.y, v.y);
  const x1 = Math.min(r.x + r.w, v.x + W);
  const y1 = Math.min(r.y + r.h, v.y + H);
  return {
    x: ((x0 - v.x) * o.w) / W,
    y: ((y0 - v.y) * o.h) / H,
    w: (Math.max(0, x1 - x0) * o.w) / W,
    h: (Math.max(0, y1 - y0) * o.h) / H,
  };
}

/** Moving the overview's frame by (dx, dy) overview px moves the picture the other way. */
export function moveByOverview(v: View, dx: number, dy: number, n: Size, s: Stage): View {
  const m = usable(n);
  const o = overviewSize(m);
  return moveBy(v, (-dx * m.w * v.k) / o.w, (-dy * m.h * v.k) / o.h, m, s);
}
