/**
 * Where a hand expects a thing to stop: in line with another's edge or middle, as far from its
 * neighbor as the things around it are from theirs, in the middle of a space.
 *
 * Edges meet edges and middles meet middles, never one the other, so that a guide always says
 * something true to look at. What is nearest wins.
 */

import { BOARD_GAP_DEFAULT } from "@squurl/api/board-layout";
import { containsPoint, edgesOf, type Handle, resized } from "./geometry.ts";
import type { Box } from "./model.ts";

export type Axis = "x" | "y";
/** Which of a moving box's edges may be brought to something. */
export type Moving = "start" | "middle" | "end";

export interface SnapTarget extends Box {
  frame?: boolean;
}

/** Things in line: a line across `axis` at `at`, from the first to the last of them. */
export interface AlignLine {
  axis: Axis;
  at: number;
  from: number;
  to: number;
}
/** One of several equal spaces: from one thing's edge to the next along `axis`, drawn at `at`. */
export interface GapMark {
  axis: Axis;
  from: number;
  to: number;
  at: number;
}
export interface Snapped {
  dx: number;
  dy: number;
  lines: AlignLine[];
  gaps: GapMark[];
}

export const NO_SNAP: Snapped = { dx: 0, dy: 0, lines: [], gaps: [] };

/** A box along one axis (`a` to `b`) and across it (`c` to `d`). */
interface Span {
  a: number;
  b: number;
  c: number;
  d: number;
  frame: boolean;
}

const EXACT = 0.011;

const spanOf = (b: SnapTarget, axis: Axis): Span =>
  axis === "x"
    ? { a: b.x, b: b.x + b.w, c: b.y, d: b.y + b.h, frame: b.frame ?? false }
    : { a: b.y, b: b.y + b.h, c: b.x, d: b.x + b.w, frame: b.frame ?? false };

const shares = (p: Span, q: Span) => Math.min(p.d, q.d) - Math.max(p.c, q.c) > EXACT;

/** The spaces between things that stand beside each other, first to last. */
function spaces(row: readonly Span[]): { from: Span; to: Span; gap: number }[] {
  const out: { from: Span; to: Span; gap: number }[] = [];
  const sorted = [...row].sort((p, q) => p.a - q.a);
  for (const [i, from] of sorted.entries()) {
    // The first one past this one's end that stands beside it, with nothing between them.
    const to = sorted.slice(i + 1).find((q) => shares(from, q));
    if (to && to.a - from.b > EXACT) out.push({ from, to, gap: to.a - from.b });
  }
  return out;
}

export class Snapper {
  readonly #targets: readonly SnapTarget[];
  /** The space most things here keep; what a tidy board keeps when they keep none. */
  readonly usual: number;

  constructor(targets: readonly SnapTarget[]) {
    this.#targets = targets;
    const times = new Map<number, number>();
    for (const axis of ["x", "y"] as const) {
      const spans = targets.filter((t) => !t.frame).map((t) => spanOf(t, axis));
      for (const { gap } of spaces(spans)) {
        const g = Math.round(gap * 2) / 2;
        if (g <= 200) times.set(g, (times.get(g) ?? 0) + 1);
      }
    }
    const [most] = [...times].sort((p, q) => q[1] - p[1] || p[0] - q[0]);
    this.usual = most && most[1] > 1 ? most[0] : BOARD_GAP_DEFAULT;
  }

  /** How to correct a box, with stops at most `within` away (the board's px). */
  snap(box: Box, within: number, moving: Partial<Record<Axis, readonly Moving[]>>): Snapped {
    const x = moving.x ? this.#along("x", box, within, moving.x) : 0;
    const y = moving.y ? this.#along("y", { ...box, x: box.x + (x ?? 0) }, within, moving.y) : 0;
    if (x === null && y === null) return NO_SNAP;
    const [dx, dy] = [x ?? 0, y ?? 0];
    const at = { ...box, x: box.x + dx, y: box.y + dy };
    const out: Snapped = { dx, dy, lines: [], gaps: [] };
    if (moving.x && x !== null) this.#say("x", at, moving.x, out);
    if (moving.y && y !== null) this.#say("y", at, moving.y, out);
    return out;
  }

