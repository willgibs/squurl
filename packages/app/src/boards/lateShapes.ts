// Things that were put on a board before anybody knew their size: a PDF, a video, whatever the core
// had only saved so far. They stand in the usual shape, and get their own once the size comes.
import { arriving, sizeOf } from "@squurl/api/board-layout";
import type { ActivityID, BoardItem, BoardNode, ItemID, NodeID } from "@squurl/api/types";
import type { BoardDoc, Box } from "@squurl/canvas";
import { MEASURED } from "./measured.ts";

interface Late {
  /** As it was put down. */
  was: BoardNode;
  /** What put it there, once the core has said so. */
  gesture?: ActivityID;
  /** Its size has come. */
  known?: true;
}

export class LateShapes {
  readonly #things = new Map<NodeID, Late>();

  /** The person did something: what is new on the board since `from` was put there just now. */
  changed(from: BoardDoc, doc: BoardDoc): void {
    if (doc.nodes.size <= from.nodes.size) return;
    for (const [id, node] of doc.nodes) {
      const itemId = from.nodes.has(id) ? undefined : node.item?.itemId;
      const item = itemId && doc.items.get(itemId);
      if (item && item.width === 0 && MEASURED.has(item.kind)) this.#things.set(id, { was: node });
    }
  }

  /** A gesture is on the board as this activity, with these things in it. */
  done(ids: readonly NodeID[], activity: ActivityID): void {
    for (const id of ids) {
      const thing = this.#things.get(id);
      if (thing) thing.gesture ??= activity;
    }
  }

  /** The gesture that put a thing there. */
  gestureOf(id: NodeID): ActivityID | undefined {
    return this.#things.get(id)?.gesture;
  }

  /**
   * The things whose size has come with these items, each with its own shape around the same middle and
   * as large as it was. Once, and only for one that stands as it was put down.
   */
  came(ids: ReadonlySet<ItemID>, doc: BoardDoc): { id: NodeID; box: Box }[] {
    const out: { id: NodeID; box: Box }[] = [];
    for (const [id, thing] of this.#things) {
      const { was } = thing;
      const itemId = thing.known ? undefined : was.item?.itemId;
      const item = itemId && ids.has(itemId) ? doc.items.get(itemId) : undefined;
      if (!item || item.width === 0 || item.height === 0) continue;
      thing.known = true;
      const now = doc.get(id);
      if (!now || !stands(now, was)) continue;
      const box = shaped(was, item);
      if (box.w !== was.w || box.h !== was.h) out.push({ id, box });
    }
    return out;
  }
}

/** Its place in the order of things may have changed around it. */
const stands = (now: BoardNode, was: BoardNode): boolean =>
  now.x === was.x &&
  now.y === was.y &&
  now.w === was.w &&
  now.h === was.h &&
  now.frameId === was.frameId &&
  now.item?.itemId === was.item?.itemId &&
  now.item?.crop === was.item?.crop;

function shaped({ x, y, w, h }: Box, item: BoardItem): Box {
  const { ratio } = arriving(item.kind, item.width, item.height);
  const own = sizeOf({ ratio, area: w * h });
  return {
    ...own,
    x: Math.round(x + (w - own.w) / 2),
    y: Math.round(y + (h - own.h) / 2),
  };
}
