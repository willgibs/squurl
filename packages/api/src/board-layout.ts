// Where the core puts things on a board (boards.create, boards.addItems, boards.arrange): the one
// rule every core follows, held by conformance/layout-pairs.json. The mock core runs this file; the
// Swift core has its own copy of the same steps.
//
// Only + - * /, sqrt and floor on doubles, in the order written here, so every language gets the
// same bits (a logarithm would not). A change of order can change a hundredth of a pixel.
//
// Rows are the one layout: columns are rows with x and y exchanged, and a grid is rows of equal
// cells. A layout keeps the pictures' order, never cuts one, fills its width in every row, and
// keeps the pictures' area, so arranging twice changes nothing.

export type BoardLayoutName = "rows" | "columns" | "grid";

/** A thing to lay out: its shape (width over height) and the area it takes now. */
export interface LayoutThing {
  ratio: number;
  area: number;
}
export interface LayoutBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The space between things, and between a frame's edge and what it holds. */
export const BOARD_GAP_DEFAULT = 16;
/** Pixels of board a newly placed item covers: 400 by 300, whatever its shape. */
export const BOARD_NEW_ITEM_AREA = 120_000;
/** The outline a free layout aims for, width over height. */
export const BOARD_LAYOUT_RATIO = 1.6;
/** How much more alike rows count than the outline does. */
const EVENNESS = 12;
/** No row is lower than this, nor a cell narrower, unless the width leaves no choice. */
const LEAST = 8;

/** Every coordinate and side on a board is kept to a hundredth of a pixel, halves up. */
export function hundredth(v: number): number {
  return Math.floor(v * 100 + 0.5) / 100;
}

/** An item as it arrives: its picture's shape (4 by 3 while unmeasured), BOARD_NEW_ITEM_AREA large. */
export function newItem(width: number, height: number): LayoutThing {
  return { ratio: width > 0 && height > 0 ? width / height : 4 / 3, area: BOARD_NEW_ITEM_AREA };
}

/** The width and height of a thing standing alone. */
export function sizeOf({ ratio, area }: LayoutThing): { w: number; h: number } {
  const w = Math.sqrt(area * ratio);
  return { w: hundredth(w), h: hundredth(w / ratio) };
}

/** How far `v` is from 1, the same for twice as much and half as much; 0 at 1. */
const off = (v: number): number => v + 1 / v - 2;

/**
 * The boxes of `things`, in their order, from (0, 0). `inside` is a frame's: the layout
 * fills exactly its width and comes as near to its height as it can. Without it, or when so few
 * things could fill that width only by growing to over twice their area, the layout keeps the area
 * the things take now and comes out near BOARD_LAYOUT_RATIO.
 */
export function layoutBoxes(
  layout: BoardLayoutName,
  things: readonly LayoutThing[],
  gap: number = BOARD_GAP_DEFAULT,
  inside?: { w: number; h: number },
): LayoutBox[] {
  if (things.length === 0) return [];
  const within = inside && fills(things, gap, inside.w) ? inside : undefined;
  if (layout === "grid") return grid(things, gap, within);
  if (layout === "rows") {
    return rows(things, gap, BOARD_LAYOUT_RATIO, within && { fill: within.w, near: within.h });
  }
  const turned = things.map(({ ratio, area }) => ({ ratio: 1 / ratio, area }));
  const boxes = rows(
    turned,
    gap,
    1 / BOARD_LAYOUT_RATIO,
    within && { stack: within.w, near: within.h },
  );
  return boxes.map(({ x, y, w, h }) => ({ x: y, y: x, w: h, h: w }));
}

/** Whether one row of all the things could be `width` long without over twice the area they take. */
function fills(things: readonly LayoutThing[], gap: number, width: number): boolean {
  let total = 0;
  let area = 0;
  for (const thing of things) {
    total += thing.ratio;
    area += thing.area;
  }
  const row = width - gap * (things.length - 1);
  return row <= 0 || (row * row) / total <= area * 2;
}

/**
 * What the rows must do: all be `fill` long, their heights near `near` in all; or stand exactly
 * `stack` high in all, their length near `near` (columns that fill a frame's width).
 */
type Fit = { fill: number; near: number } | { stack: number; near: number };

