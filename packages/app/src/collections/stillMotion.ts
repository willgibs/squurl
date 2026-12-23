/** The person asked for less motion, on the Mac or in the page's own setting. */
export const stillMotion = (): boolean =>
  document.documentElement.dataset.motion === "reduce" ||
  matchMedia("(prefers-reduced-motion: reduce)").matches;
