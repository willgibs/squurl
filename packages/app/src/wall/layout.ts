// The wall: every row of a query in one box, nothing left over and nothing to scroll. Where a thing
// belongs from left to right and from top to bottom is its order's to say (families.ts, orders.ts): by
// color, columns run from one color to the next, and down each its things go from light to dark. A
// column is as wide as its things need to end at the foot of the box, so all of them keep their shapes
// but for one small cut that is the same for every thing.
//
// Pure, as the grid's layout is: drawing, the pointer, the keys and the way in and out read this model.
import type { Rect } from "../grid/layout.ts";

/** What the wall goes by, one entry for each row in the query's order. */
export interface WallThings {
  readonly count: number;
  /** Width over height, as it is to be shown. */
  readonly aspect: Float32Array;
  /** Where it belongs from left to right; equal ones keep the rows' order. */
  readonly across: Float32Array;
  /** How high it belongs, from 0 to 1: by how light it is, or by its place. */
  readonly light: Float32Array;
  /**
   * How many things, from left to right, stand before the end of each part of them. A part begins a
   * column of its own with some room before it, and in it what follows from left to right goes on from
   * column to column. Without parts, steps of color stand side by side.
   */
  readonly parts?: readonly number[];
  /**
   * So many slices of a part stand side by side, where there are columns enough: the columns of one
   * are filled together, which keeps what is as high as each other level. Without it each column is one.
   */
  readonly slices?: number;
}

export interface Box {
  readonly w: number;
  readonly h: number;
}

export interface Wall {
  readonly count: number;
  readonly box: Box;
  /** Between two things, in points. */
  readonly gap: number;
  /** x, y, w, h of each row in the box. */
  readonly rects: Float32Array;
  /** The rows of each column from the top. */
  readonly columns: readonly Int32Array[];
  readonly columnX: Float32Array;
  readonly columnW: Float32Array;
  readonly columnOf: Uint16Array;
  /** Where a row stands in its column. */
  readonly placeIn: Int32Array;
  /** How much wider than its own shape everything is shown: 1 cuts nothing away, `CUT` is the most. */
  readonly stretch: number;
}

/** So many steps of color stand side by side, where there are columns enough. */
const STEPS = 28;
/** Shapes past these are cut, or one long page would be a thread from top to bottom. */
export const NARROWEST = 1 / 3;
export const WIDEST = 3;
/** The most a thing is cut so that all of them fill the box. A few that would need more leave room. */
const CUT = 1.1;

/**
 * The room between things of about `side` points: the grid's own, less as they are smaller. Between
 * small ones there is none: lines of even one pixel are a net that is seen before the pictures.
 */
export function gapFor(side: number): number {
  if (side >= 160) return 16;
  if (side >= 32) return Math.max(2, Math.round(side * 0.08));
  return side >= 20 ? 1 : 0;
}

/** Steps a color or a lightness is told apart in, and the most rows there can be: both in one number. */
const FINE = 2 ** 20;

/**
 * `rows` by a value, the smallest first; equal ones keep their order. Plain numbers are sorted, each
 * holding the value and its place, which is several times faster than comparing rows two by two.
 */
function sorted(rows: Int32Array, worth: (row: number) => number): Int32Array {
  const keys = new Float64Array(rows.length);
  for (let k = 0; k < rows.length; k++)
    keys[k] = Math.round(worth(rows[k] as number) * FINE) * FINE + k;
  keys.sort();
  return Int32Array.from(keys, (key) => rows[key % FINE] as number);
}

/** Rows in the order they stand from left to right. */
function acrossOrder(t: WallThings): Int32Array {
  const rows = Int32Array.from({ length: t.count }, (_, i) => i);
  return sorted(rows, (row) => t.across[row] as number);
}

/**
 * The rows that stand together: those of one step of color. Many that belong at the very same place
 * from left to right are one group however wide it gets, or the light ones of them would stand beside
 * the dark ones and not above them.
 */
