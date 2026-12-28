/** What a board is shown by, one after another: its frames, or without any its pictures. */

import { readingOrder } from "@squurl/api/board-layout";
import { isLong, type Standing } from "./along.ts";
import { center, containsBox, containsPoint, inflate, intersects, union } from "./geometry.ts";
import { type BoardDoc, type BoardNode, type Box, canPlay, type NodeID, nameOf } from "./model.ts";
import { drawnBox } from "./nodes.ts";

export interface Stop {
  /** The frame or the picture; null for the whole board. */
  id: NodeID | null;
  kind: "frame" | "item" | "board";
  box: Box;
  /** What is seen there, frames left out, in the order it is read in. */
  things: readonly NodeID[];
  /** What belongs to something else and reaches into its box, or over what plays at its edge. */
  besides: readonly NodeID[];
  /** What of its own runs out over its edge, back to front. */
  over: readonly NodeID[];
  /**
   * Of a very long frame, what stands along it. Not what a frame in it holds: that one is a stop of
   * its own. Absent where that is all there is.
   */
  along?: readonly Standing[];
}

export type StopsBy = "frames" | "items";

/** How much of the free room in a text's box is before its words. */
const ALIGN: Partial<Record<string, number>> = { left: 0, center: 0.5, right: 1 };
/** How far a picture's shadow falls around it. */
const SHADOW = 24;

/** There is something to show: more than frames with nothing in them. */
export function canPresent(doc: BoardDoc): boolean {
  for (const n of doc.nodes.values()) if (!n.frame) return true;
  return false;
}

/**
 * The frames with something in them, as they lie: rows from the top, each from the left, and a
 * frame that lies in another right after that one. On a board without such frames the whole of it,
 * then its items in the same order. `keep` is a frame that stays though it is empty; `by` what the
 * stops were until now, which they stay for as long as there are any.
 */
