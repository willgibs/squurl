/** Rectangles, the viewport and resizing. Pure functions, no DOM. */

import type { Box, Point } from "./model.ts";
import { MIN_SIDE } from "./ops.ts";

export type { Box, Point };

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 8;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clampZoom = (zoom: number) => clamp(zoom, MIN_ZOOM, MAX_ZOOM);

// --- rectangles ---

export const center = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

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

/** The smallest box around all of them, or null for none. */
export function union(boxes: Iterable<Box>): Box | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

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

export const sameBox = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// --- the viewport ---

/** Screen = board * zoom + (x, y), in CSS px from the top left of the board's element. */
export interface Viewport extends Point {
  zoom: number;
}
export interface Size {
  w: number;
  h: number;
}
/** What floats over the board's edges, which Fit keeps clear of. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function toBoard(v: Viewport, p: Point): Point {
  return { x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom };
}
export function toScreen(v: Viewport, p: Point): Point {
  return { x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y };
}
export function boxToScreen(v: Viewport, b: Box): Box {
  return { x: b.x * v.zoom + v.x, y: b.y * v.zoom + v.y, w: b.w * v.zoom, h: b.h * v.zoom };
}
/** The part of the board a view of this size shows. */
export function visible(v: Viewport, size: Size): Box {
  return { x: -v.x / v.zoom, y: -v.y / v.zoom, w: size.w / v.zoom, h: size.h / v.zoom };
}

/** Zooms to `zoom`, keeping what is under the screen point `at` where it is. */
export function zoomTo(v: Viewport, at: Point, zoom: number): Viewport {
  const next = clampZoom(zoom);
  const k = next / v.zoom;
  return { zoom: next, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k };
}

export function panBy(v: Viewport, dx: number, dy: number): Viewport {
  return { zoom: v.zoom, x: v.x + dx, y: v.y + dy };
}

/** The room inside the insets. */
export function clearArea(size: Size, insets: Insets): Box {
  return {
    x: insets.left,
    y: insets.top,
    w: Math.max(1, size.w - insets.left - insets.right),
    h: Math.max(1, size.h - insets.top - insets.bottom),
  };
}

/** Shows all of `b` in the middle of the clear room, at most at `most`. */
export function fitBox(b: Box, size: Size, insets: Insets, most = 1): Viewport {
  const area = clearArea(size, insets);
  const zoom = clampZoom(Math.min(most, area.w / Math.max(b.w, 1), area.h / Math.max(b.h, 1)));
  const [c, m] = [center(b), center(area)];
  return { zoom, x: m.x - c.x * zoom, y: m.y - c.y * zoom };
}

/** Keeps at least `keep` screen px of what is on the board in the clear room, so it is never lost. */
export function withinReach(
  v: Viewport,
  bounds: Box | null,
  size: Size,
  insets: Insets,
  keep = 80,
): Viewport {
  if (!bounds) return v;
  const b = boxToScreen(v, bounds);
  const area = clearArea(size, insets);
  const kx = Math.min(keep, b.w, area.w);
  const ky = Math.min(keep, b.h, area.h);
  const x = clamp(b.x, area.x + kx - b.w, area.x + area.w - kx);
  const y = clamp(b.y, area.y + ky - b.h, area.y + area.h - ky);
  return x === b.x && y === b.y ? v : { zoom: v.zoom, x: v.x + x - b.x, y: v.y + y - b.y };
}

/** How far from an edge a drag scrolls the board, and its speed at the edge in px per ms. */
export const EDGE = 40;
const EDGE_SPEED = 1.1;

/** Which way and how fast the view should move while a drag is held near its edge (px per ms). */
export function edgePull(p: Point, size: Size): Point {
  const pull = (at: number, len: number) => {
    const edge = Math.min(EDGE, len / 4);
    const depth = at < edge ? edge - at : at > len - edge ? len - edge - at : 0;
    const k = clamp(depth / edge, -1, 1);
    return k * Math.abs(k) * EDGE_SPEED;
  };
  return { x: pull(p.x, size.w), y: pull(p.y, size.h) };
}

// --- resizing ---

export type Corner = "nw" | "ne" | "sw" | "se";
export type Side = "n" | "e" | "s" | "w";
export type Handle = Corner | Side;
export const CORNERS: readonly Corner[] = ["nw", "ne", "sw", "se"];
export const SIDES: readonly Side[] = ["n", "e", "s", "w"];

/** The edges a handle moves: -1 the left or top one, 1 the right or bottom one, 0 neither. */
export function edgesOf(h: Handle): { x: -1 | 0 | 1; y: -1 | 0 | 1 } {
  return {
    x: h.includes("w") ? -1 : h.includes("e") ? 1 : 0,
    y: h.includes("n") ? -1 : h.includes("s") ? 1 : 0,
  };
}

/**
 * `start` with a handle moved by (dx, dy). The opposite corner or side stays, or with
 * `fromCenter` the middle does. It never flips and no side goes under MIN_SIDE (or under what it
 * already was). With `ratio` (w / h) the shape is kept, following the axis that grew the most.
 */
export function resized(
  start: Box,
  h: Handle,
  dx: number,
  dy: number,
  opts: { ratio?: number | undefined; fromCenter?: boolean } = {},
): Box {
  const e = edgesOf(h);
  const k = opts.fromCenter ? 2 : 1;
  const leastW = Math.min(MIN_SIDE, start.w);
  const leastH = Math.min(MIN_SIDE, start.h);
  let w = Math.max(leastW, start.w + dx * e.x * k);
  let hh = Math.max(leastH, start.h + dy * e.y * k);
  const { ratio } = opts;
  if (ratio && ratio > 0) {
    const byWidth = e.y === 0 || (e.x !== 0 && w / start.w >= hh / start.h);
    if (byWidth) hh = w / ratio;
    else w = hh * ratio;
    const grow = Math.max(leastW / w, leastH / hh, 1);
    w *= grow;
    hh *= grow;
  }
  const place = (at: number, was: number, is: number, edge: -1 | 0 | 1) =>
    opts.fromCenter || edge === 0 ? at + (was - is) / 2 : edge === 1 ? at : at + was - is;
  return { x: place(start.x, start.w, w, e.x), y: place(start.y, start.h, hh, e.y), w, h: hh };
}

/** A box scaled with everything else inside `from` when `from` becomes `to`. */
export function scaledWith(b: Box, from: Box, to: Box): Box {
  const kx = from.w > 0 ? to.w / from.w : 1;
  const ky = from.h > 0 ? to.h / from.h : 1;
  return { x: to.x + (b.x - from.x) * kx, y: to.y + (b.y - from.y) * ky, w: b.w * kx, h: b.h * ky };
}