/** Rows that all fill one length, broken where they come out most alike. */
function rows(
  things: readonly LayoutThing[],
  gap: number,
  outline: number,
  fit: Fit | undefined,
): LayoutBox[] {
  const n = things.length;
  const sums = [0];
  let area = 0;
  for (let i = 0; i < n; i++) {
    const thing = things[i] as LayoutThing;
    sums.push((sums[i] as number) + thing.ratio);
    area += thing.area;
  }
  const total = sums[n] as number;

  let ends = [n];
  let best = Number.POSITIVE_INFINITY;
  if (fit === undefined) {
    // The number of rows that gives the outline, or a neighbor whose rows are more alike.
    const ideal = Math.floor(Math.sqrt(total / outline));
    for (let count = Math.max(1, ideal - 1); count <= Math.min(n, ideal + 2); count++) {
      const tried = breaks(sums, count);
      const cost = score(sums, tried, outline);
      if (cost < best) {
        best = cost;
        ends = tried;
      }
    }
  } else {
    for (let count = 1; count <= n; count++) {
      const tried = breaks(sums, count);
      const line = length(sums, tried, gap, fit, area);
      const got = "fill" in fit ? stacked(sums, tried, gap, line) : line;
      const cost = Math.abs(got - fit.near);
      if (cost < best) {
        best = cost;
        ends = tried;
      }
      // More rows stand higher, and more columns are shorter.
      if ("fill" in fit ? got > fit.near * 2 : got < fit.near / 2) break;
    }
  }

  const line = length(sums, ends, gap, fit, area);
  const out: LayoutBox[] = [];
  let top = 0;
  for (let k = 0, from = 0; k < ends.length; k++) {
    const to = ends[k] as number;
    const start = sums[from] as number;
    const high = (line - gap * (to - from - 1)) / ((sums[to] as number) - start);
    for (let i = from; i < to; i++) {
      const left = ((sums[i] as number) - start) * high + gap * (i - from);
      const right = ((sums[i + 1] as number) - start) * high + gap * (i - from);
      out.push(box(left, top, right, top + high));
    }
    top += high + gap;
    from = to;
  }
  return out;
}

/** How long every row is: `fill`, or what makes the rows stand `stack` high or keep `area`. */
function length(
  sums: number[],
  ends: number[],
  gap: number,
  fit: Fit | undefined,
  area: number,
): number {
  // A row L long whose ratios add up to S, with gaps g, is (L - g) / S high and covers (L - g)² / S.
  let p = 0; // sum of 1 / S
  let q = 0; // sum of g / S
  let r = 0; // sum of g * g / S
  let least = 0;
  for (let k = 0, from = 0; k < ends.length; k++) {
    const to = ends[k] as number;
    const sum = (sums[to] as number) - (sums[from] as number);
    const gaps = gap * (to - from - 1);
    p += 1 / sum;
    q += gaps / sum;
    r += (gaps * gaps) / sum;
    least = Math.max(least, gaps + sum * LEAST);
    from = to;
  }
  const line =
    fit === undefined
      ? Math.floor((q + Math.sqrt(Math.max(0, q * q - p * (r - area)))) / p + 0.5)
      : "fill" in fit
        ? fit.fill
        : (fit.stack - gap * (ends.length - 1) + q) / p;
  return Math.max(line, Math.ceil(least));
}

/** How high rows of one length stand together, gaps included. */
function stacked(sums: number[], ends: number[], gap: number, line: number): number {
  let high = gap * (ends.length - 1);
  for (let k = 0, from = 0; k < ends.length; k++) {
    const to = ends[k] as number;
    high += (line - gap * (to - from - 1)) / ((sums[to] as number) - (sums[from] as number));
    from = to;
  }
  return high;
}

/**
 * Where each of exactly `count` rows ends (exclusive): first where the ratios so far are nearest
 * an even share, then each end moves by one while that makes its two rows more alike.
 */
function breaks(sums: number[], count: number): number[] {
  const n = sums.length - 1;
  const mean = (sums[n] as number) / count;
  const at = (i: number) => sums[i] as number;
  const ends: number[] = [];
  for (let k = 1, end = 0; k < count; k++) {
    end++;
    while (
      end < n - (count - k) &&
      Math.abs(at(end + 1) - mean * k) < Math.abs(at(end) - mean * k)
    ) {
      end++;
    }
    ends.push(end);
  }
  ends.push(n);
  for (let sweep = 0, moved = true; moved && sweep < 50; sweep++) {
    moved = false;
    for (let k = 0; k < count - 1; k++) {
      const from = k === 0 ? 0 : (ends[k - 1] as number);
      const to = ends[k + 1] as number;
      const cost = (end: number) =>
        off((at(end) - at(from)) / mean) + off((at(to) - at(end)) / mean);
      const end = ends[k] as number;
      const now = cost(end);
      if (end - 1 > from && cost(end - 1) < now) {
        ends[k] = end - 1;
        moved = true;
      } else if (end + 1 < to && cost(end + 1) < now) {
        ends[k] = end + 1;
        moved = true;
      }
    }
  }
  return ends;
}

