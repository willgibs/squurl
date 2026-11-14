/** Rectangles, the viewport transform, resize and snapping. Pure functions, no DOM. */

import type { Box } from "./model.ts";
import { MIN_SIZE } from "./model.ts";
import type { Point } from "./ops.ts";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

// --- rectangles ---

export function right(b: Box): number {
  return b.x + b.w;
}
export function bottom(b: Box): number {
  return b.y + b.h;
}
export function center(b: Box): Point {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

export function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function containsBox(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

export function containsPoint(b: Box, p: Point): boolean {
  return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
}

/** Smallest box around all boxes, or null for none. */
export function union(boxes: Iterable<Box>): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The box spanned by two corner points, in any order. */
export function boxFromPoints(a: Point, b: Point): Box {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}

export function inflate(b: Box, by: number): Box {
  return { x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 };
}

// --- viewport ---

/** Screen = world * zoom + (x, y). Screen coordinates are CSS px inside the canvas element. */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export function toWorld(v: Viewport, p: Point): Point {
  return { x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom };
}

export function toScreen(v: Viewport, p: Point): Point {
  return { x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y };
}

export function boxToScreen(v: Viewport, b: Box): Box {
  return { x: b.x * v.zoom + v.x, y: b.y * v.zoom + v.y, w: b.w * v.zoom, h: b.h * v.zoom };
}

/** The world rectangle a viewport of `size` shows. */
export function visibleWorld(v: Viewport, size: { w: number; h: number }): Box {
  return { x: -v.x / v.zoom, y: -v.y / v.zoom, w: size.w / v.zoom, h: size.h / v.zoom };
}

/** Zooms by `factor`, keeping the world point under screen point `at` fixed. Clamped. */
export function zoomAt(v: Viewport, at: Point, factor: number): Viewport {
  const zoom = clampZoom(v.zoom * factor);
  const k = zoom / v.zoom;
  return { zoom, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k };
}

export function panBy(v: Viewport, dx: number, dy: number): Viewport {
  return { zoom: v.zoom, x: v.x + dx, y: v.y + dy };
}

/** A viewport that shows `b` centred with `padding` screen px around it, at most `maxZoom`. */
export function fitBox(
  b: Box,
  size: { w: number; h: number },
  padding = 64,
  maxZoom = 1,
): Viewport {
  const aw = Math.max(1, size.w - padding * 2);
  const ah = Math.max(1, size.h - padding * 2);
  const zoom = clampZoom(Math.min(maxZoom, aw / Math.max(b.w, 1), ah / Math.max(b.h, 1)));
  const c = center(b);
  return { zoom, x: size.w / 2 - c.x * zoom, y: size.h / 2 - c.y * zoom };
}

// --- resize ---

export type Handle = "nw" | "ne" | "sw" | "se";
export const HANDLES: readonly Handle[] = ["nw", "ne", "sw", "se"];

/** The corner a handle drags, and the opposite corner that stays put. */
export function handleCorners(b: Box, h: Handle): { moving: Point; fixed: Point } {
  const l = b.x;
  const t = b.y;
  const r = b.x + b.w;
  const btm = b.y + b.h;
  switch (h) {
    case "nw":
      return { moving: { x: l, y: t }, fixed: { x: r, y: btm } };
    case "ne":
      return { moving: { x: r, y: t }, fixed: { x: l, y: btm } };
    case "sw":
      return { moving: { x: l, y: btm }, fixed: { x: r, y: t } };
    case "se":
      return { moving: { x: r, y: btm }, fixed: { x: l, y: t } };
  }
}

/**
 * The box after dragging handle `h` of `start` to world point `p`. The opposite corner stays
 * put; the box never flips or shrinks below MIN_SIZE. With `aspect` (w / h), the ratio is kept,
 * following whichever axis moved further.
 */
export function resizeBox(start: Box, h: Handle, p: Point, aspect?: number): Box {
  const { fixed } = handleCorners(start, h);
  const sx = h === "ne" || h === "se" ? 1 : -1;
  const sy = h === "sw" || h === "se" ? 1 : -1;
  let w = Math.max(MIN_SIZE, (p.x - fixed.x) * sx);
  let hh = Math.max(MIN_SIZE, (p.y - fixed.y) * sy);
  if (aspect && aspect > 0) {
    if (w / start.w >= hh / start.h) hh = w / aspect;
    else w = hh * aspect;
    if (hh < MIN_SIZE) {
      hh = MIN_SIZE;
      w = hh * aspect;
    }
    if (w < MIN_SIZE) {
      w = MIN_SIZE;
      hh = w / aspect;
    }
  }
  return { x: sx > 0 ? fixed.x : fixed.x - w, y: sy > 0 ? fixed.y : fixed.y - hh, w, h: hh };
}

// --- snapping ---

/** A guide line in world coordinates: vertical (`axis: "x"`) at `at` from `from` to `to`. */
export interface Guide {
  axis: "x" | "y";
  at: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

function stops(b: Box, axis: "x" | "y"): number[] {
  return axis === "x" ? [b.x, b.x + b.w / 2, b.x + b.w] : [b.y, b.y + b.h / 2, b.y + b.h];
}

/**
 * Snaps a moving box to the edges and centres of `others`. `threshold` is in world units (screen
 * px / zoom). Returns the correction to add and the guides to draw at the snapped position.
 * Only the `axes` given are snapped; the moving box's own edge stops can be limited with
 * `movingStops` (resize snaps only the edges that move).
 */
export function snapBox(
  moving: Box,
  others: readonly Box[],
  threshold: number,
  opts: { axes?: { x: boolean; y: boolean }; movingStops?: { x?: number[]; y?: number[] } } = {},
): SnapResult {
  const axes = opts.axes ?? { x: true, y: true };
  const best = { x: Infinity, y: Infinity };
  for (const axis of ["x", "y"] as const) {
    if (!axes[axis]) continue;
    const mine = opts.movingStops?.[axis] ?? stops(moving, axis);
    for (const o of others) {
      for (const s of stops(o, axis)) {
        for (const m of mine) {
          const d = s - m;
          if (Math.abs(d) <= threshold && Math.abs(d) < Math.abs(best[axis])) best[axis] = d;
        }
      }
    }
  }
  const dx = Number.isFinite(best.x) ? best.x : 0;
  const dy = Number.isFinite(best.y) ? best.y : 0;
  const snapped = { ...moving, x: moving.x + dx, y: moving.y + dy };
  const guides: Guide[] = [];
  for (const axis of ["x", "y"] as const) {
    if (!Number.isFinite(best[axis])) continue;
    const mine = (opts.movingStops?.[axis] ?? stops(moving, axis)).map(
      (m) => m + (axis === "x" ? dx : dy),
    );
    const seen = new Map<number, Guide>();
    for (const o of others) {
      for (const s of stops(o, axis)) {
        if (!mine.some((m) => Math.abs(m - s) < 1e-6)) continue;
        const [a0, a1] = axis === "x" ? [o.y, o.y + o.h] : [o.x, o.x + o.w];
        const [b0, b1] =
          axis === "x" ? [snapped.y, snapped.y + snapped.h] : [snapped.x, snapped.x + snapped.w];
        const g = seen.get(s);
        const from = Math.min(a0, b0, g?.from ?? Infinity);
        const to = Math.max(a1, b1, g?.to ?? -Infinity);
        seen.set(s, { axis, at: s, from, to });
      }
    }
    guides.push(...seen.values());
  }
  return { dx, dy, guides };
}
