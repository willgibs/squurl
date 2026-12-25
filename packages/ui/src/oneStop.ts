// Controls that are one stop of Tab together, as Apple's own lists and toolbars are: Tab comes to
// one of them and goes on past them all, and the arrows go from one to the next. They stay what
// they are, links or buttons, so a screen reader's own way through links or buttons finds each.
import { type RefObject, useLayoutEffect } from "react";

/** Where `key` goes from the control at `at` of `count`; null for a key that goes nowhere here. */
export type Steps = (key: string, at: number, count: number) => number | null;

/** One after another by two arrows, Home and End. At an end it stays, or with `round` goes on. */
export const along =
  (back: string, on: string, round = false): Steps =>
  (key, at, count) => {
    if (key === "Home") return 0;
    if (key === "End") return count - 1;
    const to = key === back ? at - 1 : key === on ? at + 1 : null;
    if (to === null) return null;
    return round ? (to + count) % count : Math.min(count - 1, Math.max(0, to));
  };

/** Rows of `across` controls each: up and down keep to one column. At an edge it stays. */
export const inRows =
  (across: number): Steps =>
  (key, at, count) => {
    const inRow = at % across;
    const to: Record<string, number | undefined> = {
      ArrowUp: at - across,
      ArrowDown: at + across,
      ArrowLeft: inRow > 0 ? at - 1 : at,
      ArrowRight: inRow < across - 1 ? at + 1 : at,
      Home: inRow,
      End: count - across + inRow,
    };
    const next = to[key];
    if (next === undefined) return null;
    return next < 0 || next >= count ? at : next;
  };

/**
 * Makes everything in `box` that `items` (a selector) finds one stop. Tab comes to the page that
 * shows (`aria-current`), where there is one, else to the control that had the focus last. A
 * control that comes later joins by itself.
 */
export function useOneStop(box: RefObject<HTMLElement | null>, items: string, steps: Steps): void {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // What is out of reach inside it does not count (buttons that fade out, a part that is shut), nor
    // what belongs to another group in it.
    const counts = (x: HTMLElement) => {
      const off = x.closest("[inert]");
      const group = x.closest("[role='toolbar']");
      return (
        !x.matches(":disabled") &&
        (off === null || off === el || !el.contains(off)) &&
        (group === null || group === el || !el.contains(group))
      );
    };
    const all = () => [...el.querySelectorAll<HTMLElement>(items)].filter(counts);
    let last: HTMLElement | undefined;
    const settle = (has: EventTarget | null) => {
      const list = all();
      const held = list.find((x) => x === has);
      const current = list.find((x) => x.hasAttribute("aria-current"));
      const stop = held ?? current ?? list.find((x) => x === last) ?? list[0];
      for (const x of list) x.tabIndex = x === stop ? 0 : -1;
    };
    settle(document.activeElement);
    const onFocus = (e: FocusEvent) => {
      last = all().find((x) => x === e.target) ?? last;
      settle(e.target);
    };
    // Left, it waits again on the page that shows.
    const onLeave = (e: FocusEvent) => settle(e.relatedTarget);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const list = all();
      const at = list.indexOf(e.target as HTMLElement);
      const to = at < 0 ? null : steps(e.key, at, list.length);
      if (to === null) return;
      e.preventDefault();
      list[to]?.focus();
    };
    const watch = new MutationObserver(() => settle(document.activeElement));
    const attributeFilter = ["aria-current", "disabled", "inert"];
    watch.observe(el, { childList: true, subtree: true, attributeFilter });
    el.addEventListener("focusin", onFocus);
    el.addEventListener("focusout", onLeave);
    el.addEventListener("keydown", onKey);
    return () => {
      watch.disconnect();
      el.removeEventListener("focusin", onFocus);
      el.removeEventListener("focusout", onLeave);
      el.removeEventListener("keydown", onKey);
    };
  }, [box, items, steps]);
}