/** How unlike the rows are, and how far the outline is from the one wanted: less is better. */
function score(sums: number[], ends: number[], outline: number): number {
  const mean = (sums[sums.length - 1] as number) / ends.length;
  let uneven = 0;
  let high = 0;
  for (let k = 0, from = 0; k < ends.length; k++) {
    const to = ends[k] as number;
    const sum = (sums[to] as number) - (sums[from] as number);
    uneven += off(sum / mean);
    high += 1 / sum;
    from = to;
  }
  return (EVENNESS * uneven) / ends.length + off(1 / high / outline);
}

/**
 * Rows of equal cells, each picture whole in the middle of its own. When the things do not divide
 * evenly, the first rows hold one more, and the others spread theirs over the same width.
 */
function grid(
  things: readonly LayoutThing[],
  gap: number,
  within: { w: number; h: number } | undefined,
): LayoutBox[] {
  const n = things.length;
  const ratios = things.map(({ ratio }) => ratio);
  // The cell has the shape of the middle picture.
  const cell = ratios.slice().sort((a, b) => a - b)[Math.floor((n - 1) / 2)] as number;
  let area = 0;
  let covered = 0; // what the pictures cover in cells of height 1
  for (let i = 0; i < n; i++) {
    const ratio = ratios[i] as number;
    const w = Math.min(cell, ratio);
    covered += (w * w) / ratio;
    area += (things[i] as LayoutThing).area;
  }
  let high = Math.max(1, Math.floor(Math.sqrt(area / covered) + 0.5));
  let count = 1;
  let best = Number.POSITIVE_INFINITY;
  if (within === undefined) {
    const ideal = Math.floor(Math.sqrt((n * cell) / BOARD_LAYOUT_RATIO));
    for (let tried = Math.max(1, ideal - 1); tried <= Math.min(n, ideal + 2); tried++) {
      const across = Math.ceil(n / tried);
      // An empty cell is spread over its row, not left, so it weighs little.
      const cost =
        (2 * (across * tried - n)) / (across * tried) +
        off((across * cell) / tried / BOARD_LAYOUT_RATIO);
      if (cost < best) {
        best = cost;
        count = tried;
      }
    }
  } else {
    for (let across = 1; across <= n; across++) {
      const tried = Math.ceil(n / across);
      if (Math.ceil(n / tried) !== across) continue; // fewer across give as few rows
      const wide = (within.w - gap * (across - 1)) / across;
      if (across > 1 && wide < LEAST) break;
      const tall = Math.max(wide, 1) / cell;
      const cost = Math.abs(tried * tall + gap * (tried - 1) - within.h);
      if (cost < best) {
        best = cost;
        count = tried;
        high = tall;
      }
    }
  }
  const wide = cell * high;
  const across = Math.ceil(n / count);
  const fill = wide * across + gap * (across - 1);

  const out: LayoutBox[] = [];
  const least = Math.floor(n / count);
  const longer = n - least * count;
  for (let row = 0, i = 0; row < count; row++) {
    const cells = least + (row < longer ? 1 : 0);
    const share = (fill - gap * (cells - 1)) / cells;
    const middle = row * (high + gap) + high / 2;
    for (let k = 0; k < cells; k++, i++) {
      const ratio = ratios[i] as number;
      const w = Math.min(wide, ratio * high);
      const center = k * (share + gap) + share / 2;
      const h = w / ratio;
      out.push(box(center - w / 2, middle - h / 2, center + w / 2, middle + h / 2));
    }
  }
  return out;
}

/** A box by its edges, so that neighbors' rounded edges keep the gap. */
function box(left: number, top: number, right: number, bottom: number): LayoutBox {
  const x = hundredth(left);
  const y = hundredth(top);
  return { x, y, w: hundredth(right - x), h: hundredth(bottom - y) };
}

/**
 * The order things are read in where they are now, as indexes: rows from the top, each from the
 * left (for `columns`: columns from the left, each from the top). A row is the thing whose middle
 * is highest and every other that stands beside it for at least half the height of the lower one.
 */
