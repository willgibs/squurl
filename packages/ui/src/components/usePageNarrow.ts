import { type RefObject, useLayoutEffect, useRef, useState } from "react";

/**
 * The Agents and Activity pages turn to one column below this width of the page itself (not the
 * window's). Measured in WebKit and Chromium on the stories (lane AG1): beside the Allow agents
 * card the intro keeps its 520 px lede down to 834 px; a paired app's name keeps 120 px in the left
 * column down to 774 px; and the longest sub line the stories give, a twin's "Read · paired Nov 24
 * · not used yet" (199 px beside the Read / Add / Organize control, 172 px), stays whole down to
 * 914 px. The largest of the three, rounded up: a window of 1200 (Settings' content is the window
 * less 284 px). From this width up the two columns stand as drawn.
 */
export const PAGE_ONE_COLUMN_BELOW = 916;

/**
 * Below this width of the page a paired app's Read / Add / Organize control (or Resume) goes under
 * its name and line: beside the control the name line holds the name and its presence ("Working
 * now", 88 px with its dot and gap), and the name keeps 120 px of it down to 516 px (measured as
 * above), so at the window's smallest (436 px) it would not.
 */
export const ROWS_STACKED_BELOW = 516;

/** How a page this wide lays out; a page not laid out yet (0) stands as drawn. */
export interface PageFold {
  /** One column: the header's parts under each other, then each column under the last. */
  narrow: boolean;
  /** A paired app's control under its name and line. */
  stacked: boolean;
}

export function pageFold(width: number): PageFold {
  const laid = width > 0;
  return {
    narrow: laid && width < PAGE_ONE_COLUMN_BELOW,
    stacked: laid && width < ROWS_STACKED_BELOW,
  };
}

/**
 * Follows the element's own width, as the toolbar's fold does: a `ResizeObserver` and a measured
 * decision, which the page writes as `data-narrow` and `data-stacked` for settings.css to read.
 * Measured before the first paint, so a page opened in a narrow window never shows two columns
 * first. Either fold only makes the page taller, so a scroll bar it brings narrows the page further
 * and the choice holds: nothing flips back and forth at a threshold.
 */
export function usePageNarrow<T extends HTMLElement>(): [RefObject<T | null>, PageFold] {
  const ref = useRef<T>(null);
  const [fold, setFold] = useState<PageFold>({ narrow: false, stacked: false });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const next = pageFold(el.getBoundingClientRect().width);
      setFold((f) => (f.narrow === next.narrow && f.stacked === next.stacked ? f : next));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, fold];
}
