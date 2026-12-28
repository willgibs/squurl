import { type RefObject, useEffect } from "react";

/** Far enough to put the tallest head out of sight; past it the style no longer changes. */
const AWAY = 4000;

/**
 * What sits in the grid's top inset (a view's line, a collection's name) moves as the grid
 * scrolls, so the cards never run under its words. It stands beside the
 * scroller and not in it, because only cards belong in the grid's listbox: so focus in it brings
 * the grid back to its top, and a wheel over one of its links scrolls the grid.
 */
export function useGridScroll(
  head: RefObject<HTMLElement | null>,
  area: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const scroller = area.current?.querySelector<HTMLElement>(".sq-grid");
    const el = head.current;
    if (!scroller || !el) return;
    const follow = () => {
      el.style.transform = `translateY(${-Math.min(scroller.scrollTop, AWAY)}px)`;
    };
    const reveal = () => {
      if (scroller.scrollTop > 0) scroller.scrollTop = 0;
    };
    // The browser's own scroll of the same turn is held back: the head moves away under the pointer, and
    // the cards that come there would be scrolled once more.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      scroller.scrollBy(0, e.deltaY);
    };
    follow();
    scroller.addEventListener("scroll", follow, { passive: true });
    el.addEventListener("focusin", reveal);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      scroller.removeEventListener("scroll", follow);
      el.removeEventListener("focusin", reveal);
      el.removeEventListener("wheel", wheel);
    };
  }, [head, area]);
}
