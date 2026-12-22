// How the saves of a set lie together at its end: rows of one height, each save whole, as large as
// the room allows. Pure, so it is tested without a DOM.

export interface Room {
  w: number;
  h: number;
}
/** One save's place: its index among those given, and its size. */
export interface Tile {
  index: number;
  w: number;
  h: number;
}

/** Between two saves, and between two rows. */
export const ROWS_GAP = 12;
/** No taller than this however much room there is: the seven are read together. */
export const TALLEST = 300;
/** No lower than this however little: past it the page scrolls. */
const LOWEST = 96;
/** A very tall or a very wide save shows its middle, so that it does not shrink the rest. */
const NARROWEST = 0.45;
const WIDEST = 2.2;

const shape = (ratio: number): number =>
  Number.isFinite(ratio) && ratio > 0 ? Math.min(WIDEST, Math.max(NARROWEST, ratio)) : 1;

/** Every way to cut `n` in order into `rows` rows of at least one. */
function* cuts(n: number, rows: number): Generator<number[]> {
  if (rows === 1) {
    yield [n];
    return;
  }
  for (let first = 1; first <= n - rows + 1; first++)
    for (const rest of cuts(n - first, rows - 1)) yield [first, ...rest];
}

/**
 * Rows for saves of these shapes (width over height), in their order. Of all the ways to cut them
 * into rows, the one that draws them largest; of two as large, the one whose rows are most alike in
 * length, and then the one that ends with its shorter row.
 */
export function rowsOf(ratios: readonly number[], room: Room): Tile[][] {
  const shapes = ratios.map(shape);
  let best: { sizes: number[]; h: number; uneven: number } | null = null;
  for (let rows = 1; rows <= Math.min(4, shapes.length); rows++) {
    const tall = (room.h - ROWS_GAP * (rows - 1)) / rows;
    for (const sizes of cuts(shapes.length, rows)) {
      let at = 0;
      const lengths: number[] = [];
      let h = Math.min(TALLEST, tall);
      for (const size of sizes) {
        const sum = shapes.slice(at, at + size).reduce((a, b) => a + b, 0);
        at += size;
        lengths.push(sum);
        h = Math.min(h, (room.w - ROWS_GAP * (size - 1)) / sum);
      }
      h = Math.max(LOWEST, h);
      const uneven = Math.max(...lengths) - Math.min(...lengths);
      const larger = !best || h > best.h + 1;
      const alike = best && Math.abs(h - best.h) <= 1 && uneven < best.uneven - 0.05;
      if (larger || alike) best = { sizes, h, uneven };
    }
  }
  let index = 0;
  return (best?.sizes ?? []).map((size) => {
    const row = Array.from({ length: size }, () => {
      const h = Math.floor(best?.h ?? 0);
      const w = Math.round(h * (shapes[index] ?? 1));
      return { index: index++, w, h };
    });
    // A row of an odd length, centered, would stand on half pixels, and its pictures be drawn soft.
    const length = row.reduce((sum, tile) => sum + tile.w, ROWS_GAP * (size - 1));
    const widest = row.reduce((a, b) => (b.w > a.w ? b : a));
    widest.w -= length % 2;
    return row;
  });
}