export function stopsOf(
  doc: BoardDoc,
  boxOf: (n: BoardNode) => Box,
  o: {
    keep?: NodeID | null;
    by?: StopsBy;
    /** How far the words of a text go in its box, which may be much wider (`wordWidths`). */
    wide?: (texts: readonly BoardNode[]) => ReadonlyMap<NodeID, number>;
  } = {},
): { by: StopsBy; stops: Stop[] } {
  const all = [...doc.nodes.values()];
  const things = all.filter((n) => !n.frame);
  const frames = all.filter((n) => n.frame);
  const inRows = <T>(list: readonly T[], box: (t: T) => Box): T[] =>
    readingOrder("rows", list.map(box)).map((i) => list[i] as T);
  const read = inRows(things, boxOf);
  const inFrame = (n: BoardNode, box: Box) =>
    containsPoint(box, center(n.arrow ? drawnBox(n) : boxOf(n)));
  /** What lies there and is not part of it: hidden while it is shown. */
  const besides = (box: Box, own: ReadonlySet<NodeID>, playing: readonly Box[]) =>
    all.flatMap((n) => {
      const reach = n.item ? (union([inflate(n, SHADOW), drawnBox(n)]) as Box) : drawnBox(n);
      if (own.has(n.id) || ![box, ...playing].some((b) => intersects(reach, b))) return [];
      return n.frame && (containsBox(n, box) || containsBox(box, n)) ? [] : [n.id];
    });
  const stop = (n: BoardNode, kind: Stop["kind"], box: Box, seen: readonly BoardNode[]): Stop => {
    const own = seen.map((t) => t.id);
    const outside = seen.filter((t) => !containsBox(box, drawnBox(t)));
    const out = new Set(outside.map((t) => t.id));
    const playing = outside.filter((t) => canPlay(doc.itemOf(t)));
    return {
      id: n.id,
      kind,
      box,
      things: own,
      besides: besides(box, new Set([n.id, ...own]), playing),
      // An item casts a shadow over its own edge.
      over: doc.paint.filter((id) => out.has(id) || (kind === "item" && id === n.id)),
    };
  };

  const standing = (n: BoardNode, box: Box, seen: readonly BoardNode[]): Standing[] | null => {
    const inner = frames.filter((f) => f !== n && containsBox(box, f));
    const own = seen.filter(
      (t) =>
        // The place of an item that was deleted shows nothing.
        (!t.item || doc.itemOf(t)) &&
        !inner.some((f) => (t.frameId && doc.get(t.frameId) ? t.frameId === f.id : inFrame(t, f))),
    );
    const isPicture = (t: BoardNode) => t.item !== undefined || t.color !== undefined;
    const words = !own.some(isPicture);
    if (own.length === 0 || (words && inner.length > 0)) return null;
    const wide = o.wide?.(own.filter((t) => t.text));
    /** Words where they are read, not where there would be room for more. */
    const seenAt = (t: BoardNode): Box => {
      const box = t.text ? boxOf(t) : drawnBox(t);
      if (!t.text) return box;
      const w = Math.min(box.w, wide?.get(t.id) ?? box.w);
      return { ...box, w, x: box.x + (box.w - w) * (ALIGN[t.text.align] ?? 0) };
    };
    return [
      ...own.map((t): Standing => {
        const kind = t.arrow ? "line" : words || isPicture(t) ? "picture" : "other";
        return { id: t.id, box: seenAt(t), kind };
      }),
      ...inner.map((f): Standing => ({ id: f.id, box: f, kind: "other" })),
    ];
  };

  const framed = (): Stop[] => {
    const stops = frames.flatMap((n): Stop[] => {
      const box = { x: n.x, y: n.y, w: n.w, h: n.h };
      // A frame that lies in it is part of it, with what that one holds.
      const holds = new Set(frames.filter((f) => f === n || containsBox(box, f)).map((f) => f.id));
      const seen = read.filter((t) =>
        t.frameId && doc.get(t.frameId) ? holds.has(t.frameId) : inFrame(t, box),
      );
      if (seen.length === 0 && n.id !== o.keep) return [];
      const along = isLong(box) ? standing(n, box, seen) : null;
      return [{ ...stop(n, "frame", box, seen), ...(along && { along }) }];
    });
    const area = ({ box }: Stop) => box.w * box.h;
    // The smallest one it lies in. Of two just alike, the first holds the other.
    const around = (s: Stop, i: number): Stop | undefined =>
      stops
        .filter(
          (p, k) =>
            p !== s &&
            containsBox(p.box, s.box) &&
            (area(p) > area(s) || (area(p) === area(s) && k < i)),
        )
        .sort((a, b) => area(a) - area(b))[0];
    const held = new Map<Stop | undefined, Stop[]>();
    for (const [i, s] of stops.entries()) {
      const p = around(s, i);
      held.set(p, [...(held.get(p) ?? []), s]);
    }
    const walk = (p?: Stop): Stop[] =>
      inRows(held.get(p) ?? [], (s) => s.box).flatMap((s) => [s, ...walk(s)]);
    return walk();
  };
  const each = (): Stop[] => {
    const items = read.filter((n) => doc.itemOf(n));
    // With the words and the colors that are on it. Other pictures over it are not part of it.
    const one = (n: BoardNode): Stop => {
      const over = read.filter((t) => t === n || (!t.item && inFrame(t, boxOf(n))));
      return stop(n, "item", drawnBox(n), over);
    };
    const [only] = items;
    if (only && all.length === 1) return [one(only)];
    const box = union(things.map((n) => (n.text ? boxOf(n) : drawnBox(n))));
    if (!box) return [];
    return [
      { id: null, kind: "board", box, things: read.map((n) => n.id), besides: [], over: [] },
      ...items.map(one),
    ];
  };

  const ways = o.by === "items" ? (["items", "frames"] as const) : (["frames", "items"] as const);
  for (const by of ways) {
    const stops = by === "frames" ? framed() : each();
    if (stops.length > 0) return { by, stops };
  }
  return { by: "items", stops: [] };
}

/**
 * What lies on no frame of a board that is shown by its frames: a note to oneself, a picture that was
 * left over, an arrow from one frame to the next. It is not for whoever is shown the board.
 */
export function looseOn(doc: BoardDoc, stops: readonly Stop[]): ReadonlySet<NodeID> {
  if (!stops.some((s) => s.kind === "frame")) return NOTHING;
  const framed = new Set(stops.flatMap((s) => s.things));
  const loose = [...doc.nodes.values()].filter((n) => !n.frame && !framed.has(n.id));
  return new Set(loose.map((n) => n.id));
}
const NOTHING: ReadonlySet<NodeID> = new Set();

/** The stop a thing is seen at: its own, else the smallest frame its middle is in. */
export function stopOf(stops: readonly Stop[], n: BoardNode): number {
  const own = stops.findIndex((s) => s.id === n.id);
  if (own !== -1) return own;
  const at = center(drawnBox(n));
  const near = stops
    .filter((s) => s.kind === "frame" && (s.id === n.frameId || containsPoint(s.box, at)))
    .sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0];
  return near ? stops.indexOf(near) : -1;
}

/** What a stop is called: null for a frame without a title. */
export function titleOf(
  stop: Stop,
  doc: BoardDoc,
  nameOfItem: (n: BoardNode) => string | undefined,
): string | null {
  const n = stop.id && doc.get(stop.id);
  if (!n) return "Whole board";
  if (n.frame) return n.frame.title.trim() || null;
  return nameOf(n, nameOfItem(n));
}