function groupsOf(t: WallThings, order: Int32Array, tall: Float32Array, step: number): number[] {
  const across = (k: number) => t.across[order[k] as number] as number;
  const ends: number[] = [];
  let sum = 0;
  let k = 0;
  while (k < t.count) {
    let end = k;
    let run = 0;
    while (end < t.count && across(end) === across(k))
      run += tall[order[end++] as number] as number;
    if (run >= step) {
      if (sum > 0) ends.push(k);
      ends.push(end);
      sum = 0;
    } else {
      sum += run;
      if (sum >= step) {
        ends.push(end);
        sum = 0;
      }
    }
    k = end;
  }
  if (sum > 0) ends.push(t.count);
  return ends;
}

/** Rows from the lightest in so many columns side by side, each going to the one that is least tall. */
function level(rows: Int32Array, tall: Float32Array, wide: number): number[][] {
  const columns: number[][] = Array.from({ length: wide }, () => []);
  const heights = new Float64Array(wide);
  for (const row of rows) {
    let c = 0;
    for (let k = 1; k < wide; k++) if ((heights[k] as number) < (heights[c] as number)) c = k;
    (columns[c] as number[]).push(row);
    heights[c] = (heights[c] as number) + (tall[row] as number);
  }
  return columns;
}

/** The columns of one count: each a list of rows from the top. */
function fill(t: WallThings, order: Int32Array, tall: Float32Array, count: number): number[][] {
  // How tall the first `k` are together, in columns.
  const upTo = new Float64Array(t.count + 1);
  for (let k = 0; k < t.count; k++)
    upTo[k + 1] = (upTo[k] as number) + (tall[order[k] as number] as number);
  const whole = upTo[t.count] as number;
  const columns: number[][] = [];
  let from = 0;
  let done = 0;
  for (const end of groupsOf(t, order, tall, whole / Math.min(count, STEPS))) {
    // A group fills whole columns, or they would be of different widths: the few that are over go in
    // with their neighbors.
    const until = Math.round(((upTo[end] as number) / whole) * count);
    if (until <= done) continue;
    const share = (until / count) * whole;
    let to = until === count ? t.count : from;
    while (to < t.count && ((upTo[to] as number) + (upTo[to + 1] as number)) / 2 < share) to++;
    const rows = sorted(order.subarray(from, to), (row) => 1 - (t.light[row] as number));
    columns.push(...level(rows, tall, until - done));
    [from, done] = [to, until];
  }
  return columns.filter((c) => c.length > 0);
}

/**
 * The columns of things that come in parts, all of about the same height, and in each its things go
 * down from the lightest; and those that begin a part. A part under half a column goes in with the
 * next, and the last with the one before.
 */
function fillParts(
  t: WallThings,
  parts: readonly number[],
  order: Int32Array,
  tall: Float32Array,
  count: number,
): { columns: number[][]; begins: Set<number> } {
  const upTo = new Float64Array(t.count + 1);
  for (let k = 0; k < t.count; k++)
    upTo[k + 1] = (upTo[k] as number) + (tall[order[k] as number] as number);
  const whole = upTo[t.count] as number;
  // Up to which thing and which column each goes that has columns of its own.
  const own: { end: number; until: number }[] = [];
  for (const end of parts) {
    const last = own.at(-1);
    const until = Math.round(((upTo[end] as number) / whole) * count);
    if (until > (last?.until ?? 0)) own.push({ end, until });
    else if (last && end === t.count) last.end = end;
  }
  const columns: number[][] = [];
  const begins = new Set<number>();
  let from = 0;
  let done = 0;
  for (const { end, until } of own) {
    const many = Math.min(end - from, until - done);
    done = until;
    begins.add(columns.length);
    const start = upTo[from] as number;
    const each = ((upTo[end] as number) - start) / many;
    const together = t.slices ? Math.max(1, Math.round(count / t.slices)) : 1;
    for (let c = 0; c < many && from < end; ) {
      const wide = Math.min(together, many - c);
      c += wide;
      let to = c === many ? end : from + wide;
      while (to < end && ((upTo[to] as number) + (upTo[to + 1] as number)) / 2 < start + c * each)
        to++;
      const rows = sorted(order.subarray(from, to), (row) => 1 - (t.light[row] as number));
      columns.push(...level(rows, tall, wide));
      from = to;
    }
  }
  return { columns, begins };
}

