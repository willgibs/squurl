import { type RefObject, useEffect, useRef, useState } from "react";

/** The controls leave this long after the pointer stops, as the focused view's do. */
export const STILL_MS = 2000;

/**
 * Whether nothing has been touched for a while, so that the controls in `box` can leave. Never
 * while the pointer or the focus is on one of them, nor while `busy`: something is chosen, being
 * named, or a menu is open.
 */
export function useStillness(box: RefObject<HTMLElement | null>, busy: boolean): boolean {
  const [still, setStill] = useState(false);
  const now = useRef(busy);
  now.current = busy;
  // biome-ignore lint/correctness/useExhaustiveDependencies: work begun or ended starts over.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const leave = () => {
      const el = box.current;
      const on =
        !!el && (el.contains(document.activeElement) || el.querySelector(":hover") !== null);
      if (on || now.current) timer = setTimeout(leave, STILL_MS);
      else setStill(true);
    };
    const wake = () => {
      setStill(false);
      clearTimeout(timer);
      timer = setTimeout(leave, STILL_MS);
    };
    wake();
    const events = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
    for (const e of events) window.addEventListener(e, wake, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, wake, { capture: true });
    };
  }, [box, busy]);
  return still && !busy;
}
