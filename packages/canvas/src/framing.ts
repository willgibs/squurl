/**
 * How a stop (stops.ts) is looked at in a window of some size, and how the mat closes around it as
 * the camera comes down: for presenting a board (present.ts) and for a movie of that (movie.ts).
 */

import type { Step } from "./along.ts";
import { clamp, fitBox, type Insets, MAX_ZOOM, type Size, type Viewport } from "./geometry.ts";
import { type BoardDoc, type Box, boxOf, canCrop, type NodeID } from "./model.ts";
import type { Stop } from "./stops.ts";

/** The mat opens over the first of the way, and closes over the last of it. */
export const OPEN_BY = 0.3;
export const CLOSE_FROM = 0.55;
/** Room around what is not a frame, as a share of the window's shorter side. */
const ROOM = { board: 0.06, item: 0.1 };
/** The whole of a small board is not blown up past this. */
const BOARD_MOST = 2;
/** Nor a note or a page past this. */
const CARD_MOST = 3;

/** How far the mat is closed after a share of a way: around where it comes from, */
export const opens = (share: number): number => Math.max(0, 1 - share / OPEN_BY);
/** and around where it goes to. */
export const closes = (share: number): number => soft((share - CLOSE_FROM) / (1 - CLOSE_FROM));
const soft = (k: number) => (k <= 0 ? 0 : k * k * (3 - 2 * k));

/** The whole of a stop, as large as the window lets it be. */
export function fitStop({ id, kind, box }: Stop, size: Size, doc: BoardDoc): Viewport {
  if (kind === "frame") return fitBox(box, size, all(0), MAX_ZOOM);
  const room = all(Math.round(Math.min(size.w, size.h) * ROOM[kind]));
  if (kind === "board") return fitBox(box, size, room, BOARD_MOST);
  const n = id && doc.get(id);
  const item = n ? doc.itemOf(n) : undefined;
  // A picture no larger than its file, as in the focused view; a card of words can grow.
  const most = n && canCrop(item) ? (item.width * (n.item?.crop?.w ?? 1)) / n.w : CARD_MOST;
  return fitBox(box, size, room, clamp(most, 1, MAX_ZOOM));
}

/** What is seen there, as it is read: at a step also what a frame in it holds. */
export function thingsSeen(stop: Stop, step: Step | undefined, doc: BoardDoc): readonly NodeID[] {
  if (!step) return stop.things;
  const seen = new Set(step.things);
  return stop.things.filter((id) => {
    const frame = doc.get(id)?.frameId;
    return seen.has(id) || (frame !== undefined && seen.has(frame));
  });
}

/** A thing drawn by hand into a corner may miss it by so much, in the board's px. */
const NEAR_CORNER = 0.5;

export type Corner = "tl" | "tr" | "br" | "bl";

/**
 * The corners of a thing that reach a corner of the page it is on. They are square there: rounded,
 * they would leave a speck of the page's ground in each corner of the window.
 */
export function squareCorners(page: Box, thing: Box): Corner[] {
  const left = thing.x <= page.x + NEAR_CORNER && thing.x + thing.w > page.x;
  const right = thing.x + thing.w >= page.x + page.w - NEAR_CORNER && thing.x < page.x + page.w;
  const top = thing.y <= page.y + NEAR_CORNER && thing.y + thing.h > page.y;
  const bottom = thing.y + thing.h >= page.y + page.h - NEAR_CORNER && thing.y < page.y + page.h;
  const reached = { tl: top && left, tr: top && right, br: bottom && right, bl: bottom && left };
  return (Object.keys(reached) as Corner[]).filter((c) => reached[c]);
}

/** Of these things, those with such corners, as `data-square` has them. */
export function squaredOn(
  page: Box,
  ids: Iterable<NodeID>,
  doc: BoardDoc,
): ReadonlyMap<NodeID, string> {
  const squared = new Map<NodeID, string>();
  for (const id of ids) {
    const n = doc.get(id);
    if (!n || n.text || n.arrow) continue;
    const corners = squareCorners(page, boxOf(n));
    if (corners.length > 0) squared.set(id, corners.join(" "));
  }
  return squared;
}

const all = (v: number): Insets => ({ top: v, right: v, bottom: v, left: v });
