import { useEffect, useRef } from "react";
import type { FirstScreen } from "../host.ts";
import type { Mode } from "./views.ts";

/** The grid's loading as the shell keeps it, from the grid's progress (`progressed`). */
export interface GridStatus {
  state: "loading" | "ready" | "error";
  /** Every row of the view; while loading, the total its first page named (0 before it). */
  total: number;
  /**
   * Loading, and the first layout page has arrived: its rows are laid out and drawn while later
   * pages (2,000 rows each) are still on their way. Appending never moves a laid-out row.
   */
  partial: boolean;
}

export const GRID_LOADING: GridStatus = { state: "loading", total: 0, partial: false };

/**
 * The status once the grid has laid out `loaded` of the view's `total` rows. The same object while
 * nothing the shell shows changes, so a library of many pages draws the shell once, not per page.
 */
export function progressed(s: GridStatus, loaded: number, total: number): GridStatus {
  if (loaded >= total) return { state: "ready", total, partial: false };
  const partial = loaded > 0;
  return s.state === "loading" && s.partial === partial ? s : { state: "loading", total, partial };
}

/** No row is laid out yet: the shell shows its loading state, and no first screen is drawn. */
export function waitingForRows(s: GridStatus): boolean {
  return s.state === "loading" && !s.partial;
}

/** The first real screen the shell shows, or null while it still waits for the library. */
export function firstScreen(state: {
  error: boolean;
  mode: Mode;
  /** The library's own first answer (`snap.status` is `ready`). */
  libraryReady: boolean;
  grid: GridStatus;
  starting: boolean;
}): FirstScreen | null {
  if (state.error) return "error";
  if (state.mode !== "library") return state.mode;
  // The first page is enough: the window shows the rows at its top, and later pages only add
  // rows below them.
  if (!state.libraryReady || waitingForRows(state.grid)) return null;
  return state.starting ? "welcome" : "library";
}

const nextFrame = (step: () => void) => void requestAnimationFrame(step);

/**
 * Tells once that the first real screen has been drawn: two frames after the first
 * commit that showed it. The first frame paints it; at the second the painted frame has been
 * handed to the window, so a window shown then appears with it. A page whose frames never come
 * (a window off screen) never tells, and the host shows its window at its own limit.
 */
export function useFirstFrame(
  screen: FirstScreen | null,
  tell: (screen: FirstScreen) => void,
  frame: (step: () => void) => void = nextFrame,
): void {
  const told = useRef(false);
  useEffect(() => {
    if (!screen || told.current) return;
    told.current = true;
    // Smoke's report reads both marks (FirstScreenTimes.swift): when it was here, and its frame.
    performance.mark("first-screen");
    frame(() => {
      performance.mark("first-screen-frame");
      frame(() => tell(screen));
    });
  }, [screen, tell, frame]);
}
