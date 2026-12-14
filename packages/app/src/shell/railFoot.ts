import { type RefObject, useLayoutEffect, useState } from "react";

/** Three rows in view (3 x 30 px and two 2 px gaps), the least the list keeps. */
export const LIST_MIN_ROWS_HEIGHT = 94;
/** The list's own padding, 4 px above and below, around its rows. */
const LIST_PADDING = 8;

/**
 * Whether the reading note shows its one-line form. `listHeight` is the list's height as it is
 * now; `saved` is what the note's second line takes when unfolded. The rule judges the list as
 * it would be with the note unfolded, so folding never makes it unfold again.
 */
export function readingFolds(listHeight: number, saved: number, folded: boolean): boolean {
  const unfolded = folded ? listHeight - saved : listHeight;
  return unfolded - LIST_PADDING < LIST_MIN_ROWS_HEIGHT;
}

/** The room the list has once the note's second line is shown, for the pictures' measure. */
export function useFoldedReading(
  list: RefObject<HTMLElement | null>,
  foot: RefObject<HTMLElement | null>,
  active: boolean,
): boolean {
  const [folded, setFolded] = useState(false);
  useLayoutEffect(() => {
    const listEl = list.current;
    const footEl = foot.current;
    if (!active || !listEl || !footEl) {
      setFolded(false);
      return;
    }
    const measure = () => {
      const done = footEl.querySelector<HTMLElement>(".sq-shell-reading-done");
      const title = footEl.querySelector<HTMLElement>(".sq-shell-reading-title");
      if (!done || !title) return;
      const saved = done.scrollHeight + 2;
      setFolded((now) => readingFolds(listEl.clientHeight, saved, now));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(listEl);
    watch.observe(footEl);
    return () => watch.disconnect();
  }, [list, foot, active]);
  return folded;
}

/**
 * Marks the foot (`data-edge`) while the list holds more below its visible end, so a hairline
 * shows where the list runs above the notes. It goes when the list is scrolled to its end or fits.
 */
export function useFootEdge(
  list: RefObject<HTMLElement | null>,
  foot: RefObject<HTMLElement | null>,
  watch: unknown,
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `watch` re-reads the list's rows.
  useLayoutEffect(() => {
    const listEl = list.current;
    const footEl = foot.current;
    if (!listEl || !footEl) return;
    const set = () => {
      const more = listEl.scrollTop + listEl.clientHeight < listEl.scrollHeight - 1;
      if (more) footEl.setAttribute("data-edge", "");
      else footEl.removeAttribute("data-edge");
    };
    set();
    listEl.addEventListener("scroll", set, { passive: true });
    const sizes = new ResizeObserver(set);
    sizes.observe(listEl);
    for (const child of Array.from(listEl.children)) sizes.observe(child);
    return () => {
      listEl.removeEventListener("scroll", set);
      sizes.disconnect();
    };
  }, [list, foot, watch]);
}