/** How wide every column would be with its things in their own shapes, and all of them together. */
function widths(columns: readonly number[][], tall: Float32Array, h: number, gap: number) {
  const each = columns.map((rows) => {
    let sum = 0;
    for (const row of rows) sum += tall[row] as number;
    return Math.max(1, h - (rows.length - 1) * gap) / sum;
  });
  return { each, all: each.reduce((a, b) => a + b, 0) };
}

/** The room before a part, in gaps, and the least in points: a year is seen to begin. */
const PART_GAP = { gaps: 1, least: 3 };

/** Lays things out in a box; `top` is kept free above them for what is written there. */
export function layWall(t: WallThings, box: Box, top = 0): Wall {
  const tall = new Float32Array(t.count);
  let whole = 0;
  for (let i = 0; i < t.count; i++) {
    const a = Math.min(WIDEST, Math.max(NARROWEST, t.aspect[i] as number));
    tall[i] = 1 / a;
    whole += 1 / a;
  }
  const rects = new Float32Array(t.count * 4);
  const columnOf = new Uint16Array(t.count);
  const placeIn = new Int32Array(t.count);
  if (t.count === 0) {
    const none = new Float32Array(0);
    const at = { rects, columnOf, placeIn, columnX: none, columnW: none };
    return { count: 0, box, gap: 0, columns: [], stretch: 1, ...at };
  }
  const order = acrossOrder(t);
  const high = Math.max(1, box.h - top);
  const best = Math.sqrt((box.w * whole) / high);
  const gap = gapFor(Math.sqrt((box.w * high) / t.count));
  const before = Math.max(PART_GAP.least, PART_GAP.gaps * gap);

  // With few things one column more or less changes every shape: the count that cuts least.
  let chosen: {
    columns: number[][];
    begins: ReadonlySet<number>;
    each: number[];
    /** What stands between the columns, all of it together. */
    gaps: number;
    stretch: number;
  } | null = null;
  const near = best < 24 ? 2 : 0;
  for (let d = -near; d <= near; d++) {
    const count = Math.min(t.count, Math.max(1, Math.round(best) + d));
    const { columns, begins } = t.parts
      ? fillParts(t, t.parts, order, tall, count)
      : { columns: fill(t, order, tall, count), begins: new Set([0]) };
    const { each, all } = widths(columns, tall, high, gap);
    const gaps = (columns.length - 1) * gap + (begins.size - 1) * before;
    const stretch = Math.max(1, box.w - gaps) / all;
    if (!chosen || Math.abs(Math.log(stretch)) < Math.abs(Math.log(chosen.stretch)))
      chosen = { columns, begins, each, gaps, stretch };
  }
  const { columns, begins, each, gaps } = chosen as NonNullable<typeof chosen>;
  const stretch = Math.min(CUT, Math.max(1 / CUT, chosen?.stretch ?? 1));

  const columnX = new Float32Array(columns.length);
  const columnW = new Float32Array(columns.length);
  // What it takes at that cut: too wide, all of it is made smaller; and it stands in the middle.
  const wide = each.reduce((sum, w) => sum + w * stretch, 0);
  const small = Math.min(1, Math.max(1, box.w - gaps) / wide);
  let x = Math.max(0, (box.w - gaps - wide * small) / 2);
  columns.forEach((rows, c) => {
    if (c > 0 && begins.has(c)) x += before;
    const own = (each[c] as number) * small;
    const w = own * stretch;
    columnX[c] = x;
    columnW[c] = w;
    let y = top + ((1 - small) * (high - (rows.length - 1) * gap)) / 2;
    rows.forEach((row, k) => {
      const h = own * (tall[row] as number);
      rects.set([x, y, w, h], row * 4);
      columnOf[row] = c;
      placeIn[row] = k;
      y += h + gap;
    });
    x += w + gap;
  });
  return {
    count: t.count,
    box,
    gap,
    rects,
    columns: columns.map((rows) => Int32Array.from(rows)),
    columnX,
    columnW,
    columnOf,
    placeIn,
    stretch,
  };
}

