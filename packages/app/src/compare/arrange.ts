// Where two to four pictures stand to be compared: as large as the room lets them, in the order they
// were given. Pure functions, no DOM.
//
// A row whose pictures are all as high, or a column whose pictures are all as wide, is the calmest to
// look at, so every way of cutting the room into rows and columns is tried like that. Shapes that are
// far apart (a banner beside a poster) leave one of them tiny there: then each gets as much of the
// row as it can use, and their edges no longer line up.
import type { Rect } from "../shell/zoom.ts";

export interface Shape {
  readonly w: number;
  readonly h: number;
  /** The widest it is drawn: a small picture is not blown up without end. */
  readonly most?: number | undefined;
}

export interface Place {
  /** Where all of the picture stands. */
  readonly at: Rect;
  /** Its part of the stage, which it fills as it is zoomed. */
  readonly pane: Rect;
}

export interface Gaps {
  /** Between two beside each other. */
  readonly x: number;
  /** Between two over each other, where a name has to fit. */
  readonly y: number;
}

type Way = "row" | "column";
/** The room cut into rows and columns; a number is a picture's place in the list. */
type Tree = number | { readonly way: Way; readonly kids: readonly Tree[] };
/** A tree whose pictures have their places. */
type Laid =
  | { readonly leaf: number; readonly at: Rect }
  | { readonly way: Way; readonly kids: readonly Laid[]; readonly at: Rect };

/** Edges that line up are kept although others would be larger by so much. */
const EDGES_COUNT = 1.3;
/** Rows are read in the order the pictures were given in, and columns are not: worth so much. */
const ROWS_COUNT = 1.1;

const across = (way: Way): Way => (way === "row" ? "column" : "row");

/** Every way to cut `n` pictures, from the `from`th on, first `way` and then across it. */
function treesOf(from: number, n: number, way: Way): Tree[] {
  if (n === 1) return [from];
  const out: Tree[] = [];
  const split = (at: number, left: number, kids: Tree[]): void => {
    if (left === 0) {
      if (kids.length > 1) out.push({ way, kids });
      return;
    }
    for (let k = Math.min(left, n - 1); k > 0; k--)
      for (const kid of treesOf(at, k, across(way))) split(at + k, left - k, [...kids, kid]);
  };
  split(from, n, []);
  return out;
}

/** The width of a tree that is `h` high, as `a * h + b`: the gaps in it do not grow with it. */
function widthOf(tree: Tree, shapes: readonly Shape[], gaps: Gaps): { a: number; b: number } {
  if (typeof tree === "number") {
    const s = shapes[tree] as Shape;
    return { a: s.w / s.h, b: 0 };
  }
  const kids = tree.kids.map((kid) => widthOf(kid, shapes, gaps));
  const between = tree.kids.length - 1;
  if (tree.way === "row") {
    const sum = (of: (k: { a: number; b: number }) => number) =>
      kids.reduce((n, kid) => n + of(kid), 0);
    return { a: sum((k) => k.a), b: sum((k) => k.b) + gaps.x * between };
  }
  const a = 1 / kids.reduce((n, k) => n + 1 / k.a, 0);
  return { a, b: a * (kids.reduce((n, k) => n + k.b / k.a, 0) - gaps.y * between) };
}

/** Every row as high and every column as wide as itself, in `at`. */
function justified(tree: Tree, at: Rect, shapes: readonly Shape[], gaps: Gaps): Laid {
  if (typeof tree === "number") return { leaf: tree, at };
  let { x, y } = at;
  const kids = tree.kids.map((kid) => {
    const { a, b } = widthOf(kid, shapes, gaps);
    const [w, h] = tree.way === "row" ? [a * at.h + b, at.h] : [at.w, (at.w - b) / a];
    const laid = justified(kid, { x, y, w, h }, shapes, gaps);
    if (tree.way === "row") x += w + gaps.x;
    else y += h + gaps.y;
    return laid;
  });
  return { way: tree.way, kids, at };
}

