// Where the keys go when an open board has gone: back to what had them before it opened.
import { useLayoutEffect, useRef } from "react";
import { focusIsFree } from "../shell/focus.ts";

/** The focus is nowhere, or in the board that is on its way out. */
const isFree = () => focusIsFree(".sq-board-page");

/**
 * Gives the focus back as the open board goes, to what had it or else through `otherwise`. The
 * page of boards sees to its own cards, and whatever has the focus by then keeps it.
 */
export function useFocusBack(open: boolean, otherwise: () => void): void {
  const had = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const latest = useRef(otherwise);
  latest.current = otherwise;
  // Read while rendering: by the commit the board has the focus, and what it covers is inert.
  if (open && !wasOpen.current && typeof document !== "undefined") {
    had.current = isFree() ? null : (document.activeElement as HTMLElement);
  }
  useLayoutEffect(() => {
    if (open === wasOpen.current) return;
    wasOpen.current = open;
    if (open) return;
    const back = had.current;
    had.current = null;
    if (!isFree()) return;
    // What the board covered can take the focus again once this change is on the page.
    const frame = requestAnimationFrame(() => {
      if (!isFree()) return;
      if (back?.isConnected) back.focus({ preventScroll: true });
      if (isFree()) latest.current();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
}
