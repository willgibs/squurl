/** A board as pages to hand to someone: what Present shows at each of its frames, in its order. */

import { containsBox } from "./geometry.ts";
import type { BoardDoc, BoardNode, Box, NodeID } from "./model.ts";
import { stopsOf } from "./stops.ts";

export interface BoardPageOf {
  /** The frame it shows; null for a board without frames, all of which is one page. */
  frame: BoardNode | null;
  /** The part of the board it is; null with `frame`: its things and some room around them. */
  box: Box | null;
  /**
   * What is on it, in paint order and with `z` by it. None is in the frame any more, which itself is
   * not among them: it is the page.
   */
  nodes: readonly BoardNode[];
}

export interface BoardPages {
  pages: readonly BoardPageOf[];
  /** How many things are on none of them: those outside every frame. */
  outside: number;
}

/**
 * The pages of a board, by the stops Present makes (`stopsOf`). A frame that lies in another one is
 * seen on that one's page and has its own after it. A frame with nothing in it has none.
 */
export function pagesOf(doc: BoardDoc, boxOf: (n: BoardNode) => Box): BoardPages {
  const { by, stops } = stopsOf(doc, boxOf);
  const all = [...doc.nodes.values()];
  /** These, as they are painted among all others. */
  const painted = (shown: ReadonlySet<NodeID>): BoardNode[] =>
    doc.paint.flatMap((id, z) => {
      const n = shown.has(id) && doc.get(id);
      if (!n) return [];
      const { frameId: _, ...free } = n;
      return [{ ...free, z }];
    });
  if (all.length === 0) return { pages: [], outside: 0 };
  if (by === "items") {
    return { pages: [{ frame: null, box: null, nodes: painted(new Set(doc.paint)) }], outside: 0 };
  }
  const seen = new Set<NodeID>();
  const pages = stops.flatMap((stop): BoardPageOf[] => {
    const frame = stop.id && doc.get(stop.id);
    if (!frame) return [];
    const within = all.filter((n) => n.frame && n !== frame && containsBox(stop.box, n));
    for (const id of stop.things) seen.add(id);
    const shown = new Set([...stop.things, ...within.map((n) => n.id)]);
    return [{ frame, box: stop.box, nodes: painted(shown) }];
  });
  // The place of an item that was deleted shows nothing that could be missed.
  const missed = all.filter((n) => !n.frame && !seen.has(n.id) && (!n.item || doc.itemOf(n)));
  return { pages, outside: missed.length };
}
