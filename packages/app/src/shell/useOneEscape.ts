import { useLayoutEffect } from "react";

/**
 * One press of Escape closes one thing. A key held a moment too long repeats, and each repeat would
 * close what the one before it uncovered: Settings under the pairing panel, a board under its show.
 * Every layer listens for itself, so the repeats end here, at the window, before any of them; and
 * they are taken, so that neither the browser nor the Mac acts on them.
 *
 * A layout effect: the layers add their own listeners at the window in effects that run later, and
 * the first one added hears a key first.
 */
export function useOneEscape(): void {
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The keys an input method is still composing with are its own.
      if (e.key !== "Escape" || !e.repeat || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);
}
