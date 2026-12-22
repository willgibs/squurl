import { type RefObject, useEffect, useLayoutEffect } from "react";
import type { HostServices } from "../host.ts";

/** The window buttons' centers, from the window's top: on the toolbar's line, or the page's. */
const TOOLBAR_LINE = 32;
const PAGE_LINE = 32;

/**
 * A page that takes the whole window while it is `open` (the stage): what is behind it takes no
 * focus and no click, and the window buttons sit on its first line. `besideRail` is a page over the
 * library alone, with the rail still in use. The selection bar keeps its own `inert`, and the
 * toasts stay reachable.
 *
 * Called after the page's own hooks: the focus has to be in the page before the rest goes inert,
 * as `inert` on an ancestor of the focused card drops the focus to the body.
 */
export function useWholeWindow(o: {
  shell: RefObject<HTMLElement | null>;
  open: boolean;
  besideRail?: boolean;
  railHidden: boolean;
  setWindowButtons: HostServices["setWindowButtons"];
}): void {
  const { shell, open, besideRail = false, railHidden, setWindowButtons } = o;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a rail brought back is a new element.
  useLayoutEffect(() => {
    const root = shell.current;
    if (!root) return;
    for (const el of root.querySelectorAll<HTMLElement>(
      ":scope > .sq-shell-grid-area, :scope > .sq-shell-rail, :scope > .sq-shell-toolbar-wrap",
    )) {
      el.inert = open || (besideRail && !el.classList.contains("sq-shell-rail"));
    }
  }, [shell, open, besideRail, railHidden]);
  // With the rail hidden they sit on the toolbar's line; else where the system puts them.
  useEffect(() => {
    setWindowButtons?.(open ? PAGE_LINE : railHidden ? TOOLBAR_LINE : null);
  }, [setWindowButtons, railHidden, open]);
}
