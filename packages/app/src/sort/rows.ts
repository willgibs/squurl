// How small pictures lie together. Those passed over, at the end: one row, or two about as long as
// each other, and past that how many more there are. Those of a run, over the bar: one row.
// Pure, so it is tested without a DOM.

export const ROW_HEIGHT = 104;
export const ROW_GAP = 12;
/** What says how many more there are takes this much of the second row. */
export const MORE_WIDTH = 88;

/** The pictures of a run over the bar, and what says how many more it has. */
export const RUN_HEIGHT = 44;
export const RUN_GAP = 6;
export const RUN_MORE_WIDTH = 52;

export interface Rows {
  /** The widths of those shown, in their order, row by row. */
  rows: number[][];
  /** How many are not shown. */
  more: number;
}

const long = (row: readonly number[], gap = ROW_GAP) =>
  row.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, row.length - 1);

/** How many of these fit in a row, `kept` px of it left free; at least one, however narrow. */
function fits(widths: readonly number[], room: number, kept = 0, gap = ROW_GAP): number {
  let n = 0;
  while (n < widths.length && long(widths.slice(0, n + 1), gap) + (kept ? kept + gap : 0) <= room)
    n++;
  return Math.max(1, n);
}

/** How many of a run show in its one row; the rest are said as "51 more". */
export function runOf(widths: readonly number[], count: number, room: number): number {
  if (widths.length === 0 || room <= 0) return 0;
  if (count === widths.length && long(widths, RUN_GAP) <= room) return count;
  return fits(widths, room, RUN_MORE_WIDTH, RUN_GAP);
}

/** `widths` are of as many as could be shown; `count` is how many there are. */
export function rowsOf(widths: readonly number[], count: number, room: number): Rows {
  if (widths.length === 0 || room <= 0) return { rows: [], more: 0 };
  if (count === widths.length) {
    if (long(widths) <= room) return { rows: [[...widths]], more: 0 };
    let best: number[][] | null = null;
    let uneven = Number.POSITIVE_INFINITY;
    for (let at = 1; at < widths.length; at++) {
      const cut = [widths.slice(0, at), widths.slice(at)];
      const [a = 0, b = 0] = cut.map(long);
      if (Math.max(a, b) > room || Math.abs(a - b) >= uneven) continue;
      uneven = Math.abs(a - b);
      best = cut;
    }
    if (best) return { rows: best, more: 0 };
  }
  const first = fits(widths, room);
  const rest = widths.slice(first);
  const second = rest.slice(0, rest.length > 0 ? fits(rest, room, MORE_WIDTH) : 0);
  return { rows: [widths.slice(0, first), second], more: count - first - second.length };
}
