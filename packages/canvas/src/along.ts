/**
 * How a very long frame is gone along as it is shown to someone (present.ts). The whole of it comes
 * first, and is small in the window; then its pictures, a few at a time and as large as the window
 * lets them be, from the left to the right or from the top down.
 *
 * Where it is made up of columns, or a tall one of rows, a step holds whole ones and shows nothing
 * of the others. Where they cannot be told apart the steps overlap, so that each picture is whole in
 * one of them. Only what is longer than a step itself is shown in pieces.
 */

import { type Box, MAX_ZOOM, type Size, type Viewport } from "./geometry.ts";
import type { NodeID } from "./model.ts";

/**
 * A frame is long when one side is this many times the other. The longest pages people make by
 * habit, a phone's screen and a wide film's, are 2.2 and 2.4 times as long: they are one picture.
 */
const LONG = 3;
/**
 * And when it is at least so many times larger once it fills the window's other side: whole, it
 * leaves half the window empty or more. So a wide frame in a wide window is one picture as well.
 */
const LARGER = 2;
/** A step may be so much smaller than fills the window from side to side, to hold more. */
const SMALLER = 0.8;
/** Room beside what a step shows, as a share of the window's shorter side. */
const ROOM = 0.04;
/** A thing that is longer than most, up to this many times, sets the size for all of them. */
const UNLIKE = 2;
/** What stands together is one thing where the longest of it is so much of its length. */
const AS_ONE = 0.75;
/** What two steps share of a thing that is longer than both, so that the eye finds its place. */
const SHARED = 0.1;
/** With less of a step to go it would hardly move. */
const LEAST_WAY = 0.25;
/** Things this near to each other, in the board's px, touch and do not overlap. */
const HAIR = 1;

/** A thing in a long frame. */
export interface Standing {
  id: NodeID;
  box: Box;
  /** `other`: words and frames, which hold no pictures together; a `line` is never in the way. */
  kind: "picture" | "other" | "line";
}

export interface Step {
  view: Viewport;
  /** What of the frame's things is seen there. The others are left out, also at the window's edge. */
  things: readonly NodeID[];
  /** What it is of the frame: a closer look stays in here. */
  box: Box;
}

export interface Walk {
  /** From the top down, not from the left to the right. */
  down: boolean;
  steps: readonly Step[];
}

/** A stretch of the frame's length. */
interface Span {
  a: number;
  b: number;
}
interface Held extends Span {
  id: NodeID;
  kind: Standing["kind"];
}
interface Block extends Span {
  holds: readonly Held[];
  /** One thing, or several that stand over each other, and what is said of them. */
  one: boolean;
}

/** The shape of a frame alone: whether it may be a long one, in some window. */
export const isLong = ({ w, h }: Size): boolean => Math.max(w, h) >= Math.min(w, h) * LONG;

/** The steps along a frame in a window of this size; null where it is shown whole and no more. */
export function walkAlong(frame: Box, things: readonly Standing[], size: Size): Walk | null {
  if (!isLong(frame)) return null;
  const down = frame.h > frame.w;
  const [length, across] = down ? [frame.h, frame.w] : [frame.w, frame.h];
  const [long, short] = down ? [size.h, size.w] : [size.w, size.h];
  const near = Math.min(short / Math.max(across, 1), MAX_ZOOM);
  if (near < (long / length) * LARGER) return null;

  const all = things.map(({ id, kind, box }): Held => {
    const [a, l] = down ? [box.y, box.h] : [box.x, box.w];
    return { id, kind, a, b: a + l };
  });
  const standing = all.filter((t) => t.kind !== "line");
  if (standing.length === 0) return null;
  const room = long - 2 * Math.round(Math.min(size.w, size.h) * ROOM);
  /** As much as fits where the frame fills the window from side to side. */
  const least = room / near;
  /** More than this at once is hardly larger than the whole. */
  const most = length / LARGER;
  const blocks = withTheirWords(blocksOf(standing, least), most);
  const single = blocks.flatMap((b) => (b.one ? [lengthOf(b)] : [])).sort((p, q) => p - q);
  const usual = (single[single.length >> 1] ?? 0) * UNLIKE;
  const limit = Math.max(least, ...single.filter((l) => l <= Math.min(most, usual)));
  const held = Math.max(limit, Math.min(most, least / SMALLER));

  const spans: Span[] = [];
  let run: Block[] = [];
  const settle = () => {
    spans.push(...evenly(run, held));
    run = [];
  };
  for (const block of blocks) {
    if (lengthOf(block) <= held) run.push(block);
    else {
      settle();
      spans.push(...(block.one && lengthOf(block) <= most ? [block] : pieces(block, limit)));
    }
  }
  settle();

  // All at one size, so that it is gone along and not in and out. One that is longer than the rest
  // is seen from as far as it needs.
  const longest = Math.max(1, ...spans.map(lengthOf).filter((l) => l <= held + HAIR));
  const zoom = Math.min(near, room / longest);
  const steps = spans.map((span): Step => {
    const { a, b } = span;
    const at = Math.min(zoom, room / Math.max(b - a, 1));
    const middle = (a + b) / 2;
    const [x, y] = down ? [frame.x + frame.w / 2, middle] : [middle, frame.y + frame.h / 2];
    return {
      view: { zoom: at, x: size.w / 2 - x * at, y: size.h / 2 - y * at },
      things: seenIn(span, all, standing),
      box: down
        ? { x: frame.x, y: a, w: frame.w, h: b - a }
        : { x: a, y: frame.y, w: b - a, h: frame.h },
    };
  });
  return { down, steps };
}

