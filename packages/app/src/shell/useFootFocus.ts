import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * A card at the rail's foot that may go while one of its buttons has focus: focus then moves to
 * the next control of the foot (Hidden), never to the page body. Its buttons set `focused` on
 * focus and clear it when focus moves elsewhere on its own.
 */
export function useFootFocus(): {
  card: RefObject<HTMLDivElement | null>;
  focused: RefObject<boolean>;
} {
  const card = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  useLayoutEffect(() => {
    const el = card.current;
    const foot = el?.parentElement;
    return () => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (!el || !foot || !(el.contains(document.activeElement) || (focused.current && lost)))
        return;
      const next = Array.from(foot.querySelectorAll<HTMLElement>("a, button")).find(
        (c) => !el.contains(c),
      );
      queueMicrotask(() => next?.focus());
    };
  }, []);
  return { card, focused };
}
