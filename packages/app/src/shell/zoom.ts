// The focused view's zoom model (round 10, boards R10-1 and R10-4). Pure functions, no DOM.
// Sizes are CSS px. A scale of 1 shows one file pixel per point of the screen: "100%". That is one
// CSS px, unless the page is drawn larger for larger text: `ownSize` turns a file's size into CSS px.
import { pageZoom } from "@squurl/canvas/density";

export interface Size {
  readonly w: number;
  readonly h: number;
  /**
   * A page of a PDF, in points: it has no pixels of its own, so Fit fills the stage also above
   * 100%. `most` is the closest zoom; `pages`, how many the PDF has. `least`: how far out it goes
   * where that is less than Fit, as an SVG does to its own size.
   */
  readonly paper?:
    | { readonly most: number; readonly pages: number; readonly least?: number | undefined }
    | undefined;
  /**
   * The closest zoom of a picture that would take too much memory closer in (`closestOf`): where that
   * is less than Fit, Fit is the end.
   */
  readonly closest?: number | undefined;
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
/** An item with no stated size (0 by 0, or broken) is taken as a square this large: at Fit it
 * fills the stage, as before round 10, rather than opening as a dot at 800%. */
export const UNSIZED: Size = { w: 1024, h: 1024 };

/**
 * At its own size a picture of more pixels than this takes WebKit over a gigabyte. The largest
 * photographs of common cameras stay below it.
 */
export const MANY_PIXELS = 104_000_000;
/** So many are read of a larger one: WebKit reads a picture at half its size, or a quarter, where the
 * screen shows no more of it. */
const READ_PIXELS = 64_000_000;

/** How far in a picture is seen on a screen of `ratio` pixels to the point; undefined as far as any
 * other. */
export function closestOf({ w, h }: Size, ratio: number): number | undefined {
  const pixels = w * h;
  if (!(pixels > MANY_PIXELS)) return undefined;
  let part = 1 / 2;
  while (pixels * part * part > READ_PIXELS) part /= 2;
  return part / Math.max(1, ratio);
}

/** How large a file of so many pixels is in the page at 100%, whatever the text size. */
export function ownSize(n: Size): Size {
  const zoom = pageZoom();
  return zoom === 1 ? n : { ...n, w: n.w / zoom, h: n.h / zoom };
}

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

const most = (n: Size) => (n.paper ? Number.POSITIVE_INFINITY : 1);

/** Fit shows the whole item, never above 100%; a page fills the stage. */
export function fitScale(n: Size, s: Stage): number {
  return Math.min(most(n), containScale(n, s));
}

/** The width that fits, never above 100%, a page excepted. */
export function fitWidthScale(n: Size, s: Stage): number {
  return Math.min(most(n), fitArea(s).w / usable(n).w);
}

/** Among other pages a tall one is shown whole, as they are. */
export function isTall(n: Size): boolean {
  const m = usable(n);
  return m.h > TALL * m.w && (m.paper?.pages ?? 1) === 1;
}

/** The closest zoom; a small page can fill the stage from further in. */
export function maxZoom(n: Size, s: Stage): number {
  if (n.paper) return Math.max(n.paper.most, fitScale(n, s));
  return Math.max(fitScale(n, s), Math.min(MAX_ZOOM, n.closest ?? MAX_ZOOM));
}

/** Whether a picture is never seen at its own size. */
export const stopsShort = (n: Size, s: Stage): boolean =>
  n.closest !== undefined && maxZoom(n, s) < 1;

/** The farthest zoom: Fit, or the own size of one that Fit shows larger. */
export function minZoom(n: Size, s: Stage): number {
  return Math.min(fitScale(n, s), n.paper?.least ?? Number.POSITIVE_INFINITY);
}

export function clampZoom(k: number, n: Size, s: Stage): number {
  if (!Number.isFinite(k)) return fitScale(n, s);
  return Math.min(maxZoom(n, s), Math.max(minZoom(n, s), k));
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
  if (c >= 1 && !m.paper)
    return clampView({ k: Math.min(MAX_ZOOM, Math.floor(c)), x: 0, y: 0 }, m, s);
  if (isTall(m)) return clampView({ k: fitWidthScale(m, s), x: 0, y: fitArea(s).y }, m, s);
  return clampView({ k: fitScale(m, s), x: 0, y: 0 }, m, s);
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
