// Where the pages of a PDF stand (PdfPages.tsx draws them): one under the other in a strip that is
// scrolled, each at its own Fit, or all at one zoom. Pure functions of the sizes, the window and the
// zoom. Pages of one size in a row are one run, so ten thousand alike cost what one does.
import type { ItemsPagesResult } from "@squurl/api/types";
import {
  clampView,
  fitArea,
  MAX_ZOOM,
  minZoom,
  openingView,
  ownSize,
  type Rect,
  type Size,
  type Stage,
} from "./zoom.ts";

/** Between two pages: more than the stage's foot and its top, or a neighbor's edge shows at rest. */
const GAP = 76;
/** At rest a neighbor is at least this far outside the window. */
const CLEAR = 8;
/** WebKit lays nothing out past 33.5 million px: a very long PDF zooms less far in. */
const TALLEST = 30_000_000;

export interface PdfDoc {
  readonly count: number;
  /** The first page of each run and its size, in points. */
  readonly runs: readonly { readonly page: number; readonly size: Size }[];
}

/** `least`: how far out it goes, where that is less than Fit (`Size.paper`). */
export function pdfDoc(
  count: number,
  sizes: ItemsPagesResult["sizes"],
  least?: number,
): PdfDoc | null {
  if (count < 1 || sizes.length === 0) return null;
  let points = 0;
  sizes.forEach((z, i) => {
    points += ((sizes[i + 1]?.page ?? count + 1) - z.page) * z.height;
  });
  const paper = { most: Math.min(MAX_ZOOM, TALLEST / points), pages: count, least };
  return {
    count,
    runs: sizes.map((z) => ({ page: z.page, size: { w: z.width, h: z.height, paper } })),
  };
}

/** The last entry at or before `value`, by `key`; the list is in order and not empty. */
function atOrBefore<T>(list: readonly T[], value: number, key: (t: T) => number): T {
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (key(list[mid] as T) <= value) lo = mid;
    else hi = mid - 1;
  }
  return list[lo] as T;
}

/** A page's own size, in points: what the core goes by. */
export const pointsOf = (doc: PdfDoc, page: number): Size =>
  atOrBefore(doc.runs, page, (r) => r.page).size;

/** The same in the page's pixels, at 100%. */
export const sizeOf = (doc: PdfDoc, page: number): Size => ownSize(pointsOf(doc, page));

interface Run {
  page: number;
  k: number;
  w: number;
  h: number;
  /** The top of its first page in the strip, and from one page's top to the next. */
  top: number;
  stride: number;
  /** The window's y of a page's top when it rests at its top, and at its foot: one while it fits. */
  hi: number;
  lo: number;
}

export interface Strip {
  /** What is scrolled, in px. */
  readonly width: number;
  readonly height: number;
  scale(page: number): number;
  /** Where a page stands in what is scrolled. */
  rect(page: number): Rect;
  /** How far down it is scrolled with the page at rest, its top in view. */
  rest(page: number): number;
  /** The page at a height in what is scrolled; the gap between two belongs to the nearer. */
  at(y: number): number;
}

/** `zoom` null: each page as it opens, at its own Fit. */
export function stripOf(doc: PdfDoc, s: Stage, zoom: number | null): Strip {
  const area = fitArea(s);
  const runs: Run[] = [];
  let widest = 0;
  let last: Run | undefined;
  for (const { page, size: points } of doc.runs) {
    const size = ownSize(points);
    const k = zoom === null ? openingView(size, s).k : Math.max(minZoom(size, s), zoom);
    // Whole pixels at rest, where the picture that flew in from the card stands.
    const px = zoom === null ? Math.round : (n: number) => n;
    const w = Math.max(1, px(size.w * k));
    const h = Math.max(1, px(size.h * k));
    // About the same middle as before its height was rounded, as that picture stands (`openingRect`).
    const off = (size.h * k - h) / 2;
    const edge = (y: number) => Math.round(clampView({ k, x: 0, y }, size, s).y + off);
    const hi = edge(Number.POSITIVE_INFINITY);
    const lo = edge(Number.NEGATIVE_INFINITY);
    const under = s.h - (lo + h) + CLEAR;
    const run: Run = {
      page,
      k,
      w,
      h,
      hi,
      lo,
      top: hi,
      stride: h + Math.max(GAP, under, hi + CLEAR),
    };
    if (last)
      run.top =
        last.top +
        (page - last.page - 1) * last.stride +
        last.h +
        Math.max(GAP, s.h - (last.lo + last.h) + CLEAR, hi + CLEAR);
    runs.push(run);
    widest = Math.max(widest, w);
    last = run;
  }
  const across = Math.max(widest, area.w);
  const of = (page: number) => atOrBefore(runs, page, (r) => r.page);
  const top = (r: Run, page: number) => Math.round(r.top + (page - r.page) * r.stride);
  const end = last as Run;
  return {
    width: s.w + across - area.w,
    height: top(end, doc.count) + s.h - end.lo,
    scale: (page) => of(page).k,
    rect(page) {
      const r = of(page);
      return { x: Math.round(area.x + (across - r.w) / 2), y: top(r, page), w: r.w, h: r.h };
    },
    rest: (page) => top(of(page), page) - of(page).hi,
    at(y) {
      const r = atOrBefore(runs, y, (x) => x.top);
      const next = runs[runs.indexOf(r) + 1];
      const until = (next?.page ?? doc.count + 1) - 1;
      const page = Math.min(until, r.page + Math.max(0, Math.floor((y - r.top) / r.stride)));
      const foot = top(r, page) + r.h;
      const below = page < doc.count ? top(of(page + 1), page + 1) : Number.POSITIVE_INFINITY;
      return y - foot > below - y ? page + 1 : page;
    },
  };
}

/** The part of a page on screen, looked at closely. */
export interface PagePart {
  /** Thousandths of a screen pixel to the point. */
  readonly scale: number;
  /** Pixels of the whole page at that scale, from its top left. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
/** What is asked of the host for a page: all of it, that many pixels wide, or a part. */
export type PageAsk = { readonly width: number } | PagePart;

/** Whole steps, so that a small move asks for the same part again. */
const STEP = 64;

/**
 * The part of a page inside the window, at the screen's own pixels; null when none of it is, or
 * when the whole page as it is (`width` px of it) is already as sharp. One that goes out to its own
 * size is drawn at that as well: a logo made small from a large picture is not as crisp.
 */
export function partOf(
  /** In points, and how many points of the screen one of them is. */
  size: Size,
  k: number,
  /** Where the page is drawn, and the window: in the page's pixels, `dpr` of the screen's each. */
  at: Rect,
  win: Size,
  dpr: number,
  width: number,
): PagePart | null {
  const scale = Math.round(k * dpr * 1000);
  const [W, H] = [Math.ceil((size.w * scale) / 1000), Math.ceil((size.h * scale) / 1000)];
  if (size.paper?.least === undefined ? W <= width : W === width) return null;
  const from = (edge: number) => Math.max(0, Math.floor((-edge * dpr) / STEP) * STEP);
  const to = (edge: number, room: number, all: number) =>
    Math.min(all, Math.ceil(((room - edge) * dpr) / STEP) * STEP);
  const [x, y] = [from(at.x), from(at.y)];
  const [w, h] = [to(at.x, win.w, W) - x, to(at.y, win.h, H) - y];
  return w > 0 && h > 0 ? { scale, x, y, w, h } : null;
}
