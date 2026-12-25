import type { Steps } from "./oneStop.ts";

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
