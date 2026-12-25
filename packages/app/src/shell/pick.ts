// The lens a color is picked with from the open picture (PickColor.tsx), without its drawing: which
// pixel of the picture is under a point of the window, and where the lens stands beside that point.
import { pageZoom } from "@squurl/canvas/density";
import type { Point, Rect } from "./zoom.ts";

/** The lens shows so many pixels each way, the middle one the color it says, each drawn so large. */
export const CELLS = 11;
export const CELL = 9;
/** The ring of the color around them. */
export const RING = 5;
/** In points of the screen: a larger text leaves it as it is (pick-color.css). */
export const LENS = CELLS * CELL + 2 * RING;
/** The value's height, and the gap between it and the lens. */
export const VALUE = 24;
const GAP = 8;
/** From the point to the lens, so that the pointer never covers it. */
const AWAY = 16;
/** Half of the widest it gets, which is the value once it was copied. */
const HALF = 62;
/** It stays so far inside the window. */
const EDGE = 8;

export interface PickPlace {
  /** The middle of it across, and its top. */
  x: number;
  y: number;
  /** Under the point, where there is no room over it: the lens first, then its value. */
  below: boolean;
}

/** Where the lens and its value stand for a point of a window so wide. */
export function pickPlace(p: Point, width: number): PickPlace {
  const height = VALUE + GAP + LENS / pageZoom();
  const over = p.y - AWAY - height;
  const below = over < EDGE;
  return {
    x: Math.round(Math.max(EDGE + HALF, Math.min(width - EDGE - HALF, p.x))),
    y: Math.round(below ? p.y + AWAY : over),
    below,
  };
}

/** Where all of a picture of `w` by `h` is drawn that fills `r` and is cut to it, as `cover` does. */
export function coverRect(r: Rect, w: number, h: number): Rect {
  const k = Math.max(r.w / w, r.h / h);
  return { x: r.x + (r.w - w * k) / 2, y: r.y + (r.h - h * k) / 2, w: w * k, h: h * k };
}

const held = (v: number, most: number) => Math.max(0, Math.min(most, v));

/** The pixel of a picture of `w` by `h`, drawn at `r`, that is under a point of the window. */
export function pixelAt(p: Point, r: Rect, w: number, h: number): Point {
  return {
    x: held(Math.floor(((p.x - r.x) / r.w) * w), w - 1),
    y: held(Math.floor(((p.y - r.y) / r.h) * h), h - 1),
  };
}

/** The middle of that pixel in the window. */
export function middleOf(px: Point, r: Rect, w: number, h: number): Point {
  return { x: r.x + ((px.x + 0.5) / w) * r.w, y: r.y + ((px.y + 0.5) / h) * r.h };
}
