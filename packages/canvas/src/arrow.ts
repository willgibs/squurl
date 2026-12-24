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
  return linePath(a, 0, 1, origin) + headPath(a, origin);
}

/** A piece of an arrow: its line from one `t` to another, with the head for the last one. */
export interface Piece {
  t0: number;
  t1: number;
  head: boolean;
}

export const piecePath = (a: Arrow, { t0, t1, head }: Piece, origin: Point): string =>
  linePath(a, t0, t1, origin) + (head ? headPath(a, origin) : "");

/**
 * The same as paths to be drawn one after the other, each over the end of the one before. Only the
 * line's own beginning and its head are round: a piece ends where the thing under it does.
 */
export function pieceLines(a: Arrow, p: Piece, origin: Point): { d: string; round: boolean }[] {
  if (p.t0 === 0) return [{ d: piecePath(a, p, origin), round: true }];
  const line = { d: linePath(a, p.t0, p.t1, origin), round: false };
  return p.head ? [line, { d: headPath(a, origin), round: true }] : [line];
}

/** The soft shade under a line, from its edge inward: how wide it is, and how strong. */
export const SHADE = [
  { width: 13, alpha: 0.08 },
  { width: 10, alpha: 0.12 },
  { width: 7, alpha: 0.18 },
  { width: 4.5, alpha: 0.4 },
] as const;
export const shadeOf = (ink: "light" | "dark" | null): string =>
  ink === "dark" ? "#ffffff" : "#000000";

/** A point on the line, `t` from its beginning (0) to its tip (1). */
export function pointOn(a: Arrow, t: number): Point {
  const c = controlOf(a);
  const on = (p0: number, p1: number, p2: number) =>
    (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2;
  return { x: on(a.from.x, c.x, a.to.x), y: on(a.from.y, c.y, a.to.y) };
}

/** About how long the line is: between the straight way and the way by its control point. */
export function lengthOf(a: Arrow): number {
  const c = controlOf(a);
  const straight = Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y);
  const around =
    Math.hypot(c.x - a.from.x, c.y - a.from.y) + Math.hypot(a.to.x - c.x, a.to.y - c.y);
  return (straight * 2 + around) / 3;
}

/** The ends of the head's two strokes, which meet at the tip. */
export function barbsOf(a: Arrow): [Point, Point] {
  const c = controlOf(a);
  const angle = Math.atan2(a.to.y - c.y, a.to.x - c.x);
  const head = headOf(a);
  const barb = (t: number) => ({
    x: a.to.x - head * Math.cos(angle + t),
    y: a.to.y - head * Math.sin(angle + t),
  });
  return [barb(HEAD_ANGLE), barb(-HEAD_ANGLE)];
}

/** How long the head is: shorter on an arrow that is hardly longer itself. */
export const headOf = (a: Arrow): number =>
  Math.min(HEAD, Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y) * 0.6);

const written = (origin: Point) => (p: Point) =>
  `${(p.x - origin.x).toFixed(2)} ${(p.y - origin.y).toFixed(2)}`;

/** The line from one `t` to another as an SVG path, with (0, 0) at `origin`. */
export function linePath(a: Arrow, t0: number, t1: number, origin: Point): string {
  const at = written(origin);
  const c = controlOf(a);
  // The part of a quadratic curve is one too: its control point is the curve's own blossom there.
  const on = (p0: number, p1: number, p2: number) =>
    (1 - t0) * (1 - t1) * p0 + (t0 + t1 - 2 * t0 * t1) * p1 + t0 * t1 * p2;
  const mid = { x: on(a.from.x, c.x, a.to.x), y: on(a.from.y, c.y, a.to.y) };
  return `M${at(pointOn(a, t0))}Q${at(mid)} ${at(pointOn(a, t1))}`;
}

export function headPath(a: Arrow, origin: Point): string {
  const at = written(origin);
  const [one, other] = barbsOf(a);
  return `M${at(one)}L${at(a.to)}L${at(other)}`;
}

/** How far a point is from the line. */
export function distanceTo(a: Arrow, p: Point): number {
  let least = Number.POSITIVE_INFINITY;
  let last = a.from;
  for (let i = 1; i <= 16; i++) {
    const next = pointOn(a, i / 16);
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
