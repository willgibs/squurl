// The focused view's zoom model (round 10, boards R10-1 and R10-4). Pure functions, no DOM.
// Sizes are CSS px. A scale of 1 shows one file pixel per CSS pixel: "100%".

export interface Size {
  readonly w: number;
  readonly h: number;
}
export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Rect extends Point, Size {}

/** Where the picture is: its scale and the window position of its top-left corner. */
export interface View {
  readonly k: number;
  readonly x: number;
  readonly y: number;
}

/** The window, and what stands around the picture in it. */
export interface Stage {
  readonly w: number;
  readonly h: number;
  /** The width the Inspector takes from the right side. */
  readonly inspector: number;
  /** The width something takes from the left side (the rail); none when absent. */
  readonly left?: number | undefined;
  /** What a picture at Fit keeps at its sides and under it; MARGIN_SIDE and MARGIN when absent. */
  readonly margin?: Margin | undefined;
}

export interface Margin {
  readonly side?: number | undefined;
  readonly foot?: number | undefined;
}

/** Under a picture at Fit, and the closest a moved picture's foot comes to the stage's. The line
 * that names a picture while the Inspector is hidden (FocusCaption) fits in it. */
export const MARGIN = 48;
/** The same at its sides: a picture stands nearly to the view's edge. */
export const MARGIN_SIDE = 24;
/**
 * The same at the top, where it clears the view's controls (12 + 40 + 12): a picture that fits is
 * centered in the stage unless that would put its top under them (lane CD1: a page was).
 */
export const MARGIN_TOP = 64;
export const MAX_ZOOM = 8;
/** An item taller than this (height over width) opens at the width that fits, from its top. */
export const TALL = 3;
/** Zoom in and out step through these, and Fit. */
export const STOPS: readonly number[] = [0.25, 1 / 3, 0.5, 2 / 3, 1, 1.5, 2, 3, 4, 6, 8];
/** A stop this close above Fit is skipped: a step should be one you can see. */
const STEP_MIN = 1.15;
/** The overview's picture fits this box. */
export const OVERVIEW: Size = { w: 96, h: 200 };

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-3 * Math.max(b, 1e-6);

/** An item with no stated size (0 by 0, or broken) is taken as a square this large: at Fit it
 * fills the stage, as before round 10, rather than opening as a dot at 800%. */
export const UNSIZED: Size = { w: 1024, h: 1024 };

export function usable(n: Size): Size {
  return n.w > 0 && n.h > 0 && Number.isFinite(n.w * n.h) ? n : UNSIZED;
}

/** The part of the window between what stands at its sides. */
export function stageRect(s: Stage): Rect {
  const x = s.left ?? 0;
  return { x, y: 0, w: Math.max(1, s.w - x - s.inspector), h: Math.max(1, s.h) };
}

export const sideMargin = (s: Stage): number => s.margin?.side ?? MARGIN_SIDE;
export const footMargin = (s: Stage): number => s.margin?.foot ?? MARGIN;

/** The stage less its margin: where a picture at Fit sits. */
export function fitArea(s: Stage): Rect {
  const r = stageRect(s);
  const side = sideMargin(s);
  return {
    x: r.x + side,
    y: r.y + MARGIN_TOP,
    w: Math.max(1, r.w - 2 * side),
    h: Math.max(1, r.h - MARGIN_TOP - footMargin(s)),
  };
}

function containScale(n: Size, s: Stage): number {
  const a = fitArea(s);
  const m = usable(n);
  return Math.min(a.w / m.w, a.h / m.h);
}

/** Fit shows the whole item, never above 100%. */
export function fitScale(n: Size, s: Stage): number {
  return Math.min(1, containScale(n, s));
}

/** The width that fits, never above 100%. */
export function fitWidthScale(n: Size, s: Stage): number {
  return Math.min(1, fitArea(s).w / usable(n).w);
}

export function isTall(n: Size): boolean {
  const m = usable(n);
  return m.h > TALL * m.w;
}

export function clampZoom(k: number, n: Size, s: Stage): number {
  const lo = fitScale(n, s);
  return Number.isFinite(k) ? Math.min(MAX_ZOOM, Math.max(lo, k)) : lo;
}

// An axis that fits the stage less its margins is centered; a larger one moves until its edge is
// the margin inside the stage's edge: `lead` at the axis's start, `trail` at its end. Over something
// that stands at the foot (`trail` past MARGIN) it is centered in the room between the two.
function axis(
  pos: number,
  size: number,
  start: number,
  len: number,
  lead: number,
  trail: number,
): number {
  const spare = len - lead - trail - size;
  if (spare < -1e-6) return Math.min(start + lead, Math.max(start + len - trail - size, pos));
  if (trail > MARGIN) return start + lead + spare / 2;
  return Math.max(start + lead, start + (len - size) / 2);
}

/** Keeps a view's scale within Fit and 800% and its picture within the limits of moving. */
export function clampView(v: View, n: Size, s: Stage): View {
  const m = usable(n);
  const r = stageRect(s);
  const k = clampZoom(v.k, m, s);
  const side = sideMargin(s);
  return {
    k,
    x: axis(v.x, m.w * k, r.x, r.w, side, side),
    y: axis(v.y, m.h * k, r.y, r.h, MARGIN_TOP, footMargin(s)),
  };
}

/** The view an item opens at: Fit; a tall item at the width that fits, from its top; an item
 * smaller than the stage at the largest whole-number zoom that fits, up to 800%. */
export function openingView(n: Size, s: Stage): View {
  const m = usable(n);
  const c = containScale(m, s);
  if (c >= 1) return clampView({ k: Math.min(MAX_ZOOM, Math.floor(c)), x: 0, y: 0 }, m, s);
  if (isTall(m)) return clampView({ k: fitWidthScale(m, s), x: 0, y: fitArea(s).y }, m, s);
  return clampView({ k: fitScale(m, s), x: 0, y: 0 }, m, s);
}

export function fitView(n: Size, s: Stage): View {
  return clampView({ k: fitScale(n, s), x: 0, y: 0 }, n, s);
}

/** The next zoom in (`1`) or out (`-1`) from `k`: the stops, Fit and, for a tall item, Fit width. */
export function zoomStep(k: number, dir: 1 | -1, n: Size, s: Stage): number {
  const fit = fitScale(n, s);
  const stops = [fit, ...STOPS.filter((z) => z >= fit * STEP_MIN)];
  if (isTall(n)) stops.push(fitWidthScale(n, s));
  stops.sort((a, b) => a - b);
  if (dir > 0) return stops.find((z) => z > k && !near(z, k)) ?? clampZoom(k, n, s);
  return [...stops].reverse().find((z) => z < k && !near(z, k)) ?? fit;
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
  const m = usable(n);
  const a = fitArea(s);
  return m.w * v.k > a.w + 0.5 || m.h * v.k > a.h + 0.5;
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

export function viewRect(v: View, n: Size): Rect {
  const m = usable(n);
  return { x: v.x, y: v.y, w: m.w * v.k, h: m.h * v.k };
}

/** Where an item opens, on whole pixels (as the morph placed it before round 10). */
export function openingRect(n: Size, s: Stage): Rect {
  const r = viewRect(openingView(n, s), n);
  const w = Math.max(1, Math.round(r.w));
  const h = Math.max(1, Math.round(r.h));
  return { x: Math.round(r.x + (r.w - w) / 2), y: Math.round(r.y + (r.h - h) / 2), w, h };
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
