import type {
  ActivityID,
  BoardID,
  BoardNode,
  BoardsGetResult,
  Item,
  ItemID,
  NodeID,
} from "@squurl/api/types";
import { applied, BoardDoc, type BoardOp, center } from "@squurl/canvas";
import type { CoreClient } from "@squurl/core-client";
import { type ItemChange, ItemRecords } from "@squurl/data";
import { expect, test } from "vitest";
import { BoardSession } from "./session.ts";

const board = "brd_a" as BoardID;
const pdf = "itm_pdf" as ItemID;
const at = "nod_pdf" as NodeID;

/** A board in memory, its items, and what the session says of its gestures. */
async function rig(kind: Item["kind"] = "file") {
  const items = new Map([[pdf, { id: pdf, kind, width: 0, height: 0 } as unknown as Item]]);
  let doc = BoardDoc.of([], []);
  let rev = 1;
  let hold: Promise<void> | null = null;
  const sent: BoardOp[][] = [];
  const read = (): BoardsGetResult =>
    ({
      board: { id: board, rev },
      nodes: [...doc.nodes.values()],
      items: [...doc.items.values()],
    }) as unknown as BoardsGetResult;
  const client = {
    subscribe: () => () => {},
    call: async (command: string, input: { ops: BoardOp[]; ids: ItemID[] }) => {
      if (command === "boards.get") return read();
      if (command === "items.get") return { items: input.ids.flatMap((id) => items.get(id) ?? []) };
      sent.push(input.ops);
      await hold;
      doc = applied(doc, input.ops);
      const nodes = input.ops.flatMap((op) =>
        op.op === "remove" ? [] : (doc.get((op.op === "add" ? op.node.id : op.id) as NodeID) ?? []),
      );
      rev++;
      return {
        board: { id: board, rev },
        previousRev: rev - 1,
        nodes,
        removedIds: [],
        items: nodes.flatMap((n) => items.get(n.item?.itemId as ItemID) ?? []),
        activityId: `act_${sent.length}`,
      };
    },
  } as unknown as CoreClient;
  let changed: (change: ItemChange) => void = () => {};
  const records = new ItemRecords(client, {
    onItemsChanged: (fn) => {
      changed = fn;
      return () => {};
    },
  });
  const said: string[] = [];
  const open = () =>
    BoardSession.open(board, {
      client,
      records,
      done: (_, ids) => said.push(`done ${ids}`),
      shaped: (_, gesture: ActivityID | undefined, id) => said.push(`${id} belongs to ${gesture}`),
      refused: () => said.push("refused"),
      parted: () => {},
      left: () => {},
      agentName: () => undefined,
    });
  const session = await open();
  await records.want([pdf]);
  const node = { id: at, x: 100, y: 50, w: 400, h: 300, item: { itemId: pdf } };
  return {
    session,
    open,
    sent,
    said,
    /** Puts it on the board, as a drop does. */
    place: () => {
      session.engine.introduce([{ id: pdf, kind, width: 0, height: 0 }]);
      session.engine.change("add", [{ op: "add", node }]);
    },
    /** The core has looked at the file. */
    size: async (width: number, height: number) => {
      items.set(pdf, { ...(items.get(pdf) as Item), width, height });
      changed({ itemIds: [pdf], truncated: false, entities: ["item_media"], atOnce: false });
      await settled();
    },
    hold: () => {
      let go = () => {};
      hold = new Promise((done) => {
        go = done;
      });
      return () => {
        hold = null;
        go();
      };
    },
    here: (of = session) => of.engine.doc.get(at) as BoardNode,
  };
}
const settled = () => new Promise((done) => setTimeout(done, 5));
const ratio = (n: BoardNode) => n.w / n.h;

test("a thing put down before its size was known gets its own shape, around the same middle, as part of the same gesture", async () => {
  const r = await rig();
  r.place();
  await settled();
  const before = r.here();
  await r.size(300, 420);
  const now = r.here();
  expect(ratio(now)).toBeCloseTo(300 / 420, 1);
  expect((now.w * now.h) / (before.w * before.h)).toBeCloseTo(1, 1);
  expect(Math.abs(center(now).x - center(before).x)).toBeLessThanOrEqual(1);
  expect(Math.abs(center(now).y - center(before).y)).toBeLessThanOrEqual(1);
  expect(r.said).toEqual(["done act_1", "act_2 belongs to act_1"]);
});

test("one whose own shape is the usual one stays so, also when its file is another later", async () => {
  const r = await rig();
  r.place();
  await settled();
  await r.size(800, 600);
  await r.size(300, 420);
  expect(ratio(r.here())).toBeCloseTo(4 / 3, 2);
  expect(r.sent).toHaveLength(1);
});

test("one that somebody has touched stays as it is", async () => {
  const r = await rig();
  r.place();
  r.session.engine.change("move", [{ op: "set", id: at, set: { x: 300 } }]);
  await settled();
  const moved = r.here();
  await r.size(300, 420);
  expect(r.here()).toEqual(moved);
  expect(r.sent).toHaveLength(2);
});

test("a size that comes before the core has answered belongs to the gesture all the same", async () => {
  const r = await rig();
  const go = r.hold();
  r.place();
  await r.size(300, 420);
  expect(ratio(r.here())).toBeCloseTo(300 / 420, 1);
  go();
  await settled();
  expect(r.said).toEqual(["done act_1", "act_2 belongs to act_1"]);
});

test("one that was there when the board was opened stays as it is", async () => {
  const r = await rig();
  r.place();
  await settled();
  r.session.close();
  const later = await r.open();
  await r.size(300, 420);
  expect(ratio(r.here(later))).toBeCloseTo(4 / 3, 2);
  expect(r.sent).toHaveLength(1);
});

test("a link that gets a picture later keeps the shape it was given", async () => {
  const r = await rig("url");
  r.place();
  await settled();
  await r.size(1200, 630);
  expect(r.sent).toHaveLength(1);
});
