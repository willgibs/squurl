// Where the person was looking on each board, for when it opens again: the board's point in the
// middle of the window, and the zoom. A preference of the window, never an edit. A board that
// showed everything is not kept, so it opens fitted to the window as it is then.
import type { BoardID } from "@squurl/api/types";
import type { Size, Viewport } from "@squurl/canvas";

/** The board, the point's x and y, and the zoom. The one left last comes first. */
export type LookedAt = readonly [id: string, x: number, y: number, zoom: number];

/** Boards kept; one not opened for that long shows everything again. */
export const LOOKED_AT_MOST = 60;

const middleOf = (size: Size) => ({ x: size.w / 2, y: size.h / 2 });

/** `list` after a board was left at `v`, or left showing everything (null). */
export function leftAt(
  list: readonly LookedAt[],
  id: BoardID,
  v: Viewport | null,
  size: Size,
): readonly LookedAt[] {
  const others = list.filter((x) => x[0] !== id);
  if (!v || size.w === 0) return others.length === list.length ? list : others;
  const c = middleOf(size);
  const at: LookedAt = [
    id,
    Math.round((c.x - v.x) / v.zoom),
    Math.round((c.y - v.y) / v.zoom),
    Math.round(v.zoom * 1000) / 1000,
  ];
  return [at, ...others].slice(0, LOOKED_AT_MOST);
}

/** The same place in the middle of a window of this size; null to show everything. */
export function lookAgain(list: readonly LookedAt[], id: BoardID, size: Size): Viewport | null {
  const at = list.find((x) => x[0] === id);
  if (!at) return null;
  const [, x, y, zoom] = at;
  const c = middleOf(size);
  return { zoom, x: c.x - x * zoom, y: c.y - y * zoom };
}
