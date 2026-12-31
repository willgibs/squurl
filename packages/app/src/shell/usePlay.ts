// Whether what the grid shows is played (./play): it belongs to the visit it was asked for on, as See
// Everything does, so going anywhere ends it.
import { useCallback, useEffect, useState } from "react";
import type { LibraryRows } from "./useLibraryRows.ts";
import type { LibraryView } from "./useLibraryView.ts";
import type { ViewId } from "./views.ts";

export interface Playing {
  /** It fills the window. */
  on: boolean;
  /** For the menus and the key; undefined where there is nothing to play. */
  start: (() => void) | undefined;
  /** Plays the page that is gone to with the next `go`, once its rows are here. */
  startNext(view: ViewId): void;
  end(): void;
}

export function usePlay(o: {
  view: LibraryView;
  rows: LibraryRows;
  /** Something else lies over the page, or the library is not open. */
  away: boolean;
}): Playing {
  const { visits, view, mode } = o.view;
  const { state, total } = o.rows.status;
  const [asked, ask] = useState<{ visit: number; view: ViewId } | null>(null);
  const [begun, setBegun] = useState<typeof asked>(null);
  // What is out of sight on purpose is not for a second display.
  const can = mode === "library" && view !== "hidden" && view !== "trash" && !o.away;
  const isHere = can && asked !== null && asked.visit === visits && asked.view === view;
  const isReady = o.rows.isCurrent && state === "ready";
  // Rows that change under it, or are read again, do not end it.
  if (isHere && isReady && total > 0 && begun !== asked) setBegun(asked);
  const isIdle = asked !== null && ((!isHere && asked.visit <= visits) || (isReady && total === 0));
  useEffect(() => {
    if (isIdle) ask(null);
  }, [isIdle]);
  return {
    on: isHere && begun === asked,
    start: can && total > 0 ? () => ask({ visit: visits, view }) : undefined,
    startNext: (next) => ask({ visit: visits + 1, view: next }),
    end: useCallback(() => ask(null), []),
  };
}
