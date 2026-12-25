// What a press can begin to choose as text.
import { isTextField } from "./keys.ts";

/**
 * A press on what cannot be chosen as text (`user-select: none`) begins no choice of text, wherever
 * it is dragged. WebKit begins one there all the same, as soon as the pointer comes over something
 * else, and outside the window that is the page itself: the choice then reaches over all that lies
 * between, and an opened picture dragged into another app stood under its color, gray while the
 * window was not the active one and blue after.
 */
export function onlyWordsAreChosen(win: Window): () => void {
  const began = (e: Event) => {
    const on = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement;
    if (!on || isTextField(on)) return;
    if (win.getComputedStyle(on).getPropertyValue("-webkit-user-select") === "none")
      e.preventDefault();
  };
  win.addEventListener("selectstart", began, { capture: true });
  return () => win.removeEventListener("selectstart", began, { capture: true });
}