/** The corner of things of about `side` points: `most`, less as they are smaller, none on small ones. */
export function cornerFor(side: number, most: number): number {
  return side < 32 ? 0 : Math.min(most, side * 0.05);
}

/** The parts of a few of the things: of those that come in parts, `across` is their number. */
function partsAmong(t: WallThings, rows: readonly number[], parts: readonly number[]): number[] {
  const places = rows.map((row) => t.across[row] as number).sort((a, b) => a - b);
  let k = 0;
  return parts.map((end) => {
    while (k < places.length && (places[k] as number) < end) k++;
    return k;
  });
}

/**
 * Those of the things that are in the picture of a wall, laid out by themselves in about its room, with
 * a margin on all four sides that is as wide as the gap between them.
 */
export function layPicture(
  t: WallThings,
  rows: readonly number[],
  room: Box,
): { box: Box; rects: Float32Array; side: number } {
  const of = (all: Float32Array) => Float32Array.from(rows, (row) => all[row] as number);
  const things = {
    count: rows.length,
    aspect: of(t.aspect),
    across: of(t.across),
    light: of(t.light),
    ...(t.parts ? { parts: partsAmong(t, rows, t.parts) } : {}),
  };
  const { rects, gap } = layWall(things, room);
  // A few do not fill the room, and the picture is as large as they are.
  let [left, top, right, foot] = [room.w, room.h, 0, 0];
  for (let at = 0; at < rects.length; at += 4) {
    const [x = 0, y = 0, w = 0, h = 0] = rects.subarray(at, at + 4);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    foot = Math.max(foot, y + h);
  }
  for (let at = 0; at < rects.length; at += 4) {
    rects[at] = (rects[at] as number) - left + gap;
    rects[at + 1] = (rects[at + 1] as number) - top + gap;
  }
  const box = { w: right - left + 2 * gap, h: foot - top + 2 * gap };
  return { box, rects, side: Math.sqrt((box.w * box.h) / Math.max(1, rows.length)) };
}

export function wallRect(w: Wall, row: number): Rect {
  const at = row * 4;
  return {
    x: w.rects[at] as number,
    y: w.rects[at + 1] as number,
    w: w.rects[at + 2] as number,
    h: w.rects[at + 3] as number,
  };
}

