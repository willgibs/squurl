// Windowing: which items are mounted, how the document scroll maps to content
// coordinates, and the scroll-speed and edge-autoscroll rules. Pure functions.
import { type Layout, queryRect } from "./layout.ts";

/**
 * Browsers cap an element's height near 2^25 px (33,554,432; 1/64 px layout
 * units). Stay comfortably below it.
 */
export const DEFAULT_MAX_SCROLL_HEIGHT = 30_000_000;

/**
 * Maps the scroller's scrollTop to content coordinates. When the content fits
 * under the cap the mapping is the identity. Otherwise the spacer is capped and
 * scrolling is scaled, so 1 px of scrollbar travel moves `ratio` px of content.
 */
export interface ScrollMapping {
  /** Height of the scrollable spacer element. */
  spacer: number;
  /** Content px per scroll px (1 when the content fits). */
  ratio: number;
}

export function scrollMapping(
  docHeight: number,
  viewportHeight: number,
  maxHeight = DEFAULT_MAX_SCROLL_HEIGHT,
): ScrollMapping {
  if (docHeight <= maxHeight || maxHeight <= viewportHeight) return { spacer: docHeight, ratio: 1 };
  return { spacer: maxHeight, ratio: (docHeight - viewportHeight) / (maxHeight - viewportHeight) };
}

export const toContent = (m: ScrollMapping, scrollTop: number): number => scrollTop * m.ratio;
export const toScroll = (m: ScrollMapping, contentTop: number): number => contentTop / m.ratio;

/** Chunk size for the card layer origin in scaled mode; keeps card offsets small. */
export const LAYER_CHUNK = 1_000_000;

/**
 * Where the card layer sits. Cards are placed at `contentY - base`, and the
 * layer is translated by `offset` inside the scroller. In identity mode both
 * are 0, so nothing is written per scroll frame.
 */
export function layerPlacement(
  m: ScrollMapping,
  scrollTop: number,
): { base: number; offset: number } {
  if (m.ratio === 1) return { base: 0, offset: 0 };
  const c = toContent(m, scrollTop);
  const base = Math.floor(c / LAYER_CHUNK) * LAYER_CHUNK;
  return { base, offset: Math.round(scrollTop - c + base) };
}

/** Sorted, de-duplicated union of a window query and extra indices (pins). */
export function mergeIndices(base: number[], extra: Iterable<number>): number[] {
  const out = base;
  for (const i of extra) if (i >= 0) out.push(i);
  out.sort((a, b) => a - b);
  let n = 0;
  for (let i = 0; i < out.length; i++) {
    if (i === 0 || out[i] !== out[i - 1]) out[n++] = out[i] as number;
  }
  out.length = n;
  return out;
}

/**
 * The mounted set: items intersecting the viewport plus `overscan` above and
 * below (content coordinates, top of the layout = 0), plus pinned indices.
 */
export function visibleIndices(
  l: Layout,
  top: number,
  height: number,
  overscan: number,
  pinned: Iterable<number> = [],
): number[] {
  const out = queryRect(l, -Infinity, top - overscan, Infinity, top + height + overscan);
  return mergeIndices(out, pinned);
}

export function sameIndices(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Scroll speed in px/ms between two samples. */
export function scrollSpeed(prevTop: number, prevT: number, top: number, t: number): number {
  const dt = t - prevT;
  return dt > 0 ? Math.abs(top - prevTop) / dt : 0;
}

/**
 * Edge autoscroll for the lasso: signed px/ms. Zero inside the band; grows
 * quadratically to `max` at the edge and stays at `max` beyond it.
 */
export function autoscrollVelocity(
  pointerY: number,
  top: number,
  bottom: number,
  edge = 56,
  max = 2.4,
): number {
  if (pointerY < top + edge) {
    const k = Math.min(1, (top + edge - pointerY) / edge);
    return -max * k * k;
  }
  if (pointerY > bottom - edge) {
    const k = Math.min(1, (pointerY - (bottom - edge)) / edge);
    return max * k * k;
  }
  return 0;
}

/** Scroll height estimate while pages are still arriving: average height per item so far. */
export function estimatedHeight(laidOut: number, count: number, total: number): number {
  if (count === 0 || count >= total) return laidOut;
  return Math.round(laidOut + (laidOut / count) * (total - count));
}
