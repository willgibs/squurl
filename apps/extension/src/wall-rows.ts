// Where each picture of the wall stands: rows of one height that run from edge to edge, so that
// pictures of every shape make an even wall and none of them is cut, but for the very tall.

/** Taller or wider than this a picture gets no more room for it. */
export const SHAPES = { tall: 0.5, wide: 3.6 } as const;
export const GAP = 10;

export interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
  row: number;
}

export const fitShape = (shape: number) => Math.min(SHAPES.wide, Math.max(SHAPES.tall, shape));

/** Few pictures stand large, many small. */
export function rowHeight(count: number): number {
  return count <= 2 ? 280 : count <= 6 ? 190 : count <= 14 ? 150 : 124;
}

/** How much higher than the others the last row may be, so that it ends at the edge as they do. */
const STRETCH = 1.2;

interface Rows {
  places: Place[];
  height: number;
}

/**
 * The places of pictures of these shapes in rows about as high as their number asks for. The last
 * row of a few pictures would often stand half empty: of the heights near that one the first is
 * taken that fills it.
 */
export function wallOf(shapes: number[], width: number): Rows {
  const target = rowHeight(shapes.length);
  const right = ({ places }: Rows) => {
    const last = places.at(-1);
    return last === undefined ? 1 : (last.left + last.width) / width;
  };
  let best = rowsOf(shapes, width, target);
  // Among many a short last row is one of many rows.
  if (shapes.length > 24) return best;
  for (const by of [1.1, 0.9, 1.2, 0.8, 1.3, 0.7]) {
    if (right(best) === 1) break;
    const other = rowsOf(shapes, width, target * by);
    if (right(other) > right(best)) best = other;
  }
  return best;
}

/** The places of pictures of these shapes, in their order, in rows about `target` high. */
export function rowsOf(shapes: number[], width: number, target: number): Rows {
  const places: Place[] = [];
  let top = 0;
  for (let row = 0; places.length < shapes.length; row += 1) {
    const from = places.length;
    const high = (list: number[]) =>
      (width - GAP * (list.length - 1)) / list.reduce((sum, shape) => sum + shape, 0);
    let to = from;
    const own: number[] = [];
    while (to < shapes.length && (own.length === 0 || high(own) > target)) {
      own.push(fitShape(shapes[to] ?? 1));
      to += 1;
    }
    // One fewer may bring the row closer to its height; the last row is not stretched to fill.
    const ended = high(own) > target;
    if (!ended && own.length > 1 && target / high(own) > high(own.slice(0, -1)) / target) own.pop();
    const full = !ended || high(own) <= target * STRETCH;
    const height = Math.floor(full ? high(own) : target);
    let left = 0;
    for (const [index, shape] of own.entries()) {
      const last = full && index === own.length - 1;
      const wide = last ? width - left : Math.round(shape * height);
      places.push({ left, top, width: wide, height, row });
      left += wide + GAP;
    }
    top += height + GAP;
  }
  return { places, height: Math.max(0, top - GAP) };
}

/** The picture one row up or down that stands nearest under the middle of this one. */
export function beside(places: Place[], index: number, rows: 1 | -1): number {
  const here = places[index];
  if (here === undefined) return index;
  const middle = here.left + here.width / 2;
  let best = index;
  let least = Number.POSITIVE_INFINITY;
  for (const [other, place] of places.entries()) {
    if (place.row !== here.row + rows) continue;
    const away = Math.max(place.left - middle, middle - (place.left + place.width), 0);
    if (away < least) [best, least] = [other, away];
  }
  return best;
}