/** The last of `count` that begins at or before `v`; `start` rises. */
function lastBefore(count: number, start: (i: number) => number, v: number): number {
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (start(mid) <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The thing nearest under a point of the column there: a gap of a point is nobody's aim. */
export function wallAt(w: Wall, x: number, y: number): number {
  if (w.count === 0 || x < 0 || y < 0 || x > w.box.w || y > w.box.h) return -1;
  return nearestIn(
    w,
    lastBefore(w.columns.length, (c) => w.columnX[c] as number, x),
    y,
  );
}

function nearestIn(w: Wall, column: number, y: number): number {
  const rows = w.columns[column] as Int32Array;
  const k = lastBefore(rows.length, (i) => w.rects[(rows[i] as number) * 4 + 1] as number, y);
  return rows[k] as number;
}

export type WallMove = "up" | "down" | "left" | "right" | "home" | "end";

/** Things from the first column's top to the last one's foot, those alone that are `lit`. */
export function wallOrder(w: Wall, lit: ReadonlySet<number> | null): Int32Array {
  const out = new Int32Array(lit ? lit.size : w.count);
  let n = 0;
  for (const rows of w.columns) for (const i of rows) if (!lit || lit.has(i)) out[n++] = i;
  return out.subarray(0, n);
}

/**
 * Where an arrow goes among the few things a search has lit: to the nearest that way, one straight
 * ahead before one aside. The thing itself where there is none.
 */
export function litMove(w: Wall, lit: Int32Array, row: number, move: WallMove): number {
  if (lit.length === 0) return -1;
  if (move === "home" || row < 0 || row >= w.count) return lit[0] as number;
  if (move === "end") return lit.at(-1) as number;
  const middle = (i: number) => {
    const r = wallRect(w, i);
    return [r.x + r.w / 2, r.y + r.h / 2] as const;
  };
  const [x, y] = middle(row);
  let best = row;
  let least = Number.POSITIVE_INFINITY;
  for (const i of lit) {
    const [ix, iy] = middle(i);
    const [dx, dy] = [ix - x, iy - y];
    const [ahead, aside] =
      move === "up" ? [-dy, dx] : move === "down" ? [dy, dx] : [move === "left" ? -dx : dx, dy];
    if (ahead < 0.5) continue;
    const far = ahead + 2 * Math.abs(aside);
    if (far < least) [best, least] = [i, far];
  }
  return best;
}

/**
 * Every thing once, those of one part of the wall together, about `each` in a part: what is brought in
 * one go then comes in one place.
 */
export function wallParts(w: Wall, each: number): Int32Array {
  const side = Math.sqrt((w.box.w * w.box.h * each) / Math.max(1, w.count));
  const across = Math.max(1, Math.round(w.box.w / side));
  const down = Math.max(1, Math.round(w.box.h / side));
  const part = Float64Array.from({ length: w.count }, (_, i) => {
    const r = wallRect(w, i);
    const x = Math.min(across - 1, Math.floor(((r.x + r.w / 2) / w.box.w) * across));
    const y = Math.min(down - 1, Math.floor(((r.y + r.h / 2) / w.box.h) * down));
    // The thing itself behind the point, so that plain numbers can be sorted.
    return (y * across + x) * w.count + i;
  });
  return Int32Array.from(part.sort(), (v) => v % w.count);
}

/** The lit thing nearest to a point of the wall; -1 where none is. */
export function litNear(w: Wall, lit: Int32Array, x: number, y: number): number {
  let best = -1;
  let least = Number.POSITIVE_INFINITY;
  for (const i of lit) {
    const r = wallRect(w, i);
    const far = Math.hypot(
      Math.max(r.x - x, x - r.x - r.w, 0),
      Math.max(r.y - y, y - r.y - r.h, 0),
    );
    if (far < least) [best, least] = [i, far];
  }
  return best;
}

/** Where an arrow goes from a thing: along its column, or to the one level with it beside. */
export function wallMove(w: Wall, row: number, move: WallMove): number {
  if (w.count === 0) return -1;
  const first = (w.columns[0] as Int32Array)[0] as number;
  if (move === "home") return first;
  if (move === "end") return (w.columns.at(-1) as Int32Array).at(-1) as number;
  if (row < 0 || row >= w.count) return first;
  const c = w.columnOf[row] as number;
  const k = w.placeIn[row] as number;
  const rows = w.columns[c] as Int32Array;
  if (move === "up") return rows[Math.max(0, k - 1)] as number;
  if (move === "down") return rows[Math.min(rows.length - 1, k + 1)] as number;
  const beside = c + (move === "left" ? -1 : 1);
  if (beside < 0 || beside >= w.columns.length) return row;
  const { y, h } = wallRect(w, row);
  return nearestIn(w, beside, y + h / 2);
}
