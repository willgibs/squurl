// The comparison as it stands at this moment: what its parts read between two renders, and the few
// measures they share.
import type { Item, ItemID } from "@squurl/api/types";
import type { Point, Rect } from "../shell/zoom.ts";
import type { Laying } from "./arrange.ts";
import type { Alone, Scale, Together } from "./together.ts";

export interface Place {
  /** Where all of it stands at Fit, and what it is zoomed in. */
  at: Rect;
  frame: Rect;
  /** Its part of the window. */
  pane: Rect;
}

export interface Scene {
  items: readonly Item[];
  places: ReadonlyMap<ItemID, Place>;
  whole: Rect;
  t: Together;
  alone: ReadonlyMap<ItemID, Alone>;
  /** Two that lie over each other. */
  laid: Laying | null;
  /** The one the zoom's numbers go by, and how far in all go. */
  lead: Scale;
  most: number;
}

export const NOBODY: ReadonlyMap<ItemID, Alone> = new Map();

export const clamp = (n: number, least: number, most: number): number =>
  Math.max(least, Math.min(most, n));

export const within = (p: Point, r: Rect): boolean =>
  p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;

export const common = (a: Rect, b: Rect): Rect => {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
};

/** The side of the edge at `x` that the first or the second of two is seen on. */
export const halfAt = (x: number, which: number, whole: Rect): Rect =>
  which === 0 ? { ...whole, w: x - whole.x } : { ...whole, x, w: whole.x + whole.w - x };
