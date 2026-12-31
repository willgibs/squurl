// Where a thing stands in the window. A picture is whole and as large as the window lets it be; one
// far taller than wide is a page, which is as wide as is good to read and longer than the window.
import type { Rect } from "../../grid/layout.ts";
import { isTall, type Size, usable } from "../zoom.ts";

/** What a picture keeps clear of the window's edges, by the window's shorter side. */
const marginOf = ({ w, h }: Size): number =>
  Math.round(Math.min(72, Math.max(24, Math.min(w, h) * 0.055)));
/** A small picture is drawn so many times its size at the most: closer, it is only a blur. */
const MOST = 2;
/** A page's part of the window's width, and its least width in px where the window has them. */
const PAGE = 0.62;
const PAGE_LEAST = 420;
const PAGE_MOST = 1120;

export interface Place extends Rect {
  /** How far a page goes up until its foot is seen; 0 for what is whole. */
  travel: number;
}

export function placeOf(size: Size, view: Size): Place {
  const n = usable(size);
  const margin = marginOf(view);
  const room = { w: Math.max(1, view.w - 2 * margin), h: Math.max(1, view.h - 2 * margin) };
  if (isTall(n)) {
    const w = Math.round(Math.min(room.w, PAGE_MOST, Math.max(PAGE_LEAST, view.w * PAGE)));
    const h = Math.round((n.h * w) / n.w);
    if (h > room.h) return { x: Math.round((view.w - w) / 2), y: margin, w, h, travel: h - room.h };
  }
  const k = Math.min(room.w / n.w, room.h / n.h, n.paper ? Number.POSITIVE_INFINITY : MOST);
  const w = Math.max(1, Math.round(n.w * k));
  const h = Math.max(1, Math.round(n.h * k));
  return { x: Math.round((view.w - w) / 2), y: Math.round((view.h - h) / 2), w, h, travel: 0 };
}

/** How far a picture drifts while it stands: never out of the window. */
export const driftOf = (view: Size): number => Math.round(marginOf(view) * 0.4);
