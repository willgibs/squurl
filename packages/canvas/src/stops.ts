/** What a board is shown by, one after another: its frames, or without any its pictures. */

import { readingOrder } from "@squurl/api/board-layout";
import { center, containsBox, containsPoint, intersects, union } from "./geometry.ts";
import { type BoardDoc, type BoardNode, type Box, type NodeID, nameOf } from "./model.ts";
import { drawnBox } from "./nodes.ts";

export interface Stop {
  /** The frame or the picture; null for the whole board. */
  id: NodeID | null;
  kind: "frame" | "item" | "board";
  box: Box;
  /** What is seen there, frames left out, as it is read. */
  things: readonly NodeID[];
}

export type StopsBy = "frames" | "items";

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
  o: { keep?: NodeID | null; by?: StopsBy } = {},
): { by: StopsBy; stops: Stop[] } {
  const all = [...doc.nodes.values()];
  const things = all.filter((n) => !n.frame);
  const frames = all.filter((n) => n.frame);
  const inRows = <T>(list: readonly T[], box: (t: T) => Box): T[] =>
    readingOrder("rows", list.map(box)).map((i) => list[i] as T);
  const read = inRows(things, boxOf);
  const seenIn = (box: Box) => read.filter((n) => intersects(drawnBox(n), box)).map((n) => n.id);

  const framed = (): Stop[] => {
    const stops = frames.flatMap((n): Stop[] => {
      const seen = seenIn(n);
      if (seen.length === 0 && n.id !== o.keep) return [];
      return [{ id: n.id, kind: "frame", box: { x: n.x, y: n.y, w: n.w, h: n.h }, things: seen }];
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
    const one = (n: BoardNode): Stop => {
      const box = boxOf(n);
      return { id: n.id, kind: "item", box, things: seenIn(box) };
    };
    const [only] = items;
    if (only && all.length === 1) return [one(only)];
    const box = union(things.map((n) => (n.arrow ? drawnBox(n) : boxOf(n))));
    if (!box) return [];
    return [{ id: null, kind: "board", box, things: read.map((n) => n.id) }, ...items.map(one)];
  };

  const ways = o.by === "items" ? (["items", "frames"] as const) : (["frames", "items"] as const);
  for (const by of ways) {
    const stops = by === "frames" ? framed() : each();
    if (stops.length > 0) return { by, stops };
  }
  return { by: "items", stops: [] };
}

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
