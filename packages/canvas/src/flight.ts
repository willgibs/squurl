/**
 * The way from one view of a board to another, as a hand goes over a table: it lifts, so that both
 * places are in sight for a moment, crosses, and comes down. The further it is, the higher it
 * lifts, and what passes the eye passes at one pace all the way.
 *
 * J. J. van Wijk and W. A. A. Nuij, "Smooth and efficient zooming and panning" (2003).
 */

import { lerp } from "@squurl/tokens";
import { clamp, type Size, toBoard, type Viewport } from "./geometry.ts";

export interface Flight {
  /** How long it is to the eye. */
  readonly length: number;
  /** Where it is after a share of its way, from 0 to 1. */
  at(share: number): Viewport;
}

/** How high it lifts: with more it would swoop, with less far things would race past. */
const LIFT = 1.2;
/** The time a way takes: some for lifting and coming down, the rest by how long it is. */
const LEAST_MS = 500;
const MOST_MS = 1500;
const MS_A_LENGTH = 340;

export const flightTime = (f: Flight): number =>
  clamp(LEAST_MS + f.length * MS_A_LENGTH, LEAST_MS, MOST_MS);

/** Where a view looks: the board's point in its middle, and how much of the board is across it. */
interface Look {
  x: number;
  y: number;
  across: number;
}
const lookOf = (v: Viewport, size: Size): Look => ({
  ...toBoard(v, { x: size.w / 2, y: size.h / 2 }),
  across: size.w / v.zoom,
});
function viewOf({ x, y, across }: Look, size: Size): Viewport {
  const zoom = size.w / across;
  return { zoom, x: size.w / 2 - x * zoom, y: size.h / 2 - y * zoom };
}

export function flight(from: Viewport, to: Viewport, size: Size): Flight {
  const [a, b] = [lookOf(from, size), lookOf(to, size)];
  const far = Math.hypot(b.x - a.x, b.y - a.y);
  const ends = (share: number) => (share <= 0 ? from : share >= 1 ? to : null);
  // Hardly to the side at all: only nearer or further.
  if (far < a.across * 1e-4) {
    const times = Math.log(b.across / a.across);
    return {
      length: Math.abs(times) / LIFT,
      at: (share) =>
        ends(share) ??
        viewOf(
          {
            x: lerp(a.x, b.x, share),
            y: lerp(a.y, b.y, share),
            across: a.across * Math.exp(times * share),
          },
          size,
        ),
    };
  }
  const [l2, l4] = [LIFT ** 2, LIFT ** 4];
  const turn = (across: number, sign: 1 | -1) =>
    -Math.asinh((b.across ** 2 - a.across ** 2 + sign * l4 * far ** 2) / (2 * across * l2 * far));
  const [r0, r1] = [turn(a.across, 1), turn(b.across, -1)];
  const length = (r1 - r0) / LIFT;
  return {
    length,
    at: (share) => {
      const end = ends(share);
      if (end) return end;
      const r = r0 + LIFT * length * share;
      const gone = (a.across * (Math.cosh(r0) * Math.tanh(r) - Math.sinh(r0))) / (l2 * far);
      return viewOf(
        {
          x: lerp(a.x, b.x, gone),
          y: lerp(a.y, b.y, gone),
          across: (a.across * Math.cosh(r0)) / Math.cosh(r),
        },
        size,
      );
    },
  };
}

/** Straight from one view to another, at an even height: along something long. */
export function along(from: Viewport, to: Viewport, size: Size): Flight {
  const [a, b] = [lookOf(from, size), lookOf(to, size)];
  return {
    length: Math.hypot(b.x - a.x, b.y - a.y) / Math.max(a.across, b.across),
    at: (share) => (share <= 0 ? from : share >= 1 ? to : between(from, to, share, size)),
  };
}

/** Between two views of about the same place: how one way is left for another without a jolt. */
export function between(a: Viewport, b: Viewport, share: number, size: Size): Viewport {
  const [p, q] = [lookOf(a, size), lookOf(b, size)];
  return viewOf(
    {
      x: lerp(p.x, q.x, share),
      y: lerp(p.y, q.y, share),
      across: Math.exp(lerp(Math.log(p.across), Math.log(q.across), share)),
    },
    size,
  );
}
