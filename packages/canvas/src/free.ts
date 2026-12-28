/** A free place on a board: where something new covers nothing that is there. */

import { arrowBounds, arrowOf } from "./arrow.ts";
import type { BoardDoc, BoardNode, Box, Point } from "./model.ts";
import { takeBox } from "./take.ts";

/** What is there, as far as something new has to keep off it. */
export interface Taken {
  box: Box;
  /** A frame: something new may stand wholly inside it, and never across its edge. */
  inside?: boolean;
}

/** Room above a frame for its title, in the board's px. */
export const TITLE_ROOM = 34;

/** Everything on a board that something new must not cover. `boxOf` is the box a thing really takes. */
export function takenOn(doc: BoardDoc, boxOf: (n: BoardNode) => Box): Taken[] {
  return [...doc.nodes.values()].flatMap((n): Taken[] => {
    if (n.arrow) return [{ box: arrowBounds(arrowOf(n, n.arrow)) }];
    const box = boxOf(n);
    const caption = takeBox(n);
    if (caption) return [{ box }, { box: caption }];
    if (!n.frame) return [{ box }];
    const title = { x: box.x, y: box.y - TITLE_ROOM, w: box.w, h: TITLE_ROOM };
    return n.frame.title ? [{ box, inside: true }, { box: title }] : [{ box, inside: true }];
  });
}

/** From and to, along one axis; what is between the two is taken. */
type Span = readonly [number, number];

/**
 * The place nearest to `at` for the middle of a box of this size, `gap` away from everything
 * there. There always is one: beyond all of it.
 *
 * A place that is as near as can be touches what keeps it from being nearer, so only the lines
 * that do have to be looked at: for each upright one what is taken along it is worked out, and the
 * free point on it that is nearest is the best there.
 */
export function freePlace(
  taken: readonly Taken[],
  size: { w: number; h: number },
  at: Point,
  gap: number,
): Box {
  const [halfW, halfH] = [size.w / 2 + gap, size.h / 2 + gap];
  // Where the middle cannot be. Inside a frame it can, as far as the whole box fits.
  const walls = taken.map(({ box: b, inside }) => ({
    x: [b.x - halfW, b.x + b.w + halfW] as Span,
    y: [b.y - halfH, b.y + b.h + halfH] as Span,
    room:
      inside && b.w >= 2 * halfW && b.h >= 2 * halfH
        ? {
            x: [b.x + halfW, b.x + b.w - halfW] as Span,
            y: [b.y + halfH, b.y + b.h - halfH] as Span,
          }
        : null,
  }));
  const lines = new Set([at.x]);
  for (const w of walls) {
    for (const x of w.x) lines.add(x);
    for (const x of w.room?.x ?? []) lines.add(x);
  }
  let best: Point | null = null;
  let least = Number.POSITIVE_INFINITY;
  for (const x of [...lines].sort((a, b) => Math.abs(a - at.x) - Math.abs(b - at.x))) {
    const across = Math.abs(x - at.x);
    if (across >= least) break;
    const spans: Span[] = [];
    for (const w of walls) {
      if (x <= w.x[0] || x >= w.x[1]) continue;
      if (w.room && x >= w.room.x[0] && x <= w.room.x[1]) {
        spans.push([w.y[0], w.room.y[0]], [w.room.y[1], w.y[1]]);
      } else spans.push(w.y);
    }
    const y = nearestFree(spans, at.y);
    const far = Math.hypot(across, y - at.y);
    if (far < least) {
      least = far;
      best = { x, y };
    }
  }
  const { x, y } = best ?? at;
  return { x: Math.round(x - size.w / 2), y: Math.round(y - size.h / 2), w: size.w, h: size.h };
}

/** The number nearest to `at` that is within none of the spans; their ends are free. */
function nearestFree(spans: Span[], at: number): number {
  // Grown from where `at` is: whatever overlaps the stretch taken around it makes it longer.
  let [low, high] = [at, at];
  const over = spans.sort((a, b) => a[0] - b[0]);
  let stretch: [number, number] | null = null;
  for (const [from, to] of over) {
    if (stretch && from < stretch[1]) stretch[1] = Math.max(stretch[1], to);
    else {
      if (stretch && at > stretch[0] && at < stretch[1]) break;
      stretch = [from, to];
    }
  }
  if (stretch && at > stretch[0] && at < stretch[1]) [low, high] = stretch;
  return at - low <= high - at ? low : high;
}