const lengthOf = (s: Span): number => s.b - s.a;

/** What overlaps along the frame, as one. */
function merged(held: readonly Held[]): Block[] {
  const out: { a: number; b: number; holds: Held[] }[] = [];
  for (const t of [...held].sort((p, q) => p.a - q.a || p.b - q.b)) {
    const last = out.at(-1);
    if (last && t.a < last.b - HAIR) {
      last.holds.push(t);
      last.b = Math.max(last.b, t.b);
    } else out.push({ a: t.a, b: t.b, holds: [t] });
  }
  return out.map((o) => ({
    ...o,
    one: Math.max(...o.holds.map(lengthOf)) >= lengthOf(o) * AS_ONE,
  }));
}

/**
 * The columns of a wide frame, the rows of a tall one. Words that run on over several pictures, a
 * heading or a rule, do not make one of them. Where such words begin before the first picture, or
 * end after the last, that is a place of its own.
 */
function blocksOf(standing: readonly Held[], fits: number): Block[] {
  return merged(standing).flatMap((block) => {
    if (lengthOf(block) <= fits) return [block];
    const pictures = merged(block.holds.filter((t) => t.kind === "picture"));
    const [first, last] = [pictures[0], pictures.at(-1)];
    if (!first || !last || pictures.length === 1) return [block];
    const words = block.holds.filter((t) => t.kind === "other");
    const end = (a: number, b: number): Block[] =>
      b - a > HAIR ? [{ a, b, holds: words, one: true }] : [];
    return [...end(block.a, first.a), ...pictures, ...end(last.b, block.b)];
  });
}

/** What is said of a picture, over or under it, or beside it, goes with the one it is nearest to. */
function withTheirWords(blocks: readonly Block[], most: number): Block[] {
  const out = [...blocks];
  const pictured = (b: Block) => b.holds.some((t) => t.kind === "picture");
  for (;;) {
    let best: { i: number; gap: number } | null = null;
    for (let i = 1; i < out.length; i++) {
      const [p, q] = [out[i - 1], out[i]] as [Block, Block];
      if (pictured(p) && pictured(q)) continue;
      const gap = q.a - p.b;
      // Short beside what it is said of: a page of words is read by itself.
      const [words, other] =
        pictured(p) || (!pictured(q) && lengthOf(p) > lengthOf(q)) ? [q, p] : [p, q];
      if (lengthOf(words) + gap > lengthOf(other) || q.b - p.a > most) continue;
      if (!best || gap < best.gap) best = { i, gap };
    }
    if (!best) return out;
    const [p, q] = [out[best.i - 1], out[best.i]] as [Block, Block];
    out.splice(best.i - 1, 2, {
      a: p.a,
      b: q.b,
      holds: [...p.holds, ...q.holds],
      one: p.one && q.one,
    });
  }
}

/** As few steps as hold these blocks, each with about as much in it as the others. */
function evenly(run: readonly Block[], limit: number): Span[] {
  const fill = (most: number): Span[] => {
    const out: Span[] = [];
    for (const { a, b } of run) {
      const last = out.at(-1);
      if (last && b - last.a <= most) last.b = b;
      else out.push({ a, b });
    }
    return out;
  };
  let best = fill(limit);
  const few = best.length;
  let [low, high] = [Math.max(0, ...run.map(lengthOf)), limit];
  for (let i = 0; i < 24 && high - low > HAIR; i++) {
    const most = (low + high) / 2;
    const tried = fill(most);
    if (tried.length > few) low = most;
    else [high, best] = [most, tried];
  }
  return best;
}

/** What cannot be told apart: steps over it, each picture that fits in one whole in one of them. */
function pieces(block: Block, limit: number): Span[] {
  const fits = block.holds.filter((t) => t.kind === "picture" && lengthOf(t) <= limit);
  const onward = limit * (1 - SHARED);
  if (fits.length === 0) {
    const ways = Math.ceil((lengthOf(block) - limit) / onward);
    const way = (lengthOf(block) - limit) / ways;
    return Array.from({ length: ways + 1 }, (_, i) => {
      const a = block.a + i * way;
      return { a, b: a + limit };
    });
  }
  const out: Span[] = [];
  let a = block.a;
  while (a + limit < block.b - HAIR) {
    const [from, b] = [a, a + limit];
    out.push({ a, b });
    // On to the first that was not whole yet, unless most of it was seen.
    const next = fits
      .filter((t) => t.b > b + HAIR && t.a - from >= limit * LEAST_WAY)
      .map((t) => t.a);
    a = Math.min(a + onward, ...next);
  }
  out.push({ a: Math.max(block.a, block.b - limit), b: block.b });
  return out;
}

/**
 * What is seen in a stretch: all that reaches into it. A line is seen wherever it comes from what
 * stands there: an arrow to the next step leads on to it.
 */
function seenIn({ a, b }: Span, all: readonly Held[], standing: readonly Held[]): NodeID[] {
  const before = Math.max(-Infinity, ...standing.filter((t) => t.b <= a + HAIR).map((t) => t.b));
  const after = Math.min(Infinity, ...standing.filter((t) => t.a >= b - HAIR).map((t) => t.a));
  return all.flatMap((t) => {
    const [from, to] = t.kind === "line" ? [before, after] : [a, b];
    return t.b > from + HAIR && t.a < to - HAIR ? [t.id] : [];
  });
}
