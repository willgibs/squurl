// Keyboard commands for the grid, separated from the DOM so they can be tested.
import { type Direction, type Layout, neighbor, pageNeighbor } from "./layout.ts";

export type Move = Direction | "home" | "end" | "pageUp" | "pageDown";

export type GridCommand =
  | { type: "move"; move: Move; extend: boolean; focusOnly: boolean }
  | { type: "selectAll" }
  | { type: "clear" }
  | { type: "open" };

export interface KeyInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

const MOVES: Record<string, Move> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageUp",
  PageDown: "pageDown",
};

/** Maps a key event to a grid command, or null to let it through. */
export function commandForKey(e: KeyInput): GridCommand | null {
  const cmd = e.metaKey || e.ctrlKey;
  if (e.altKey) return null;
  const move = MOVES[e.key];
  if (move) return { type: "move", move, extend: e.shiftKey, focusOnly: cmd && !e.shiftKey };
  if (cmd && !e.shiftKey && e.key.toLowerCase() === "a") return { type: "selectAll" };
  if (e.key === "Escape") return { type: "clear" };
  if ((e.key === "Enter" || e.key === " ") && !cmd) return { type: "open" };
  return null;
}

/**
 * Where focus goes. With no current focus, any move lands on `fallback` (the
 * first visible item). Page moves travel one viewport height.
 */
export function moveFocus(
  l: Layout,
  idx: number,
  move: Move,
  pageHeight: number,
  fallback = 0,
): number {
  if (l.count === 0) return -1;
  if (move === "home") return 0;
  if (move === "end") return l.count - 1;
  if (idx < 0 || idx >= l.count) return Math.max(0, Math.min(l.count - 1, fallback));
  if (move === "pageUp") return pageNeighbor(l, idx, -pageHeight);
  if (move === "pageDown") return pageNeighbor(l, idx, pageHeight);
  return neighbor(l, idx, move);
}
