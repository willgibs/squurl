// An item of a board on the stage: the focused view steps through the items on the board, in the
// order they are read, and its picture flies from its place there and back to it. The board stays
// where it was underneath.
import { isPage, pageFoot } from "@squurl/api/page-card";
import type { ItemID, NodeID } from "@squurl/api/types";
import type { BoardView } from "@squurl/canvas";
import { type MorphHost, pictureOnPage } from "../grid/index.ts";
import type { Way } from "../shell/useStage.ts";
import type { BoardSession } from "./session.ts";

/** `start` is the place that was opened, of an item that may stand on the board more than once. */
export function throughBoard(session: BoardSession, view: BoardView, start: NodeID): Way {
  const { engine, records } = session;
  const opened = engine.doc.get(start)?.item?.itemId;
  const nodeOf = (id: ItemID): NodeID | undefined =>
    id === opened && engine.doc.nodes.has(start)
      ? start
      : session.items().find((x) => x.id === id)?.node;

  const places: MorphHost<ItemID> = {
    // A cropped picture has no whole of its own to fly from: the stage fades instead.
    sourceRect: (id) => {
      const node = nodeOf(id);
      const n = node && engine.doc.get(node);
      if (!n) return null;
      const item = engine.doc.itemOf(n);
      const rect = view.rectOf(node);
      if (rect && item && isPage(item)) {
        return pictureOnPage(rect, (pageFoot(n) * rect.w) / n.w, item.width, item.height);
      }
      return n.item?.crop ? null : rect;
    },
    naturalSize: (id) => {
      const item = engine.doc.items.get(id);
      return item && item.width > 0 ? { w: item.width, h: item.height } : null;
    },
    // The board does not move for what the stage steps to.
    reveal() {},
    pin: () => () => {},
    setHidden: (id) => view.setHidden((id && nodeOf(id)) ?? null),
  };
  return {
    pages: true,
    step(id, dir) {
      if (typeof dir !== "number") return null;
      const items = session.items();
      const at = items.findIndex((x) => x.id === id);
      const next = items[at + dir];
      if (at < 0 || !next) return null;
      engine.select([next.node]);
      return next.id;
    },
    place(id) {
      const items = session.items();
      return {
        index: Math.max(
          0,
          items.findIndex((x) => x.id === id),
        ),
        count: items.length,
      };
    },
    has: (id) => engine.doc.items.has(id) && nodeOf(id) !== undefined,
    record: (id) => records.get(id),
    cards: () => places,
  };
}