export function readingOrder(layout: BoardLayoutName, boxes: readonly LayoutBox[]): number[] {
  const things = boxes.map((b, i) =>
    layout === "columns"
      ? { i, start: b.y, top: b.x, high: b.w, middle: b.x + b.w / 2 }
      : { i, start: b.x, top: b.y, high: b.h, middle: b.y + b.h / 2 },
  );
  things.sort((a, b) => a.middle - b.middle || a.start - b.start || a.i - b.i);
  const out: number[] = [];
  let rest = things;
  while (rest[0]) {
    const first = rest[0];
    const row: typeof things = [];
    const later: typeof things = [];
    for (const thing of rest) {
      const shared =
        Math.min(first.top + first.high, thing.top + thing.high) - Math.max(first.top, thing.top);
      const beside = thing === first || shared * 2 >= Math.min(first.high, thing.high);
      (beside ? row : later).push(thing);
    }
    row.sort((a, b) => a.start - b.start || a.middle - b.middle || a.i - b.i);
    for (const { i } of row) out.push(i);
    rest = later;
  }
  return out;
}

/**
 * Where a block of new things goes when nobody says: beside what is there, three gaps away, level
 * with its top while the board is less than BOARD_LAYOUT_RATIO times as wide as high, else below,
 * level with its left edge. (0, 0) on an empty board.
 */
export function arrivalPoint(bounds: LayoutBox | undefined, gap: number): { x: number; y: number } {
  if (!bounds) return { x: 0, y: 0 };
  return bounds.w < bounds.h * BOARD_LAYOUT_RATIO
    ? { x: hundredth(bounds.x + bounds.w + gap * 3), y: bounds.y }
    : { x: bounds.x, y: hundredth(bounds.y + bounds.h + gap * 3) };
}

/** The boxes' own bounds, or undefined for none. */
export function boundsOf(boxes: readonly LayoutBox[]): LayoutBox | undefined {
  const [first, ...rest] = boxes;
  if (!first) return undefined;
  let [left, top, right, bottom] = [first.x, first.y, first.x + first.w, first.y + first.h];
  for (const b of rest) {
    left = Math.min(left, b.x);
    top = Math.min(top, b.y);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return { x: left, y: top, w: hundredth(right - left), h: hundredth(bottom - top) };
}

export interface Placed {
  boxes: LayoutBox[];
  /** The frame's height once it holds them: it grows down when they need it and never shrinks. */
  frameHeight?: number;
}

/**
 * boards.create and boards.addItems. `bounds` is what is on the board now; with a `frame`, `held`
 * is what is in the frame now. `at` is the block's top left corner, when the caller chose it.
 */
export function placeNew(
  layout: BoardLayoutName,
  things: readonly LayoutThing[],
  gap: number,
  where: {
    at?: { x: number; y: number } | undefined;
    bounds?: LayoutBox | undefined;
    frame?: LayoutBox | undefined;
    held?: LayoutBox | undefined;
  },
): Placed {
  const { at, bounds, frame, held } = where;
  if (!frame) {
    return { boxes: moved(layoutBoxes(layout, things, gap), at ?? arrivalPoint(bounds, gap)) };
  }
  const start = at ?? { x: frame.x + gap, y: held ? held.y + held.h + gap : frame.y + gap };
  let area = 0;
  for (const thing of things) area += thing.area;
  const w = Math.max(frame.x + frame.w - gap - start.x, 1);
  return inFrame(moved(layoutBoxes(layout, things, gap, { w, h: area / w }), start), frame, gap);
}

/**
 * boards.arrange. `now` are the things' boxes as they are, `things` their shapes and the areas of
 * those boxes, both in the order they are to be laid out. They stay where their top left corner is,
 * or fill the width of the `frame` they are in.
 */
export function placeAgain(
  layout: BoardLayoutName,
  things: readonly LayoutThing[],
  now: readonly LayoutBox[],
  gap: number,
  frame?: LayoutBox,
): Placed {
  const bounds = boundsOf(now);
  if (!bounds) return { boxes: [] };
  if (!frame) return { boxes: moved(layoutBoxes(layout, things, gap), bounds) };
  const start = { x: frame.x + gap, y: Math.max(bounds.y, frame.y + gap) };
  const w = Math.max(frame.w - gap * 2, 1);
  return inFrame(moved(layoutBoxes(layout, things, gap, { w, h: bounds.h }), start), frame, gap);
}

function moved(boxes: LayoutBox[], to: { x: number; y: number }): LayoutBox[] {
  return boxes.map(({ x, y, w, h }) => ({ x: hundredth(to.x + x), y: hundredth(to.y + y), w, h }));
}

function inFrame(boxes: LayoutBox[], frame: LayoutBox, gap: number): Placed {
  let bottom = 0;
  for (const b of boxes) bottom = Math.max(bottom, b.y + b.h - frame.y + gap);
  return { boxes, frameHeight: Math.max(frame.h, hundredth(bottom)) };
}