  #row(axis: Axis, box: Box, me: Span): { row: Span[]; around: Span | undefined } {
    const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const row: Span[] = [];
    let around: Span | undefined;
    for (const t of this.#targets) {
      const s = spanOf(t, axis);
      if (t.frame && containsPoint(t, middle)) around = s;
      else if (shares(me, s)) row.push(s);
    }
    return { row, around };
  }

  /** The nearest thing on each side, by middles. */
  #neighbors(row: readonly Span[], me: Span): [Span | undefined, Span | undefined] {
    const middle = (me.a + me.b) / 2;
    let before: Span | undefined;
    let after: Span | undefined;
    for (const s of row) {
      if ((s.a + s.b) / 2 < middle) {
        if (!before || s.b > before.b) before = s;
      } else if (!after || s.a < after.a) after = s;
    }
    return [before, after];
  }

  /** The correction along one axis, or null when nothing is near enough. */
  #along(axis: Axis, box: Box, within: number, moving: readonly Moving[]): number | null {
    const me = spanOf(box, axis);
    const [start, middle, end] = [
      moving.includes("start"),
      moving.includes("middle"),
      moving.includes("end"),
    ];
    let best: number | null = null;
    let least = Number.POSITIVE_INFINITY;
    // Between two stops as near, an edge wins over a space and a space over a middle.
    const offer = (d: number, handicap: number) => {
      const cost = Math.abs(d) + handicap * within;
      if (Math.abs(d) > within || cost >= least) return;
      best = d;
      least = cost;
    };
    for (const t of this.#targets) {
      const s = spanOf(t, axis);
      if (start) {
        offer(s.a - me.a, 0);
        offer(s.b - me.a, 0.1);
      }
      if (end) {
        offer(s.b - me.b, 0);
        offer(s.a - me.b, 0.1);
      }
      if (middle) offer((s.a + s.b - me.a - me.b) / 2, 0.2);
    }
    const { row, around } = this.#row(axis, box, me);
    const [before, after] = this.#neighbors(row, me);
    const known = new Set([this.usual, ...spaces(row).map((s) => s.gap)]);
    for (const gap of known) {
      if (before && start) offer(before.b + gap - me.a, 0.1);
      if (after && end) offer(after.a - gap - me.b, 0.1);
    }
    if (before && after && middle) offer((before.b + after.a - me.a - me.b) / 2, 0.1);
    if (around && start) offer(around.a + this.usual - me.a, 0.1);
    if (around && end) offer(around.b - this.usual - me.b, 0.1);
    return best;
  }

  /** What is true of a box where it now is, to draw. */
  #say(axis: Axis, box: Box, moving: readonly Moving[], out: Snapped): void {
    const me = spanOf(box, axis);
    const lines = new Map<number, AlignLine>();
    const line = (at: number, s: Span) => {
      const key = Math.round(at * 10);
      const had = lines.get(key) ?? { axis, at, from: me.c, to: me.d };
      had.from = Math.min(had.from, s.c);
      had.to = Math.max(had.to, s.d);
      lines.set(key, had);
    };
    const is = (p: number, q: number) => Math.abs(p - q) <= EXACT;
    for (const t of this.#targets) {
      const s = spanOf(t, axis);
      const edges: number[] = [];
      if (moving.includes("start")) edges.push(me.a);
      if (moving.includes("end")) edges.push(me.b);
      let met = false;
      for (const at of edges) {
        if (!is(at, s.a) && !is(at, s.b)) continue;
        line(at, s);
        met = true;
      }
      const middle = (me.a + me.b) / 2;
      if (!met && moving.includes("middle") && is(middle, (s.a + s.b) / 2)) line(middle, s);
    }
    out.lines.push(...lines.values());

    const { row, around } = this.#row(axis, box, me);
    const [before, after] = this.#neighbors(row, me);
    const mark = (p: Span, q: Span) => {
      const at = (Math.max(p.c, q.c) + Math.min(p.d, q.d)) / 2;
      out.gaps.push({ axis, from: p.b, to: q.a, at });
    };
    const left = before && moving.includes("start") ? me.a - before.b : -1;
    const right = after && moving.includes("end") ? after.a - me.b : -1;
    const said = spaces(row);
    // On from the thing itself, for as long as the spaces stay the same: a space like it at the
    // far end of the board says nothing about where this one stands.
    const run = (gap: number, from: Span, dir: -1 | 1): [Span, Span][] => {
      const out: [Span, Span][] = [];
      for (let at: Span | undefined = from; at && out.length < 4; ) {
        const next = said.find((s) => (dir === 1 ? s.from : s.to) === at && is(s.gap, gap));
        if (next) out.push([next.from, next.to]);
        at = next && (dir === 1 ? next.to : next.from);
      }
      return out;
    };
    const show = (gap: number, other: number, own: [Span, Span], past: Span, dir: -1 | 1) => {
      if (gap <= EXACT) return;
      const more = run(gap, past, dir);
      if (more.length === 0 && !is(gap, other) && !is(gap, this.usual)) return;
      mark(...own);
      for (const pair of more) mark(...pair);
    };
    if (before) show(left, right, [before, me], before, -1);
    if (after) show(right, left, [me, after], after, 1);
    if (!around) return;
    const cross = (me.c + me.d) / 2;
    if (moving.includes("start") && is(me.a - around.a, this.usual)) {
      out.gaps.push({ axis, from: around.a, to: me.a, at: cross });
    }
    if (moving.includes("end") && is(around.b - me.b, this.usual)) {
      out.gaps.push({ axis, from: me.b, to: around.b, at: cross });
    }
  }
}

/** A resize with its moving edges brought to a stop; the ratio, when there is one, is kept. */
export function snappedResize(
  start: Box,
  handle: Handle,
  dx: number,
  dy: number,
  opts: { ratio?: number | undefined; fromCenter?: boolean },
  snapper: Snapper,
  within: number,
): { box: Box; snap: Snapped } {
  const box = resized(start, handle, dx, dy, opts);
  const e = edgesOf(handle);
  const of = (edge: -1 | 0 | 1): Moving[] | undefined =>
    edge === 0 ? undefined : [edge === -1 ? "start" : "end"];
  const [mx, my] = [of(e.x), of(e.y)];
  const moving = { ...(mx ? { x: mx } : {}), ...(my ? { y: my } : {}) };
  const s = snapper.snap(box, within, moving);
  if (s.dx === 0 && s.dy === 0) return { box, snap: s };
  const k = opts.fromCenter ? 2 : 1;
  if (!opts.ratio) {
    return { box: resized(start, handle, dx + s.dx, dy + s.dy, opts), snap: s };
  }
  // One edge comes to its stop and the other follows the shape.
  const byX = s.dx !== 0 && (s.dy === 0 || Math.abs(s.dx) <= Math.abs(s.dy));
  const w = byX ? box.w + s.dx * e.x * k : (box.h + s.dy * e.y * k) * opts.ratio;
  const h = w / opts.ratio;
  const to = resized(start, handle, ((w - start.w) * e.x) / k, ((h - start.h) * e.y) / k, opts);
  // What is said is only what is still true of the box that came out.
  const said = snapper.snap(to, EXACT, moving);
  return { box: to, snap: said };
}
