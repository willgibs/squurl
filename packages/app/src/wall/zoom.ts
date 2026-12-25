// The way between the grid and the wall: one zoom about one thing. Everything on it is a straight line
// in `reach`, how far the zoom has come in size, so that the wall round the thing, the cards on their
// way to their places and the thing itself stay one picture all the way, forward, backward and under
// a pinch. Pure: the canvas and the cards both draw from this.
import type { Rect } from "../grid/layout.ts";

/** One zoom: a thing's place on the wall and in the grid, both in the window. */
export interface Zoom {
  readonly wall: Rect;
  readonly card: Rect;
  /** How many times larger the card is than its tile. */
  readonly times: number;
}

export function zoomOn(wall: Rect, card: Rect): Zoom {
  // By the area, for a card may be cut to another shape than its tile.
  const times = Math.sqrt((card.w * card.h) / Math.max(1e-6, wall.w * wall.h));
  return { wall, card, times: Math.max(1.01, times) };
}

/**
 * How much of the way in size is done where the zoom stands at `p`, 0 on the wall and 1 in the grid.
 * A step of `p` makes things larger by the same factor wherever it is taken, as a hand's pinch does.
 */
export function reach(times: number, p: number): number {
  return (times ** p - 1) / (times - 1);
}

const mix = (a: number, b: number, u: number) => a + (b - a) * u;

/** Where something is that goes from one place to another, at `u` of the way. */
export function between(from: Rect, to: Rect, u: number): Rect {
  return {
    x: mix(from.x, to.x, u),
    y: mix(from.y, to.y, u),
    w: mix(from.w, to.w, u),
    h: mix(from.h, to.h, u),
  };
}

/** The wall under the zoom: a point of it is drawn at `x * k + dx`, `y * k + dy`. */
export function camera(z: Zoom, u: number): { k: number; dx: number; dy: number } {
  const k = mix(1, z.times, u);
  const cx = z.wall.x + z.wall.w / 2;
  const cy = z.wall.y + z.wall.h / 2;
  return {
    k,
    dx: mix(cx, z.card.x + z.card.w / 2, u) - cx * k,
    dy: mix(cy, z.card.y + z.card.h / 2, u) - cy * k,
  };
}

/** What the wall shows of itself at `p`: whole until the cards are most of what is seen. */
export function wallShows(p: number): number {
  const t = Math.min(1, Math.max(0, (p - 0.6) / 0.35));
  return 1 - t * t * (3 - 2 * t);
}

/** Where a pinch of `scale` has brought a zoom that began at `p`: what is under the fingers keeps to them. */
export function pinched(z: Zoom, p: number, scale: number): number {
  return Math.min(1, Math.max(0, p + Math.log(Math.max(1e-3, scale)) / Math.log(z.times)));
}

/** So much closer or farther apart the fingers mean another size of cards, or the wall and back. */
export const STEP = 1.28;

/**
 * Which end a zoom goes to that is let go of at `p`, going on by `speed` of the way in a second, with
 * the fingers `scale` times as far apart as at the end it comes from.
 */
export function letGo(p: number, speed: number, from: 0 | 1, scale: number): 0 | 1 {
  const [gone, on, wide] = from === 0 ? [p, speed, scale] : [1 - p, -speed, 1 / scale];
  // A step is meant, as it is among the cards' sizes, unless the hand was on its way back. A small part
  // of the way is too: with many things a hand cannot pinch all of it.
  const goes = (wide >= STEP && on > -0.5) || gone + on * 0.12 > 0.2;
  return goes ? (from === 0 ? 1 : 0) : from;
}
