import { type RefObject, useEffect, useRef } from "react";

/**
 * Which input came last, for the focus ring on a card (`data-by-pointer` on the shell). A press
 * focuses its card from script, which browsers count as keyboard focus, so `:focus-visible` alone
 * would ring a card only clicked. Kept on the shell, not by the grid: a new grid (the samples
 * opened, a mode changed) must know it too.
 *
 * Returns whether the focused control was reached by keyboard, noted as the focus lands:
 * `:focus-visible` cannot say it later, as the next key turns it on for a control that a click
 * focused. A ref, as only key handlers ask.
 */
export function useInputKind(shell: RefObject<HTMLElement | null>): RefObject<boolean> {
  const focusByKey = useRef(false);
  useEffect(() => {
    const el = shell.current;
    if (!el) return;
    const onPointer = () => {
      el.dataset.byPointer = "";
    };
    const onKey = (e: KeyboardEvent) => {
      // A modifier held for a click is still the pointer's.
      if (!["Meta", "Shift", "Control", "Alt"].includes(e.key)) delete el.dataset.byPointer;
    };
    const onFocus = () => {
      focusByKey.current = el.dataset.byPointer === undefined;
    };
    window.addEventListener("pointerdown", onPointer, { capture: true });
    window.addEventListener("keydown", onKey, { capture: true });
    window.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("focusin", onFocus);
      window.removeEventListener("pointerdown", onPointer, { capture: true });
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [shell]);
  return focusByKey;
}
