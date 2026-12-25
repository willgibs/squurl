import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

/** How long a click waits for a second one, which opens what was clicked. */
export const SECOND_CLICK_MS = 250;

/** A press that chooses the card under it, and nothing beside it. */
const choosesOne = (e: MouseEvent): boolean =>
  e.button === 0 &&
  !(e.metaKey || e.ctrlKey || e.shiftKey) &&
  e.target instanceof Element &&
  e.target.closest(".sq-grid-card") !== null;

/**
 * Whether the selection's bar stands. It comes with the first choice, and only a single click of
 * the pointer is waited for: it may be the first of two, which open a picture, and nobody asked for
 * the bar then. The keyboard, a frame drawn over the cards and a second choice have it at once.
 *
 * What lies over the page (a picture that is open) takes the bar of one chosen save away for good:
 * once it closes, that save has its ring alone, until something is chosen again.
 */
export function useBarStands(count: number, sole: string | null, covered: boolean): boolean {
  const [stands, setStands] = useState(false);
  // Each click that chooses, which says nothing by itself where the same save is chosen again.
  const [clicks, setClicks] = useState(0);
  const pressed: RefObject<boolean> = useRef(false);
  useEffect(() => {
    // The grid chooses as the pointer goes down or comes up, and what follows from that is drawn
    // before the next task.
    const onPress = (e: PointerEvent) => {
      if (!choosesOne(e)) return;
      pressed.current = true;
      setTimeout(() => {
        pressed.current = false;
      });
    };
    // After a drag the click is the grid's own, not a card's.
    const onClick = (e: MouseEvent) => choosesOne(e) && setClicks((n) => n + 1);
    const on = { capture: true };
    window.addEventListener("pointerdown", onPress, on);
    window.addEventListener("pointerup", onPress, on);
    window.addEventListener("click", onClick, on);
    return () => {
      window.removeEventListener("pointerdown", onPress, on);
      window.removeEventListener("pointerup", onPress, on);
      window.removeEventListener("click", onClick, on);
    };
  }, []);
  const was = useRef({ count: 0, sole: null as string | null, clicks: 0 });
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { count, sole, clicks };
    if (count === 0 || (count === 1 && covered)) {
      setStands(false);
      return;
    }
    const clicked = clicks !== before.clicks;
    if (count === before.count && sole === before.sole && !clicked) return;
    if (count > 1 || !(clicked || pressed.current)) {
      setStands(true);
      return;
    }
    const wait = setTimeout(() => setStands(true), SECOND_CLICK_MS);
    return () => clearTimeout(wait);
  }, [count, sole, covered, clicks]);
  return stands && count > 0;
}
