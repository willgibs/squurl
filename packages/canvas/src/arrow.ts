/** Arrows: a box's diagonal, bowed. The curve is the contract's (`BoardNodeArrow`). */

import type { BoardCorner, BoardNodeArrow } from "@squurl/api/types";
import type { Box, Point } from "./model.ts";

export type { BoardCorner, BoardNodeArrow };

/** Line width, and the length and half angle of the open head, in the board's px. */
export const ARROW_WIDTH = 2.5;
const HEAD = 15;
const HEAD_ANGLE = 0.5;

export interface Arrow {
  from: Point;
  to: Point;
  bend: number;
}

export function arrowOf(box: Box, a: BoardNodeArrow): Arrow {
  const right = a.start === "top_right" || a.start === "bottom_right";
  const low = a.start === "bottom_left" || a.start === "bottom_right";
  const [x0, x1] = [box.x, box.x + box.w];
  const [y0, y1] = [box.y, box.y + box.h];
  return {
    from: { x: right ? x1 : x0, y: low ? y1 : y0 },
    to: { x: right ? x0 : x1, y: low ? y0 : y1 },
    bend: a.bend,
  };
}

/** The box and the corner that say an arrow between two points. */
export function boxOfArrow(from: Point, to: Point): { box: Box; start: BoardCorner } {
  const vertical = from.y <= to.y ? "top" : "bottom";
  const side = from.x <= to.x ? "left" : "right";
  return {
    box: {
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      w: Math.abs(to.x - from.x),
      h: Math.abs(to.y - from.y),
    },
    start: `${vertical}_${side}`,
  };
}

/** The curve's control point. */
export function controlOf({ from, to, bend }: Arrow): Point {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  return { x: (from.x + to.x) / 2 - bend * dy, y: (from.y + to.y) / 2 + bend * dx };
}

/** The middle of the line, where it is bent by hand. */
export function middleOf(a: Arrow): Point {
  const c = controlOf(a);
  return { x: (a.from.x + a.to.x + c.x * 2) / 4, y: (a.from.y + a.to.y + c.y * 2) / 4 };
}

/** The bend that takes the line's middle nearest to `p`; straight when it is nearly so. */
export function bendThrough(from: Point, to: Point, p: Point, straightWithin = 0): number {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const long = dx * dx + dy * dy;
  if (long === 0) return 0;
  const [mx, my] = [p.x - (from.x + to.x) / 2, p.y - (from.y + to.y) / 2];
  // The middle moves half as far as the control point.
  const across = (-dy * mx + dx * my) / long;
  if (Math.abs(across) * Math.sqrt(long) <= straightWithin) return 0;
  return Math.min(1, Math.max(-1, across * 2));
}

/** The line and its head as one SVG path, with (0, 0) at `origin`. */
export function arrowPath(a: Arrow, origin: Point): string {
  const c = controlOf(a);
  const angle = Math.atan2(a.to.y - c.y, a.to.x - c.x);
  const long = Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y);
  const head = Math.min(HEAD, long * 0.6);
  const at = (p: Point) => `${(p.x - origin.x).toFixed(2)} ${(p.y - origin.y).toFixed(2)}`;
  const barb = (t: number) =>
    at({ x: a.to.x - head * Math.cos(angle + t), y: a.to.y - head * Math.sin(angle + t) });
  return (
    `M${at(a.from)}Q${at(c)} ${at(a.to)}` + `M${barb(HEAD_ANGLE)}L${at(a.to)}L${barb(-HEAD_ANGLE)}`
  );
}

/** How far a point is from the line. */
export function distanceTo(a: Arrow, p: Point): number {
  const c = controlOf(a);
  let least = Number.POSITIVE_INFINITY;
  let last = a.from;
  for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    const on = (p0: number, p1: number, p2: number) =>
      (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2;
    const next = { x: on(a.from.x, c.x, a.to.x), y: on(a.from.y, c.y, a.to.y) };
    const [dx, dy] = [next.x - last.x, next.y - last.y];
    const long = dx * dx + dy * dy;
    const k = long === 0 ? 0 : ((p.x - last.x) * dx + (p.y - last.y) * dy) / long;
    const along = Math.min(1, Math.max(0, k));
    least = Math.min(least, Math.hypot(p.x - last.x - dx * along, p.y - last.y - dy * along));
    last = next;
  }
  return least;
}

/** Everything the arrow draws on: its bow may leave its box. */
export function arrowBounds(a: Arrow): Box {
  const c = controlOf(a);
  // A quadratic curve reaches its furthest where its slope along an axis is 0.
  const reach = (p0: number, p1: number, p2: number): [number, number] => {
    const d = p0 - 2 * p1 + p2;
    const t = d === 0 ? 0 : (p0 - p1) / d;
    const at = t > 0 && t < 1 ? (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2 : p0;
    return [Math.min(p0, p2, at), Math.max(p0, p2, at)];
  };
  const [x0, x1] = reach(a.from.x, c.x, a.to.x);
  const [y0, y1] = reach(a.from.y, c.y, a.to.y);
  const pad = ARROW_WIDTH + HEAD * Math.sin(HEAD_ANGLE);
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
}

/** The point at the end of a drag from `from`, held to eighths of a turn. */
export function eighths(from: Point, p: Point): Point {
  const [dx, dy] = [p.x - from.x, p.y - from.y];
  const turn = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const long = dx * Math.cos(turn) + dy * Math.sin(turn);
  return { x: from.x + long * Math.cos(turn), y: from.y + long * Math.sin(turn) };
}
