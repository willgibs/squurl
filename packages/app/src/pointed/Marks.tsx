// The corners around a detail on its picture: four thin ones, each in the ink that reads where it
// stands. In the hand they are longer, with a hairline between them.
import { type ReactElement, useRef } from "react";
import type { Rect } from "../shell/zoom.ts";
import type { CornerInk } from "./ink.ts";
import { type Frame, OUT, rectOn } from "./places.ts";
import { rideAt } from "./ride.ts";

const LONG = 12;
const LONG_IN_HAND = 18;
const SHORT = 5;

/** How long the strokes of a corner are: shorter on a small part, so that its corners stay four. */
export function cornerOf(f: Frame, on: Rect, hand: boolean): number {
  const least = Math.min(f.width * on.w, f.height * on.h) + 2 * OUT;
  return Math.max(SHORT, Math.min(hand ? LONG_IN_HAND : LONG, least / 3.2));
}

const CORNERS = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
] as const;

export function Mark(p: {
  frame: Frame;
  /** The picture, in what holds the corners. */
  on: Rect;
  long: number;
  /** How clear they are, from 0 to 1. */
  strength: number;
  /** Absent while they do not show: they fade in the ink they had. */
  inks: readonly CornerInk[] | undefined;
  hand?: boolean;
}): ReactElement {
  const r = rectOn(p.frame, p.on);
  const { x, y, width, height } = p.frame;
  const had = useRef(p.inks);
  if (p.inks) had.current = p.inks;
  return (
    <div
      className="sq-pointed-mark"
      style={{ opacity: p.strength }}
      data-hand={p.hand || undefined}
    >
      {p.hand ? (
        <b
          style={{ left: r.x - OUT, top: r.y - OUT, width: r.w + 2 * OUT, height: r.h + 2 * OUT }}
        />
      ) : null}
      {CORNERS.map((c, i) => {
        const ink = had.current?.[i];
        return (
          <i
            key={`${c.x} ${c.y}`}
            data-at={i}
            {...(ink ? { "data-ink": ink.ink, "data-soft": ink.soft || undefined } : {})}
            {...rideAt(x + c.x * width, y + c.y * height)}
            style={{
              left: c.x ? r.x + r.w + OUT - p.long : r.x - OUT,
              top: c.y ? r.y + r.h + OUT - p.long : r.y - OUT,
              width: p.long,
              height: p.long,
            }}
          />
        );
      })}
    </div>
  );
}
