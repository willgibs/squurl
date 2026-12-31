// Several pictures zoomed and moved as one. Pure functions, no DOM.
//
// Each picture has a frame: where all of it stands at Fit. Zoomed `z` times, everything in a frame
// grows about one point, which is at the same share of every frame. So the same part of each picture
// is seen at the same place, however large or whatever shape they are, and no picture ever leaves the
// place it has at Fit empty. Two that lie over each other have one frame between them.
import { MAX_ZOOM, type Point, type Rect } from "../shell/zoom.ts";
import { STOPS } from "../shell/zooming.ts";

export interface Together {
  /** Times the size at Fit; never under 1. */
  readonly z: number;
  /** The point everything grows about, as shares of a frame. */
  readonly x: number;
  readonly y: number;
}

/** How one picture was moved alone, to line it up: its size, and its way in shares of its frame. */
export interface Alone {
  readonly k: number;
  readonly x: number;
  readonly y: number;
}

export const AT_FIT: Together = { z: 1, x: 0.5, y: 0.5 };
export const IN_LINE: Alone = { k: 1, x: 0, y: 0 };

/** Lined up by hand, a picture is made so much smaller or larger at most. */
const ALONE_LEAST = 0.25;
const ALONE_MOST = 4;
/** A step this small would hardly be seen. */
const STEP_MIN = 1.15;

const clamp = (n: number, least: number, most: number) => Math.min(most, Math.max(least, n));
const share = (n: number) => clamp(n, 0, 1);

export const isFit = (t: Together): boolean => t.z <= 1 + 1e-6;

/** Where a picture that stands at `at` in its `frame` is drawn. */
export function drawnAt(at: Rect, frame: Rect, t: Together, alone: Alone = IN_LINE): Rect {
  const about = { x: frame.x + frame.w * t.x, y: frame.y + frame.h * t.y };
  // Made smaller or larger by itself, it stays where its middle is.
  const own = {
    x: at.x + frame.w * alone.x + (at.w * (1 - alone.k)) / 2,
    y: at.y + frame.h * alone.y + (at.h * (1 - alone.k)) / 2,
  };
  return {
    x: about.x + (own.x - about.x) * t.z,
    y: about.y + (own.y - about.y) * t.z,
    w: at.w * alone.k * t.z,
    h: at.h * alone.k * t.z,
  };
}

/** The zoom that is seen when every picture has gone `p` of its way from one to another. */
export function between(from: Together, to: Together, p: number): Together {
  const z = from.z + (to.z - from.z) * p;
  if (z <= 1 + 1e-6) return AT_FIT;
  // A picture's corner goes in a straight line, and how far out it is comes of both the zoom and its
  // point: that is what is shared out, not the point.
  const axis = (a: number, b: number) => {
    const [out, next] = [a * (from.z - 1), b * (to.z - 1)];
    return share((out + (next - out) * p) / (z - 1));
  };
  return { z, x: axis(from.x, to.x), y: axis(from.y, to.y) };
}

/** Zoomed to `z`, with what lies under `p` in this frame staying there. */
export function zoomAt(t: Together, z: number, p: Point, frame: Rect, most: number): Together {
  const to = clamp(Number.isFinite(z) ? z : 1, 1, Math.max(1, most));
  if (to <= 1 + 1e-6) return AT_FIT;
  const axis = (about: number, at: number) => {
    // Its place in the frame before the zoom: that is the share of the picture under the pointer.
    const under = about + (at - about) / t.z;
    return share((at - under * to) / (1 - to));
  };
  return {
    z: to,
    x: axis(t.x, (p.x - frame.x) / frame.w),
    y: axis(t.y, (p.y - frame.y) / frame.h),
  };
}

/** Moved by a hand's px in this frame; the others go the same share of theirs. */
export function movedBy(t: Together, dx: number, dy: number, frame: Rect): Together {
  if (isFit(t)) return t;
  return {
    z: t.z,
    x: share(t.x - dx / (frame.w * (t.z - 1))),
    y: share(t.y - dy / (frame.h * (t.z - 1))),
  };
}

/** One picture moved alone by a hand's px. Its middle stays in its frame, so it cannot be lost. */
export function aloneBy(a: Alone, dx: number, dy: number, frame: Rect, t: Together): Alone {
  return {
    k: a.k,
    x: clamp(a.x + dx / (frame.w * t.z), -0.5, 0.5),
    y: clamp(a.y + dy / (frame.h * t.z), -0.5, 0.5),
  };
}

/** One picture alone made `by` times as large, with what lies under `p` staying there. */
export function aloneZoom(
  a: Alone,
  by: number,
  p: Point,
  at: Rect,
  frame: Rect,
  t: Together,
): Alone {
  const k = clamp(a.k * by, ALONE_LEAST, ALONE_MOST);
  const was = drawnAt(at, frame, t, a);
  const now = drawnAt(at, frame, t, { ...a, k });
  const f = k / a.k;
  return aloneBy(
    { ...a, k },
    p.x - (p.x - was.x) * f - now.x,
    p.y - (p.y - was.y) * f - now.y,
    frame,
    t,
  );
}

/** A picture as the zoom's numbers go by it: how large it is at Fit, of its own size. */
export interface Scale {
  /** Its pixels. */
  readonly pixels: number;
  /** Points of the screen for each of its own at Fit. */
  readonly fit: number;
  /** The closest zoom of one that would take too much memory closer in. */
  readonly closest?: number | undefined;
}

/** The one with the most pixels: 100% is where that one is seen at its own size. */
export function leadOf(all: readonly Scale[]): Scale {
  return all.reduce((a, b) => (b.pixels > a.pixels ? b : a));
}

/** How far in they go: until the finest is at 800%, or the first would take too much memory. */
export function mostOf(all: readonly Scale[]): number {
  const far = Math.max(...all.map((s) => MAX_ZOOM / s.fit));
  const held = all.flatMap((s) => (s.closest === undefined ? [] : [s.closest / s.fit]));
  return Math.max(1, Math.min(far, ...held));
}

/** The next zoom in or out: the stops of an open picture, for the one the numbers go by. */
export function stepFrom(z: number, dir: 1 | -1, lead: Scale, most: number): number {
  const stops = [1, ...STOPS.map((k) => k / lead.fit).filter((s) => s >= STEP_MIN)];
  if (dir > 0) return Math.min(most, stops.find((s) => s > z * (1 + 1e-3)) ?? most);
  return stops.reverse().find((s) => s < z * (1 - 1e-3)) ?? 1;
}
