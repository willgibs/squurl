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

import { captionRoom } from "./board-take.ts";
import { isPage, PAGE_FOOT, PAGE_LOW, PAGE_TALL } from "./page-card.ts";

export type BoardLayoutName = "rows" | "columns" | "grid";

/** A thing to lay out: its shape (width over height) and the area it takes now. */
export interface LayoutThing {
  ratio: number;
  area: number;
  /** How long the caption is that stands under it (`captionLength`): the layout keeps room for it. */
  caption?: number;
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
/**
 * How often the room for captions is worked out from the widths that leaves the columns: most often
 * the second time is as the first. After so many turns none gets less again, so that it ends.
 */
const CAPTION_TURNS = 40;
const FREE_TURNS = 8;
/** No row is lower than this, nor a cell narrower, unless the width leaves no choice. */
const LEAST = 8;
/** The least part of its width a layout is narrowed to, to keep off what stays. */
const NARROWEST = 0.6;
/**
 * A gain smaller than this is none. Equal shapes make exact ties, and a thing without a picture
 * takes its shape from its rounded box: without this a second time could break a tie the other way.
 */
const GAIN = 0.002;
/** The room above a frame in which its title is written. */
export const BOARD_TITLE_ROOM = 34;
/** A block this many gaps below the top edge of its frame, or fewer, begins at the edge. */
const NEAR_TOP = 3;
/** Two edges this near are one: each is rounded to a hundredth. */
const SLIGHT = 0.02;
/** Two layouts whose edges are all this near are one: a hundredth more width adds up over rows. */
const ALIKE = 0.5;
/** Beside a shape longer than the first, that hundredth is worth more, by as much as it is longer. */
const LONG = [25, 200] as const;

/** Every coordinate and side on a board is kept to a hundredth of a pixel, halves up. */
export function hundredth(v: number): number {
  return Math.floor(v * 100 + 0.5) / 100;
}

/** An item as it arrives: its picture's shape (4 by 3 while unmeasured), BOARD_NEW_ITEM_AREA large. */
export function newItem(width: number, height: number): LayoutThing {
  return { ratio: width > 0 && height > 0 ? width / height : 4 / 3, area: BOARD_NEW_ITEM_AREA };
}

/**
 * A link that carries a picture of its page, as it arrives: the picture over a foot that says what
 * the page is. The foot follows the square root of the card's area, so pages of one area say their
 * names in one size, whatever their shape: with x the root of width over height, the picture's
 * `tall * x * x` and the foot's `PAGE_FOOT * x` make up the height, 1.
 */
export function newPage(width: number, height: number): LayoutThing {
  const tall = Math.min(PAGE_TALL, Math.max(PAGE_LOW, height / width));
  const x = (Math.sqrt(PAGE_FOOT * PAGE_FOOT + 4 * tall) - PAGE_FOOT) / (2 * tall);
  return { ratio: x * x, area: BOARD_NEW_ITEM_AREA };
}

/** Any item as it arrives, by its kind and the size `items.query` gives it. */
export function arriving(kind: string, width: number, height: number): LayoutThing {
  return isPage({ kind, width, height }) ? newPage(width, height) : newItem(width, height);
}

/** The width and height of a thing standing alone. */
export function sizeOf({ ratio, area }: LayoutThing): { w: number; h: number } {
  const w = Math.sqrt(area * ratio);
  return { w: side(w), h: side(w / ratio) };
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
  const turned = things.map(({ ratio, ...thing }) => ({ ...thing, ratio: 1 / ratio }));
  const boxes = rows(
    turned,
    gap,
    1 / BOARD_LAYOUT_RATIO,
    within && { stack: within.w, near: within.h },
    true,
  );
  return boxes.map(({ x, y, w, h }) => ({ x: y, y: x, w: h, h: w }));
}

/** The room for a thing's caption, under a picture so wide. */
const under = ({ caption = 0 }: LayoutThing, width: number): number => captionRoom(caption, width);

/** The boxes with their captions. */
function withCaptions(things: readonly LayoutThing[], boxes: readonly LayoutBox[]): LayoutBox[] {
  return boxes.map((b, i) => {
    const room = under(things[i] as LayoutThing, b.w);
    return room > 0 ? { ...b, h: hundredth(b.h + room) } : b;
  });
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

/**
 * Rows that all fill one length, broken where they come out most alike. Under a row there is room
 * for the longest of its captions. With `turned` the rows are columns on their side: there a
 * caption is a part of the length, and each stands right after its picture.
 */
function rows(
  things: readonly LayoutThing[],
  gap: number,
  outline: number,
  fit: Fit | undefined,
  turned = false,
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
  const isSaid = things.some(({ caption = 0 }) => caption > 0);
  /** Rows broken at `at`, with the room their captions take from a row's length. */
  const laid = (at: number[]): Rows => {
    const out: Rows = { line: length(sums, at, gap, fit, area), after: [], extra: [] };
    // A narrower column can need another line for a caption, which makes the columns narrower.
    for (let turn = 0; turned && isSaid && turn < CAPTION_TURNS; turn++) {
      const next = eachIn(at, (i, k) => {
        const room = under(things[i] as LayoutThing, highOf(sums, at, gap, out, k));
        return turn < FREE_TURNS ? room : Math.max(out.after[i] ?? 0, room);
      });
      if (next.every((room, i) => room === (out.after[i] ?? 0))) break;
      out.after = next;
      out.extra = at.map((to, k) => {
        let all = 0;
        for (let i = startOf(at, k); i < to; i++) all += next[i] as number;
        return all;
      });
      out.line = length(sums, at, gap, fit, area, out.extra);
    }
    return out;
  };
  /** How much further the last picture ends than the rows alone say, for the captions. */
  const more = (at: number[], rows: Rows): number => {
    if (!isSaid) return 0;
    // A column ends with its caption, and none of the pictures need end there.
    if (turned) return -Math.min(...at.map((to) => rows.after[to - 1] ?? 0));
    let all = 0;
    for (let k = 0; k < at.length - 1; k++) {
      all += footOf(things, sums, at, highOf(sums, at, gap, rows, k), k);
    }
    return all;
  };

  let ends = [n];
  let best = Number.POSITIVE_INFINITY;
  if (fit === undefined) {
    // The number of rows that gives the outline, or a neighbor whose rows are more alike.
    const ideal = Math.floor(Math.sqrt(total / outline));
    for (let count = Math.max(1, ideal - 1); count <= Math.min(n, ideal + 2); count++) {
      const tried = breaks(sums, count);
      const cost = score(sums, tried, outline);
      if (cost < best - GAIN) {
        best = cost;
        ends = tried;
      }
    }
  } else {
    for (let count = 1; count <= n; count++) {
      const tried = breaks(sums, count);
      const rows = laid(tried);
      const { line } = rows;
      const got = ("fill" in fit ? stacked(sums, tried, gap, line) : line) + more(tried, rows);
      const cost = Math.abs(got - fit.near);
      if (cost < best) {
        best = cost;
        ends = tried;
      }
      // More rows stand higher, and more columns are shorter.
      if ("fill" in fit ? got > fit.near * 2 : got < fit.near / 2) break;
    }
  }

  const set = laid(ends);
  const out: LayoutBox[] = [];
  let top = 0;
  for (let k = 0; k < ends.length; k++) {
    const [from, to] = [startOf(ends, k), ends[k] as number];
    const start = sums[from] as number;
    const high = highOf(sums, ends, gap, set, k);
    let past = 0;
    for (let i = from; i < to; i++) {
      const left = ((sums[i] as number) - start) * high + gap * (i - from) + past;
      const right = ((sums[i + 1] as number) - start) * high + gap * (i - from) + past;
      out.push(box(left, top, right, top + high));
      past += set.after[i] ?? 0;
    }
    top += high + gap + (turned ? 0 : footOf(things, sums, ends, high, k));
  }
  return out;
}

/** How long rows are, the room after each thing in its row, and all of that in each row. */
interface Rows {
  line: number;
  after: number[];
  extra: number[];
}

const startOf = (ends: number[], k: number): number => (k === 0 ? 0 : (ends[k - 1] as number));

/** A number for each thing, from its place and its row's. */
const eachIn = (ends: number[], of: (i: number, k: number) => number): number[] =>
  ends.flatMap((to, k) => {
    const from = startOf(ends, k);
    return Array.from({ length: to - from }, (_, i) => of(from + i, k));
  });

/** How high row `k` is. */
function highOf(sums: number[], ends: number[], gap: number, rows: Rows, k: number): number {
  const [from, to] = [startOf(ends, k), ends[k] as number];
  const room = rows.line - gap * (to - from - 1) - (rows.extra[k] ?? 0);
  return room / ((sums[to] as number) - (sums[from] as number));
}

/** The room under row `k`, so high: that of the longest of its captions. */
function footOf(
  things: readonly LayoutThing[],
  sums: number[],
  ends: number[],
  high: number,
  k: number,
): number {
  let room = 0;
  for (let i = startOf(ends, k); i < (ends[k] as number); i++) {
    const wide = ((sums[i + 1] as number) - (sums[i] as number)) * high;
    room = Math.max(room, under(things[i] as LayoutThing, wide));
  }
  return room;
}

/**
 * How long every row is: `fill`, or what makes the rows stand `stack` high or keep `area`. `extra`
 * is room in each row beside its gaps.
 */
function length(
  sums: number[],
  ends: number[],
  gap: number,
  fit: Fit | undefined,
  area: number,
  extra: readonly number[] = [],
): number {
  // A row L long whose ratios add up to S, with gaps g, is (L - g) / S high and covers (L - g)² / S.
  let p = 0; // sum of 1 / S
  let q = 0; // sum of g / S
  let r = 0; // sum of g * g / S
  let least = 0;
  for (let k = 0, from = 0; k < ends.length; k++) {
    const to = ends[k] as number;
    const sum = (sums[to] as number) - (sums[from] as number);
    const gaps = gap * (to - from - 1) + (extra[k] ?? 0);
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
  // Shapes added up can come out a hair over the whole number they make.
  return Math.max(line, Math.ceil(least - SLIGHT));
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
      Math.abs(at(end + 1) - mean * k) < Math.abs(at(end) - mean * k) - GAIN * mean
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
      if (end - 1 > from && cost(end - 1) < now - GAIN) {
        ends[k] = end - 1;
        moved = true;
      } else if (end + 1 < to && cost(end + 1) < now - GAIN) {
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
  /** The room for the captions of row `row` of `count`, where they have too little in their cells. */
  const foot = (row: number, count: number, wide: number, tall: number): number => {
    const [cells, longer] = [Math.floor(n / count), n % count];
    const from = row * cells + Math.min(row, longer);
    let room = 0;
    for (let i = from; i < from + cells + (row < longer ? 1 : 0); i++) {
      const ratio = ratios[i] as number;
      const w = Math.min(wide, ratio * tall);
      room = Math.max(room, under(things[i] as LayoutThing, w) - (tall - w / ratio) / 2);
    }
    return room;
  };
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
      let feet = 0;
      for (let row = 0; row < tried - 1; row++) feet += foot(row, tried, cell * tall, tall);
      const cost = Math.abs(tried * tall + gap * (tried - 1) + feet - within.h);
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
  let past = 0;
  for (let row = 0, i = 0; row < count; row++) {
    const cells = least + (row < longer ? 1 : 0);
    const share = (fill - gap * (cells - 1)) / cells;
    const middle = row * (high + gap) + high / 2 + past;
    for (let k = 0; k < cells; k++, i++) {
      const ratio = ratios[i] as number;
      const w = Math.min(wide, ratio * high);
      const center = k * (share + gap) + share / 2;
      const h = w / ratio;
      out.push(box(center - w / 2, middle - h / 2, center + w / 2, middle + h / 2));
    }
    past += foot(row, count, wide, high);
  }
  return out;
}

/** A box by its edges, so that neighbors' rounded edges keep the gap. */
function box(left: number, top: number, right: number, bottom: number): LayoutBox {
  const x = hundredth(left);
  const y = hundredth(top);
  return { x, y, w: side(right - x), h: side(bottom - y) };
}

/** A side to a hundredth, and never under 1: a picture as thin as a thread can still be seen. */
function side(v: number): number {
  return Math.max(hundredth(v), 1);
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
  /** Where the colors go that stand in a strip under the pictures (boards.arrange). */
  strip?: LayoutBox[];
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
 * or fill the width of the `frame` they are in. `stays` are the boxes of what is not laid out and
 * must not be covered. If the layout would cover one, it is narrower and ends a gap before what is
 * beside it; if NARROWEST is not narrow enough, it moves as a whole to the nearest clear place, a
 * gap from everything (in a frame straight down, for the frame can grow).
 *
 * `colors` are the boxes of the colors tidied together with pictures, in the order they are read. A
 * palette is small on purpose: they keep their size and stand in a strip under the pictures, from
 * the left edge, wrapped where the pictures end. The strip is part of what must cover nothing.
 *
 * `beside` are words in front of what is laid out that only touch it (`lying`): not covered either.
 * But they do not count against things that stand laid out already, since words can come to reach
 * past what carries them, and a second time must change nothing.
 */
export function placeAgain(
  layout: BoardLayoutName,
  things: readonly LayoutThing[],
  now: readonly LayoutBox[],
  gap: number,
  frame?: LayoutBox,
  stays: readonly LayoutBox[] = [],
  colors: readonly LayoutBox[] = [],
  beside: readonly LayoutBox[] = [],
): Placed {
  const bounds = boundsOf(now);
  if (!bounds) return { boxes: [] };
  const clear = [...stays, ...beside];
  const corner = frame ? { x: frame.x + gap, y: topIn(frame, bounds.y, gap, clear) } : bounds;
  const n = things.length;
  // The pictures' boxes, then the colors'.
  const laid = (inside?: { w: number; h: number }): LayoutBox[] => {
    // The first cells of a grid can have room around their pictures. The picture furthest up and,
    // but for a frame's equal cells, the one furthest left are where such a one was before.
    const boxes = layoutBoxes(layout, things, gap, inside);
    const { x, y } = boundsOf(boxes) as LayoutBox;
    const pictures = moved(boxes, { x: corner.x - (frame ? 0 : x), y: corner.y - y });
    return [...pictures, ...strip(colors, withCaptions(things, pictures), gap, frame)];
  };
  /** What such boxes take with the captions under them. */
  const whole = (boxes: LayoutBox[]): LayoutBox[] => [
    ...withCaptions(things, boxes.slice(0, n)),
    ...boxes.slice(n),
  ];
  const done = (boxes: LayoutBox[]): Placed => ({
    ...(frame ? inFrame(whole(boxes), frame, gap) : {}),
    boxes: boxes.slice(0, n),
    ...(colors.length > 0 ? { strip: boxes.slice(n) } : {}),
  });

  const wide = laid(frame && { w: Math.max(frame.w - gap * 2, 1), h: bounds.h });
  const widths = [...new Set(clear.map((s) => hundredth(s.x - gap - corner.x)))].sort(
    (a, b) => b - a,
  );
  // Laid out already: it changes nothing. Beside something that stays it may be narrower than it
  // would be, and then ends a gap before it; a grid ends there with its cells, not its pictures.
  const all = [...now, ...colors];
  if (!whole(all).some((b) => covers(b, stays))) {
    const longest = Math.max(LONG[0], ...things.map(({ ratio }) => Math.max(ratio, 1 / ratio)));
    const near = (ALIKE * Math.min(longest, LONG[1])) / LONG[0];
    if (alike(wide, all, near)) return done(all);
    // In a frame, whether few things fill its width can hang on how they were rounded: rows are
    // whole pixels long, which is worth a few hundredths of the area of a low one.
    const less = things.map((thing) => ({ ...thing, area: thing.area * 0.9 }));
    if (frame && !fills(less, gap, frame.w - gap * 2) && alike(laid(), all, near)) return done(all);
    const most = layout === "grid" ? bounds.w / NARROWEST : bounds.w + near;
    for (const w of widths) {
      if (w > most || w < bounds.w - near) continue;
      if (alike(laid({ w, h: bounds.h }), all, near)) return done(all);
    }
  }
  const block = boundsOf(whole(wide)) as LayoutBox;
  if (!covers(block, clear)) return done(wide);

  // The height that keeps the area the pictures take, with the gaps between them.
  const free = boundsOf(layoutBoxes(layout, things, gap)) as LayoutBox;
  const most = (boundsOf(wide.slice(0, n)) as LayoutBox).w;
  for (const w of widths) {
    if (w >= most) continue;
    if (w < most * NARROWEST) break;
    const h = (free.w * free.h) / w;
    // Not clear at half its height: not worth laying out.
    if (covers({ ...corner, w, h: h / 2 }, clear)) continue;
    const boxes = laid({ w, h });
    // Too narrow for the smallest a picture may be, with the gaps: it does not end where it should.
    if ((boundsOf(boxes.slice(0, n)) as LayoutBox).w > w + SLIGHT) continue;
    if (!covers(boundsOf(whole(boxes)) as LayoutBox, clear)) return done(boxes);
  }
  const to = clearCorner(block, clear, gap, frame !== undefined);
  return done(moved(wide, { x: to.x - block.x, y: to.y - block.y }));
}

/**
 * The colors in rows under the pictures, as large as they are. One wider than the pictures has a
 * row of its own; in a frame none is wider than the frame's inside.
 */
function strip(
  colors: readonly LayoutBox[],
  pictures: readonly LayoutBox[],
  gap: number,
  frame: LayoutBox | undefined,
): LayoutBox[] {
  const above = boundsOf(pictures) as LayoutBox;
  const left = frame ? frame.x + gap : above.x;
  const right = above.x + above.w;
  const most = frame ? Math.max(frame.w - gap * 2, 1) : Number.POSITIVE_INFINITY;
  const out: LayoutBox[] = [];
  let x = left;
  let y = above.y + above.h + gap;
  let high = 0;
  for (const color of colors) {
    const w = Math.min(color.w, most);
    const h = w < color.w ? side((color.h * w) / color.w) : color.h;
    if (x > left && x + w > right + SLIGHT) {
      x = left;
      y += high + gap;
      high = 0;
    }
    out.push({ x: hundredth(x), y: hundredth(y), w, h });
    x += w + gap;
    high = Math.max(high, h);
  }
  return out;
}

/**
 * How words lie on the things under them, `under`, the topmost last: the index of the topmost that
 * has half of their box or more, so that they are its caption and go with it; "across" when the
 * things together have half, as under a title over a collage, which stays where it is, in front;
 * "beside" when they have less, and the words are to be kept clear of.
 */
export function lying(words: LayoutBox, under: readonly LayoutBox[]): number | "across" | "beside" {
  const half = (words.w * words.h) / 2;
  const top = under.findLastIndex((b) => shared(words, [b]) >= half);
  if (top !== -1) return top;
  return shared(words, under) >= half ? "across" : "beside";
}

/** How much of a box the others have together, what several have counted once. */
function shared(box: LayoutBox, others: readonly LayoutBox[]): number {
  const parts = others
    .map((o) => ({
      left: Math.max(o.x, box.x),
      right: Math.min(o.x + o.w, box.x + box.w),
      top: Math.max(o.y, box.y),
      bottom: Math.min(o.y + o.h, box.y + box.h),
    }))
    .filter((p) => p.left < p.right && p.top < p.bottom)
    .sort((a, b) => a.top - b.top);
  const edges = [...new Set(parts.flatMap((p) => [p.left, p.right]))].sort((a, b) => a - b);
  let area = 0;
  // Upright strips between neighboring edges: in each a part is there from side to side or not.
  for (let i = 1; i < edges.length; i++) {
    const [left, right] = [edges[i - 1] as number, edges[i] as number];
    let high = 0;
    let end = box.y;
    for (const p of parts) {
      if (p.left > left || p.right < right || p.bottom <= end) continue;
      high += p.bottom - Math.max(p.top, end);
      end = p.bottom;
    }
    area += high * (right - left);
  }
  return area;
}

/** The edge of their box that words are set along. */
export type WordsEdge = "left" | "center" | "right";

/**
 * Words that go with a thing: their middle keeps its place on it, and their size stays. Words that
 * were wholly on it are kept on it where they fit. A box too wide for it keeps the edge its words
 * are set along (centered words their middle) as far inside as it was, and one too tall its top; but
 * no further than leaves half of the box on it. On a thing that stays as it is, so do they.
 */
export function carried(
  words: LayoutBox,
  from: LayoutBox,
  to: LayoutBox,
  edge: WordsEdge = "left",
): LayoutBox {
  if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) return words;
  const { w, h } = words;
  const whole =
    words.x >= from.x - SLIGHT &&
    words.y >= from.y - SLIGHT &&
    words.x + w <= from.x + from.w + SLIGHT &&
    words.y + h <= from.y + from.h + SLIGHT;
  const byEdge = w > to.w && edge !== "center";
  let x = to.x + ((words.x + w / 2 - from.x) * to.w) / from.w - w / 2;
  let y = to.y + ((words.y + h / 2 - from.y) * to.h) / from.h - h / 2;
  if (whole && w <= to.w) x = Math.max(to.x, Math.min(x, to.x + to.w - w));
  if (whole && h <= to.h) y = Math.max(to.y, Math.min(y, to.y + to.h - h));
  if (h > to.h) {
    const across = byEdge ? to.w : Math.min(x + w, to.x + to.w) - Math.max(x, to.x);
    y = to.y + inset(words.y - from.y, to.h, h, across / w);
  }
  if (byEdge) {
    const down = (Math.min(y + h, to.y + to.h) - Math.max(y, to.y)) / h;
    x =
      edge === "left"
        ? to.x + inset(words.x - from.x, to.w, w, down)
        : to.x + to.w - w - inset(from.x + from.w - words.x - w, to.w, w, down);
  }
  return { ...words, x: hundredth(x), y: hundredth(y) };
}

/**
 * How far inside a side `room` long an edge of words `long` stays that was `was` inside: with
 * `other`, the share of them on the thing the other way, half of their box is still on it.
 */
function inset(was: number, room: number, long: number, other: number): number {
  const most = other > 0 ? room - long / (2 * other) - SLIGHT : 0;
  return Math.max(0, Math.min(was, most));
}

/** Whether a box lies on any of the others. */
export function covers(b: LayoutBox, others: readonly LayoutBox[]): boolean {
  return others.some(
    (o) =>
      b.x + b.w > o.x + SLIGHT &&
      o.x + o.w > b.x + SLIGHT &&
      b.y + b.h > o.y + SLIGHT &&
      o.y + o.h > b.y + SLIGHT,
  );
}

/**
 * Where a block that began at `y` begins in a frame: never less than a gap below its top edge, and
 * exactly that when it began near it with nothing above, so that the top is as wide as the sides.
 */
function topIn(frame: LayoutBox, y: number, gap: number, clear: readonly LayoutBox[]): number {
  const least = frame.y + gap;
  const above = { x: frame.x, y: frame.y, w: frame.w, h: y - frame.y };
  return above.h <= gap * NEAR_TOP && !covers(above, clear) ? least : Math.max(y, least);
}

/** Whether every place and long side is as near as `near`, and every short side as `ALIKE`. */
function alike(a: readonly LayoutBox[], b: readonly LayoutBox[], near: number): boolean {
  return a.every((box, i) => {
    const other = b[i] as LayoutBox;
    return (
      Math.abs(box.x - other.x) <= near &&
      Math.abs(box.y - other.y) <= near &&
      Math.abs(Math.max(box.w, box.h) - Math.max(other.w, other.h)) <= near &&
      Math.abs(Math.min(box.w, box.h) - Math.min(other.w, other.h)) <= ALIKE
    );
  });
}

/** Where a corner cannot be, above and below, on one upright line. */
interface Wall {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * The place nearest to where a block is at which it is `gap` away from everything that stays, as
 * its top left corner. A place as near as can be touches what keeps it from being nearer, so only
 * the upright lines that do are looked at, the nearest first. With `down`, straight down.
 */
function clearCorner(
  block: LayoutBox,
  stays: readonly LayoutBox[],
  gap: number,
  down: boolean,
): { x: number; y: number } {
  const walls = stays
    .map(
      (s): Wall => ({
        left: s.x - gap - block.w,
        right: s.x + s.w + gap,
        top: s.y - gap - block.h,
        bottom: s.y + s.h + gap,
      }),
    )
    .sort((a, b) => a.top - b.top);
  const lines = down ? [] : walls.flatMap(({ left, right }) => [left, right]);
  lines.sort((a, b) => Math.abs(a - block.x) - Math.abs(b - block.x) || a - b);
  let best = { x: block.x, y: block.y };
  let least = Number.POSITIVE_INFINITY;
  for (const x of [block.x, ...lines]) {
    const across = (x - block.x) * (x - block.x);
    if (across >= least) break;
    const y = clearOf(walls, x, block.y, down);
    const far = across + (y - block.y) * (y - block.y);
    if (far < least) {
      least = far;
      best = { x, y };
    }
  }
  return best;
}

/** The height nearest to `y` that is free on the line `x`. `walls` come the topmost first. */
function clearOf(walls: readonly Wall[], x: number, y: number, down: boolean): number {
  // Walls that overlap are one: from `top` to `bottom`.
  let top = y;
  let bottom = y;
  for (const wall of walls) {
    if (x <= wall.left || x >= wall.right) continue;
    if (wall.top < bottom && top < bottom) {
      bottom = Math.max(bottom, wall.bottom);
      continue;
    }
    if (top < y && y < bottom) break;
    top = wall.top;
    bottom = wall.bottom;
  }
  if (y <= top || y >= bottom) return y;
  return !down && y - top < bottom - y ? top : bottom;
}

function moved(boxes: LayoutBox[], to: { x: number; y: number }): LayoutBox[] {
  return boxes.map(({ x, y, w, h }) => ({ x: hundredth(to.x + x), y: hundredth(to.y + y), w, h }));
}

function inFrame(boxes: LayoutBox[], frame: LayoutBox, gap: number): Placed {
  let bottom = 0;
  for (const b of boxes) bottom = Math.max(bottom, b.y + b.h - frame.y + gap);
  return { boxes, frameHeight: Math.max(frame.h, hundredth(bottom)) };
}

/** Things nearer to each other than this stand together. */
const TOGETHER = 48;
/** No arrow is made shorter than this by what it joins coming together, or than it was. */
const ARROW_LEAST = 24;

/** An arrow, wherever it is held, as far as making room for a frame goes. */
export interface Line {
  /** Where it starts, and where its head is. */
  ends: readonly [LayoutPoint, LayoutPoint];
  /** The frame that holds it, as its place among the others; -1 for the frame that grows. */
  held?: number | undefined;
}
export interface LayoutPoint {
  x: number;
  y: number;
}

/** What makes room for a frame that grows. */
export interface Room {
  /** How far each of the others goes straight down: 0 for one that stays. */
  by: number[];
  /** The heights at which each arrow then starts and ends. */
  ends: [number, number][];
}

/** One of a thing's boxes. */
interface Part {
  /** The thing, as its place in the list. */
  of: number;
  box: LayoutBox;
}

/** What an end of an arrow is at: a box, and the thing it is of or one of the two below. */
type At = Part | undefined;
/** The frame that grows, or something in it: it stays. */
const IN_FRAME = -1;
/** That frame's lower edge, which goes down as the frame grows. */
const AT_EDGE = -2;

/**
 * What goes straight down when a frame grows down to `height`. `others` is everything on the board
 * itself but that frame and the arrows, back to front: of each its own box, then those of what goes
 * where it goes, a frame's title and what reaches out of a frame.
 *
 * In the way is what begins below the frame's old lower edge, under its width, and would be covered
 * or come nearer than a gap (than it was, if that is less). It moves by just what is needed, and
 * pushes what is further below in the same manner. So nothing comes to lie on anything it did not
 * lie on. What begins above that edge stays, unless it would be covered all the same, as it can be
 * where things reach out of a frame; and what lies on the frame that grows, or under it, stays.
 *
 * What else begins below that edge belongs to what it is nearest to, if that is within TOGETHER:
 * to something that moves, or to something that stays, or to a thing that itself belongs to one of
 * them; to what moves when they are as near (`belonging`). Things that move and stand together move
 * by the same, the most that any of them needs.
 *
 * Each end of an arrow goes with the nearest thing within TOGETHER, so the arrow stretches when the
 * two go differently (`stretched`). An end at nothing goes with the other end. With neither end at
 * anything an arrow goes with the frame that holds it, or is a thing like the others.
 */
export function roomUnder(
  frame: LayoutBox,
  height: number,
  others: readonly (readonly LayoutBox[])[],
  lines: readonly Line[],
  gap: number,
): Room {
  const grown = Math.max(0, hundredth(height - frame.h));
  const edge = frame.y + frame.h;
  const partsOf = (boxes: readonly LayoutBox[], of: number): Part[] =>
    boxes.map((box) => ({ of, box }));
  const byTop = (a: Part, b: Part) => a.box.y - b.box.y;

  // What the arrows are at. One at nothing, on the board itself, is a thing like the others; one
  // with an end at nothing goes where the thing at its other end goes, and pushes as that does.
  const things = others.flatMap(partsOf).sort(byTop);
  const tallest = things.reduce((most, { box }) => Math.max(most, box.h), 0);
  const ends = lines.map(({ ends: [from, to] }): [At, At] => {
    const one = nearest(from, things, tallest, frame, edge);
    const two = nearest(to, things, tallest, frame, edge);
    // The frame's lower edge counts for an arrow between the frame and something outside it.
    const isThing = (at: At) => at !== undefined && at.of >= 0;
    const or = (at: At, other: At) => (at?.of === AT_EDGE && !isThing(other) ? undefined : at);
    return [or(one, two), or(two, one)];
  });
  const all = others.map((boxes) => boxes[0] as LayoutBox);
  const carried: Part[] = [];
  const alone = lines.map(({ ends: [a, b], held }, i) => {
    const [one, two] = ends[i] as [At, At];
    if (one && two) return undefined;
    const box = {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
    const of = (one ?? two)?.of ?? held;
    if (of === undefined) things.push({ of: all.length, box });
    else if (of >= 0) carried.push({ of, box });
    return of ?? all.push(box) - 1;
  });
  things.sort(byTop);

  const isUnder = all.map((box) => box.y >= edge - SLIGHT);
  const parts = [...things, ...carried.filter(({ of }) => isUnder[of])].sort(byTop);
  const lies = all.map(() => false);
  for (const { of, box } of things) if (!isUnder[of] && covers(box, [frame])) lies[of] = true;
  const needed = ({ of, box }: Part) =>
    !lies[of] && box.y + box.h > edge + SLIGHT ? pushed(frame, grown, box, gap) : 0;

  // What is below and near to nothing that stays goes as a whole. Of the rest each is for itself.
  const whole = new Sets(all.length);
  const isBeside = all.map(() => false);
  neighbors(things, whole, (a, b) => {
    if (isUnder[a] && isUnder[b]) whole.join(a, b);
    else if (isUnder[a] || isUnder[b]) isBeside[a] = isBeside[b] = true;
  });
  const held = new Set(all.flatMap((_, i) => (isBeside[i] ? [whole.of(i)] : [])));
  const isLoose = all.map((_, i) => !isUnder[i] || held.has(whole.of(i)));
  const doubtful = things.filter(({ of }) => held.has(whole.of(of)));

  const moves = all.map(() => false);
  for (const part of parts) if (isLoose[part.of] && needed(part) > 0) moves[part.of] = true;
  let by: number[] = [];
  for (let isKnown = false; !isKnown; ) {
    if (moves.includes(true)) belonging(doubtful, tallest, isUnder, moves);
    const sets = new Sets(all.length);
    all.forEach((_, i) => {
      if (!isLoose[i]) sets.join(whole.of(i), i);
    });
    const moving = things.filter(({ of }) => moves[of]);
    neighbors(moving, sets, (a, b) => sets.join(a, b));
    by = settle(parts, all.length, sets, needed, gap);
    // What was met on the way moves too, and what belongs to that.
    isKnown = true;
    by.forEach((far, i) => {
      if (far === 0 || !isLoose[i] || moves[i]) return;
      moves[i] = true;
      isKnown = false;
    });
  }

  const far = (of: number) => (of === AT_EDGE ? grown : of === IN_FRAME ? 0 : (by[of] as number));
  return {
    by: by.slice(0, others.length),
    ends: lines.map(({ ends: [from, to] }, i) => {
      const [one, two] = ends[i] as [At, At];
      const own = alone[i];
      if (one && two) return stretched(from, to, one.box, far(one.of), two.box, far(two.of));
      const down = far(own ?? IN_FRAME);
      return [hundredth(from.y + down), hundredth(to.y + down)];
    }),
  };
}

/** Numbers in sets that can be joined. */
class Sets {
  readonly #next: number[];

  constructor(count: number) {
    this.#next = Array.from({ length: count }, (_, i) => i);
  }

  /** The set a number is in, as one of its numbers. */
  of(i: number): number {
    const next = this.#next;
    let at = i;
    while (next[at] !== at) {
      next[at] = next[next[at] as number] as number;
      at = next[at] as number;
    }
    return at;
  }

  join(a: number, b: number): void {
    this.#next[this.of(b)] = this.of(a);
  }

  /** Whether two are known to be in one set without a look: often, and never wrongly. */
  isKnown(a: number, b: number): boolean {
    return this.#next[a] === this.#next[b];
  }
}

/**
 * Calls `each` with every two things that stand together, but for those already in one of the
 * `sets`. `parts` come the topmost first.
 */
function neighbors(parts: readonly Part[], sets: Sets, each: (a: number, b: number) => void): void {
  parts.forEach(({ of, box }, i) => {
    for (let k = i + 1; k < parts.length; k++) {
      const other = parts[k] as Part;
      if (other.box.y >= box.y + box.h + TOGETHER) break;
      if (!sets.isKnown(of, other.of) && between(box, other.box) < TOGETHER) each(of, other.of);
    }
  });
}

/** How far two boxes are apart: 0 when they touch or one lies on the other. */
function between(a: LayoutBox, b: LayoutBox): number {
  const x = Math.max(b.x - a.x - a.w, a.x - b.x - b.w, 0);
  const y = Math.max(b.y - a.y - a.h, a.y - b.y - b.h, 0);
  return Math.sqrt(x * x + y * y);
}

/**
 * Adds to what `moves` the things below that belong to it. What moves and what stays both spread
 * from thing to thing, over the shortest distances first, to whole pixels; over one distance what
 * moves goes first. A thing belongs to what reaches it first and passes only that on, so a piece
 * holds on to a piece that holds on to one that stays, and the order of the things says nothing.
 */
function belonging(
  parts: readonly Part[],
  tallest: number,
  isUnder: readonly boolean[],
  moves: boolean[],
): void {
  const boxes = new Map<number, LayoutBox[]>();
  for (const { of, box } of parts) {
    const own = boxes.get(of);
    if (own) own.push(box);
    else boxes.set(of, [box]);
  }
  // By twice the distance, and one more for what stays.
  const waiting: number[][] = Array.from({ length: TOGETHER * 2 + 2 }, () => []);
  const first = isUnder.map(() => waiting.length);
  const reach = (of: number, turn: number) => {
    if (turn >= (first[of] as number)) return;
    first[of] = turn;
    (waiting[turn] as number[]).push(of);
  };
  for (const of of boxes.keys()) if (moves[of] || !isUnder[of]) reach(of, moves[of] ? 0 : 1);
  const isAnchor = isUnder.map((under, i) => !under || moves[i]);
  const isDone = isUnder.map(() => false);
  waiting.forEach((turns, turn) => {
    for (const of of turns) {
      if (isDone[of]) continue;
      isDone[of] = true;
      if (turn % 2 === 0) moves[of] = true;
      for (const box of boxes.get(of) as LayoutBox[]) {
        for (let k = firstFrom(parts, box.y - TOGETHER - tallest); k < parts.length; k++) {
          const other = parts[k] as Part;
          if (other.box.y >= box.y + box.h + TOGETHER) break;
          if (isAnchor[other.of] || isDone[other.of]) continue;
          const off = between(box, other.box);
          if (off >= TOGETHER) continue;
          const now = Math.floor(turn / 2);
          reach(other.of, Math.max(now, Math.floor(off + 0.5)) * 2 + (turn % 2));
        }
      }
    }
  });
}

/** How far each thing goes: by what it needs, what stands in one set by the same. */
function settle(
  parts: readonly Part[],
  count: number,
  sets: Sets,
  needed: (part: Part) => number,
  gap: number,
): number[] {
  const setOf = parts.map(({ of }) => sets.of(of));
  const together = new Map<number, LayoutBox[]>();
  parts.forEach(({ box }, k) => {
    const set = setOf[k] as number;
    const boxes = together.get(set);
    if (boxes) boxes.push(box);
    else together.set(set, [box]);
  });
  // How far each set goes, as far as is known; of the ones that wait, the farthest is certain.
  const by = Array.from({ length: count }, () => 0);
  const isCertain = by.map(() => false);
  const waiting: number[] = [];
  const push = (set: number, far: number) => {
    if (isCertain[set] || far <= (by[set] as number)) return;
    if (by[set] === 0) waiting.push(set);
    by[set] = far;
  };
  parts.forEach((part, k) => {
    push(setOf[k] as number, needed(part));
  });
  for (let left = together.size; waiting.length > 0; left--) {
    let at = 0;
    for (let i = 1; i < waiting.length; i++) {
      if ((by[waiting[i] as number] as number) > (by[waiting[at] as number] as number)) at = i;
    }
    const set = waiting[at] as number;
    const far = by[set] as number;
    waiting[at] = waiting[waiting.length - 1] as number;
    waiting.pop();
    isCertain[set] = true;
    if (left === 1) break;
    for (const box of together.get(set) as LayoutBox[]) {
      const bottom = box.y + box.h;
      for (let k = firstFrom(parts, bottom - SLIGHT); k < parts.length; k++) {
        const below = parts[k] as Part;
        if (below.box.y >= bottom + gap + far) break;
        const other = setOf[k] as number;
        if (!isCertain[other]) push(other, pushed(box, far, below.box, gap));
      }
    }
  }
  return by.map((_, i) => by[sets.of(i)] as number);
}

/** How far `below` has to go down once `above` went down by `by`; nothing when 0 or less. */
function pushed(above: LayoutBox, by: number, below: LayoutBox, gap: number): number {
  const isBeside = below.x + below.w <= above.x + SLIGHT || above.x + above.w <= below.x + SLIGHT;
  return isBeside ? 0 : hundredth(by - Math.max(0, below.y - above.y - above.h - gap));
}

/** The first of the parts, the topmost first, that begins at `y` or below. */
function firstFrom(parts: readonly Part[], y: number): number {
  let [low, high] = [0, parts.length];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((parts[middle] as Part).box.y < y) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * What an end of an arrow is at: the nearest of `parts` within TOGETHER, the topmost of several, or
 * the frame that grows. No part is higher than `tallest`.
 */
function nearest(
  end: LayoutPoint,
  parts: readonly Part[],
  tallest: number,
  frame: LayoutBox,
  edge: number,
): At {
  const point = { ...end, w: 0, h: 0 };
  let least = between(point, frame);
  let at: At;
  if (least < TOGETHER) at = { of: end.y < edge - SLIGHT ? IN_FRAME : AT_EDGE, box: frame };
  else least = TOGETHER;
  for (let k = firstFrom(parts, end.y - TOGETHER - tallest); k < parts.length; k++) {
    const part = parts[k] as Part;
    if (part.box.y >= end.y + TOGETHER) break;
    const off = between(point, part.box);
    if (off >= TOGETHER || off > least || (off === least && at && part.of < at.of)) continue;
    least = off;
    at = part;
  }
  return at;
}

/**
 * The heights an arrow starts and ends at when the box at its start goes down by `down`, and the
 * one at its head by `headDown`: each end keeps its place at its box, and where one box comes past
 * the other the arrow turns over with them. When the boxes only come together, one above the other
 * as before, the ends can pass each other in the room between, or nearly meet. Then the arrow fills
 * that room, no longer than it was. It is never shorter than ARROW_LEAST, unless it was.
 */
export function stretched(
  from: LayoutPoint,
  to: LayoutPoint,
  at: LayoutBox,
  down: number,
  headAt: LayoutBox,
  headDown: number,
): [number, number] {
  const [start, head] = [hundredth(from.y + down), hundredth(to.y + headDown)];
  if (down === headDown) return [start, head];
  const [wide, was, is] = [to.x - from.x, to.y - from.y, head - start];
  const least = Math.min(ARROW_LEAST, Math.sqrt(wide * wide + was * was));
  const high = Math.sqrt(Math.max(0, least * least - wide * wide));
  const [upper, upperBy, lower, lowerBy] =
    was > 0 ? [at, down, headAt, headDown] : [headAt, headDown, at, down];
  const top = upper.y + upper.h + upperBy;
  const room = lower.y + lowerBy - top;
  const isStacked = was !== 0 && lower.y >= upper.y + upper.h - SLIGHT && room >= -SLIGHT;
  const isPassed = isStacked && was * is < 0;
  if (!isPassed && Math.abs(is) >= high - SLIGHT) return [start, head];
  const long = Math.max(high, isStacked ? Math.min(Math.abs(was), room) : 0) / 2;
  const middle = isStacked ? top + room / 2 : (start + head) / 2;
  const isDown = isStacked || is === 0 ? was >= 0 : is > 0;
  return [hundredth(middle + (isDown ? -long : long)), hundredth(middle + (isDown ? long : -long))];
}