/** `lengths` in all, no longer than each can use, and otherwise as even as they can be. */
function shared(most: readonly number[], length: number): number[] {
  const out = most.map(() => 0);
  let open = most.map((_, i) => i);
  let left = length;
  while (open.length > 0) {
    const each = left / open.length;
    const full = open.filter((i) => (most[i] as number) <= each);
    if (full.length === 0) {
      for (const i of open) out[i] = each;
      break;
    }
    for (const i of full) {
      out[i] = most[i] as number;
      left -= out[i] as number;
    }
    open = open.filter((i) => !full.includes(i));
  }
  return out;
}

/** One row or column whose pictures each take what they can use of it, in the middle of `room`. */
function strip(
  from: number,
  n: number,
  way: Way,
  room: Rect,
  shapes: readonly Shape[],
  gaps: Gaps,
): Laid {
  const ids = Array.from({ length: n }, (_, i) => from + i);
  const row = way === "row";
  const gap = row ? gaps.x : gaps.y;
  const cross = row ? room.h : room.w;
  const long = (i: number) => {
    const s = shapes[i] as Shape;
    const wide = Math.min(row ? (cross * s.w) / s.h : cross, s.most ?? Number.POSITIVE_INFINITY);
    return row ? wide : (wide * s.h) / s.w;
  };
  const lengths = shared(ids.map(long), Math.max(n, (row ? room.w : room.h) - gap * (n - 1)));
  const all = lengths.reduce((a, b) => a + b, gap * (n - 1));
  let at = (row ? room.x : room.y) + ((row ? room.w : room.h) - all) / 2;
  const kids = ids.map((i, k): Laid => {
    const s = shapes[i] as Shape;
    const main = lengths[k] as number;
    const side = row ? (main * s.h) / s.w : (main * s.w) / s.h;
    const off = (row ? room.y : room.x) + (cross - side) / 2;
    const place = row ? { x: at, y: off, w: main, h: side } : { x: off, y: at, w: side, h: main };
    at += main + gap;
    return { leaf: i, at: place };
  });
  return { way, kids, at: room };
}

/** How the room is shared between two strips that stand across `way`. */
const SHARES = Array.from({ length: 13 }, (_, i) => 0.2 + i * 0.05);

/** Strips, and two of them beside or over each other, with the room between them shared out. */
function* uneven(shapes: readonly Shape[], room: Rect, gaps: Gaps): Generator<Laid> {
  const n = shapes.length;
  for (const way of ["row", "column"] as const) {
    yield strip(0, n, way, room, shapes, gaps);
    const row = way === "row";
    for (let k = n > 2 ? 1 : n; k < n; k++) {
      for (const share of SHARES) {
        const free = row ? room.w - gaps.x : room.h - gaps.y;
        const [a, b] = [free * share, free * (1 - share)];
        const one = row ? { ...room, w: a } : { ...room, h: a };
        const two = row
          ? { ...room, x: room.x + a + gaps.x, w: b }
          : { ...room, y: room.y + a + gaps.y, h: b };
        yield {
          way,
          at: room,
          kids: [
            strip(0, k, across(way), one, shapes, gaps),
            strip(k, n - k, across(way), two, shapes, gaps),
          ],
        };
      }
    }
  }
}

function leavesOf(laid: Laid): { leaf: number; at: Rect }[] {
  return "leaf" in laid ? [laid] : laid.kids.flatMap(leavesOf);
}

/** How large the pictures are together: the harmonic mean, which goes by the small ones. One that is
 * hard to see is no use beside another that is larger still. */
function sizeOf(laid: Laid): number {
  const all = leavesOf(laid);
  return all.length / all.reduce((n, { at }) => n + 1 / Math.max(1e-6, at.w * at.h), 0);
}

/** What of a tree is drawn, its rooms left out. */
function drawnOf(laid: Laid): Rect {
  const all = leavesOf(laid).map((l) => l.at);
  const x = Math.min(...all.map((r) => r.x));
  const y = Math.min(...all.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...all.map((r) => r.x + r.w)) - x,
    h: Math.max(...all.map((r) => r.y + r.h)) - y,
  };
}

/** Half the line of ground that is left between two that are zoomed. */
const BORDER = 3;

