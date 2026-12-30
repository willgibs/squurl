// Pictures in even rows, each row as wide as the panel: read from left to right, so the first is
// the best match, and the arrow keys go where the eye does.

export interface Tile {
  index: number;
  row: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Rows {
  tiles: readonly Tile[];
  height: number;
}

export interface RowRule {
  width: number;
  /** The height a row has before it is stretched to the width. */
  rowHeight: number;
  gap: number;
  /** One row and no more, never taller than asked: what does not fit in it is left out. */
  single?: boolean;
  /** Where the first row starts, and how many tiles and rows stand before it. */
  top?: number;
  from?: number;
  rowsBefore?: number;
}

/** A very wide or very tall picture is cropped to these, so that a row stays a row. */
const NARROW = 0.56;
const WIDE = 2.4;
/** How much taller than asked the last row may be to end where the others do. */
const STRETCH = 1.25;

export const aspectOf = (width: number, height: number): number =>
  width > 0 && height > 0 ? Math.min(WIDE, Math.max(NARROW, width / height)) : 4 / 3;

/** As many lines of a note, and as many letters on each, stand large over the panel without a scroll. */
const LARGE_LINES = 8;
const LARGE_LETTERS = 46;

/** Whether a note looked at is short enough for the type it has in the focused view. */
export function standsLarge(...words: readonly (string | undefined)[]): boolean {
  const lines = words.flatMap((text) => (text ? text.split("\n") : []));
  const tall = lines.reduce(
    (n, line) => n + Math.max(1, Math.ceil(line.length / LARGE_LETTERS)),
    0,
  );
  return tall <= LARGE_LINES;
}

export function inRows(aspects: readonly number[], rule: RowRule): Rows {
  const { width, rowHeight, gap, single = false, top = 0, from = 0, rowsBefore = 0 } = rule;
  const tiles: Tile[] = [];
  let y = top;
  let row = rowsBefore;
  let start = 0;
  const put = (end: number, h: number, fill: boolean) => {
    let x = 0;
    for (let i = start; i < end; i++) {
      const last = fill && i === end - 1;
      const w = last ? width - x : Math.round((aspects[i] as number) * h);
      tiles.push({ index: from + i, row, x, y, w, h });
      x += w + gap;
    }
    y += h + gap;
    row++;
    start = end;
  };
  const heightOf = (sum: number, end: number) => (width - (end - 1 - start) * gap) / sum;
  let sum = 0;
  for (let i = 0; i < aspects.length; i++) {
    const joined = sum + (aspects[i] as number);
    const h = heightOf(joined, i + 1);
    if (h > rowHeight) {
      sum = joined;
      continue;
    }
    // The row is full with this one or without it: whichever leaves it nearer the height asked.
    const without = i > start ? heightOf(sum, i) : Number.POSITIVE_INFINITY;
    if (!single && without - rowHeight < rowHeight - h) {
      put(i, Math.round(without), true);
      sum = aspects[i] as number;
    } else {
      put(i + 1, Math.round(h), true);
      sum = 0;
      if (single) return { tiles, height: y - gap };
    }
  }
  if (start < aspects.length) {
    const h = heightOf(sum, aspects.length);
    const ends = h <= rowHeight * STRETCH;
    put(aspects.length, Math.round(ends ? h : rowHeight), ends);
  }
  return { tiles, height: tiles.length > 0 ? y - gap : top };
}

/**
 * The largest rows between `least` and `most` that show everything in `room`, so few pictures are
 * large; at `rowHeight` when not everything fits, and the rest is scrolled to.
 */
export function inRoom(
  aspects: readonly number[],
  rule: RowRule,
  room: number,
  least: number,
  most: number,
): Rows {
  for (let h = most; h >= least; h -= 4) {
    const rows = inRows(aspects, { ...rule, rowHeight: h });
    if (rows.height <= room) return rows;
  }
  return inRows(aspects, rule);
}

export type Way = "left" | "right" | "up" | "down";

/** The tile an arrow key leads to; the same one at an end. */
export function toward(tiles: readonly Tile[], index: number, way: Way): number {
  const at = tiles[index];
  if (!at) return index;
  if (way === "left") return Math.max(0, index - 1);
  if (way === "right") return Math.min(tiles.length - 1, index + 1);
  const row = at.row + (way === "down" ? 1 : -1);
  const middle = at.x + at.w / 2;
  let best = index;
  let least = Number.POSITIVE_INFINITY;
  for (const t of tiles) {
    if (t.row !== row) continue;
    const off = Math.abs(t.x + t.w / 2 - middle);
    if (off < least) [best, least] = [t.index, off];
  }
  return best;
}