/** The stage shared out between them, each border in the middle of the gap it stands in. */
function panesOf(laid: Laid, pane: Rect, out: Rect[]): void {
  if ("leaf" in laid) {
    out[laid.leaf] = pane;
    return;
  }
  const row = laid.way === "row";
  const drawn = laid.kids.map(drawnOf);
  const start = row ? pane.x : pane.y;
  let from = start;
  laid.kids.forEach((kid, i) => {
    const [is, next] = [drawn[i] as Rect, drawn[i + 1]];
    const end = !next
      ? row
        ? pane.x + pane.w
        : pane.y + pane.h
      : row
        ? (is.x + is.w + next.x) / 2
        : (is.y + is.h + next.y) / 2;
    const [a, b] = [from === start ? from : from + BORDER, next ? end - BORDER : end];
    panesOf(kid, row ? { ...pane, x: a, w: b - a } : { ...pane, y: a, h: b - a }, out);
    from = end;
  });
}

const rounded = (r: Rect): Rect => {
  const [x, y] = [Math.round(r.x), Math.round(r.y)];
  return {
    x,
    y,
    w: Math.max(1, Math.round(r.x + r.w) - x),
    h: Math.max(1, Math.round(r.y + r.h) - y),
  };
};

/** Where each of the pictures stands in `room`, and its part of the whole `stage`. */
export function arrange(shapes: readonly Shape[], room: Rect, stage: Rect, gaps: Gaps): Place[] {
  const n = shapes.length;
  if (n === 0) return [];
  let best: Laid | null = null;
  let most = 0;
  const consider = (laid: Laid, counts: number) => {
    const size = sizeOf(laid) * counts;
    if (size > most * (1 + 1e-9)) [best, most] = [laid, size];
  };
  const trees = n === 1 ? [0] : [...treesOf(0, n, "row"), ...treesOf(0, n, "column")];
  for (const tree of trees) {
    const { a, b } = widthOf(tree, shapes, gaps);
    const h = Math.min(room.h, (room.w - b) / a);
    const w = a * h + b;
    if (!(h > 0 && w > 0)) continue;
    const at = { x: room.x + (room.w - w) / 2, y: room.y + (room.h - h) / 2, w, h };
    const laid = justified(tree, at, shapes, gaps);
    const small = leavesOf(laid).some(
      (l) => !(l.at.w > 0 && l.at.h > 0) || l.at.w > (shapes[l.leaf]?.most ?? Infinity) + 0.5,
    );
    const rows = typeof tree !== "number" && tree.way === "column" && tree.kids.length < n;
    if (!small) consider(laid, EDGES_COUNT * (rows ? ROWS_COUNT : 1));
  }
  for (const laid of uneven(shapes, room, gaps)) consider(laid, 1);
  const laid: Laid = best ?? strip(0, n, "row", room, shapes, gaps);
  const panes: Rect[] = [];
  panesOf(laid, stage, panes);
  const out: Place[] = [];
  for (const { leaf, at } of leavesOf(laid))
    out[leaf] = { at: rounded(at), pane: rounded(panes[leaf] as Rect) };
  return out;
}

/** The room of two that lie over each other. */
export interface Laying {
  /** What the two take together: as wide as both, as high as the higher one. */
  readonly all: Rect;
  readonly at: readonly [Rect, Rect];
}

/** Two pictures over each other: at one width, from one top. */
export function overlay(shapes: readonly [Shape, Shape], room: Rect): Laying {
  const tall = Math.max(...shapes.map((s) => s.h / s.w));
  const most = Math.max(...shapes.map((s) => s.most ?? Number.POSITIVE_INFINITY));
  const w = Math.max(1, Math.round(Math.min(room.w, room.h / tall, most)));
  const x = Math.round(room.x + (room.w - w) / 2);
  const h = Math.max(1, Math.round(w * tall));
  const y = Math.round(room.y + (room.h - h) / 2);
  const one = (s: Shape): Rect => ({ x, y, w, h: Math.max(1, Math.round((w * s.h) / s.w)) });
  return { all: { x, y, w, h }, at: [one(shapes[0]), one(shapes[1])] };
}
