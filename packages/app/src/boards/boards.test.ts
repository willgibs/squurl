import { BOARD_NODES_MAX } from "@squurl/api/limits";
import type { Board, BoardID, BoardNode, ItemID, NodeID } from "@squurl/api/types";
import { BoardDoc } from "@squurl/canvas";
import { describe, expect, it } from "vitest";
import { BOARD_THINGS_MOST } from "../shell/messages.ts";
import { markShapes } from "./BoardMark.tsx";
import { sortedBoards } from "./BoardsView.tsx";
import { chosenOn } from "./chosen.ts";
import { newNodeID } from "./ids.ts";
import { LOOKED_AT_MOST, type LookedAt, leftAt, lookAgain } from "./lookedAt.ts";
import * as w from "./words.ts";

const board = (over: { id: string; name?: string }): Board =>
  ({
    name: "",
    nodeCount: 0,
    createdAt: "2026-11-01T09:00:00.000Z",
    updatedAt: "2026-11-01T09:00:00.000Z",
    rev: 1,
    ...over,
  }) as unknown as Board;
const node = (id: string, x: number, y: number, side: number, item = `itm_${id}`): BoardNode =>
  ({
    id: `nod_${id}`,
    x,
    y,
    w: side,
    h: side,
    z: 1,
    item: { itemId: item as ItemID },
  }) as unknown as BoardNode;

it("says beforehand what the core would refuse, by the core's own number", () => {
  expect(BOARD_THINGS_MOST).toBe(BOARD_NODES_MAX);
  expect(w.TOO_MANY).toContain("5,000");
});

it("makes a node's id as the contract has them, never the same twice", () => {
  const ids = Array.from({ length: 200 }, newNodeID);
  expect(new Set(ids).size).toBe(200);
  for (const id of ids) expect(id).toMatch(/^nod_[0-9A-HJKMNP-TV-Z]{26}$/);
});

describe("when a board was changed last", () => {
  const now = new Date(2026, 10, 13, 10, 0);
  const at = (...a: [number, number, number, number, number]) =>
    w.editedWhen(new Date(...a).toISOString(), now);
  it.each([
    [at(2026, 10, 13, 9, 59), "1 min ago"],
    [at(2026, 10, 13, 10, 0), "now"],
    [at(2026, 10, 13, 10, 5), "now"],
    [at(2026, 10, 13, 7, 30), "2 hr ago"],
    [at(2026, 10, 12, 23, 30), "yesterday"],
    [at(2026, 10, 11, 23, 30), "Nov 11"],
    [at(2025, 11, 31, 12, 0), "Dec 31, 2025"],
  ])("%s", (said, expected) => expect(said).toBe(expected));
});

describe("what is said of what comes from outside", () => {
  it("is only what cannot be seen on the board", () => {
    const none = { saved: false, restored: 0, failures: [] };
    expect(w.savedOnBoard(none)).toBeNull();
    expect(w.savedOnBoard({ ...none, saved: true })).toEqual({ title: "Saved to your library" });
    expect(w.savedOnBoard({ ...none, restored: 2 })).toEqual({ title: "Restored 2 items" });
    const failures = ["Could not add notes.txt: not an image or video"];
    expect(w.savedOnBoard({ ...none, failures })).toEqual({ title: failures[0] });
    expect(w.savedOnBoard({ saved: true, restored: 1, failures })).toEqual({
      title: "Saved to your library",
      description: ["Restored 1 item", ...failures],
    });
  });

  it("names how many more a board takes", () => {
    expect(w.tooManyFor(3)).toBe("Only 3 more things fit on this board");
    expect(w.tooManyFor(1)).toBe("Only 1 more thing fits on this board");
    expect(w.tooManyFor(0)).toBe("A board holds at most 5,000 things, and this one is full");
  });
});

describe("the words", () => {
  const named = board({ id: "brd_a", name: "Posters" });
  it("count what a change took, and name the board", () => {
    expect(w.createdBoard(0)).toBe("Created a board");
    expect(w.createdBoard(1)).toBe("Added 1 item to a new board");
    expect(w.createdBoard(12)).toBe("Added 12 items to a new board");
    expect(w.addedToBoard(3, named)).toBe("Added 3 items to Posters");
    expect(w.trashedByOther(named, "Claude Desktop")).toBe("Claude Desktop moved Posters to Trash");
    expect(w.trashedByOther(named, undefined)).toBe("Posters was moved to Trash");
    expect(w.thingsOn({ nodeCount: 0 })).toBe("empty");
  });
  it("have a name for a board without one", () => {
    expect(w.trashedBoard(board({ id: "brd_a" }))).toBe("Moved Untitled to Trash");
  });
});

it("orders covers by name as a person counts, and keeps the core's order for the last edited", () => {
  const boards = ["Board 10", "board 2", "Åland", ""].map((name, i) =>
    board({ id: `brd_${i}`, name }),
  );
  expect(sortedBoards(boards, "edited")).toBe(boards);
  expect(sortedBoards(boards, "name").map((b) => b.name)).toEqual([
    "",
    "Åland",
    "board 2",
    "Board 10",
  ]);
});

describe("where the person was looking", () => {
  const id = "brd_a" as BoardID;
  const size = { w: 1000, h: 800 };
  it("shows the same place in the middle of a window of another size", () => {
    const list = leftAt([], id, { zoom: 0.5, x: -200, y: 100 }, size);
    expect(lookAgain(list, id, size)).toEqual({ zoom: 0.5, x: -200, y: 100 });
    const small = lookAgain(list, id, { w: 500, h: 400 });
    expect(small).toEqual({ zoom: 0.5, x: -450, y: -100 });
  });
  it("forgets a board left showing everything, and keeps the ones opened last", () => {
    const list = leftAt([], id, { zoom: 1, x: 0, y: 0 }, size);
    expect(leftAt(list, id, null, size)).toEqual([]);
    expect(lookAgain([], id, size)).toBeNull();
    let many: readonly LookedAt[] = list;
    for (let i = 0; i < LOOKED_AT_MOST; i++)
      many = leftAt(many, `brd_${i}` as BoardID, { zoom: 1, x: 0, y: 0 }, size);
    expect(many).toHaveLength(LOOKED_AT_MOST);
    expect(lookAgain(many, id, size)).toBeNull();
    expect(many[0]?.[0]).toBe(`brd_${LOOKED_AT_MOST - 1}`);
  });
});

describe("a board's mark", () => {
  const half = (at: number, side: number) =>
    Math.min(18, at + side) - Math.max(0, at) >= side / 2 - 0.01;
  it("shows a small board whole, in the middle", () => {
    const [one] = markShapes([node("a", 5000, -300, 400)]);
    expect(one).toMatchObject({ x: 2, y: 2 });
    expect(markShapes([])).toEqual([]);
  });
  it("shows the first corner of a large one, with no sliver at its edges", () => {
    for (const side of [90, 100, 137, 160]) {
      const many = Array.from({ length: 60 }, (_, i) =>
        node(`${i}`, (i % 10) * 170, Math.floor(i / 10) * 170, side),
      );
      const shapes = markShapes(many);
      expect(shapes.length).toBeGreaterThan(1);
      expect(shapes.length).toBeLessThanOrEqual(9);
      expect(shapes[0]?.node.id).toBe("nod_0");
      for (const s of shapes) expect(half(s.x, s.w) && half(s.y, s.h)).toBe(true);
    }
  });
  it("shows things whose frame the cover left out as it shows any other", () => {
    const loose = [node("a", 0, 0, 100), node("b", 120, 0, 100), node("c", 0, 120, 100)];
    const held = loose.map((n) => ({ ...n, frameId: "nod_gone" as NodeID }));
    const places = (nodes: BoardNode[]) =>
      markShapes(nodes).map(({ node: n, ...at }) => ({ id: n.id, ...at }));
    expect(places(held)).toEqual(places(loose));
    expect(places(held)).toHaveLength(3);
  });
});

describe("what can be done with what is chosen", () => {
  const picture = { kind: "image", width: 400, height: 300 };
  const doc = BoardDoc.of(
    [
      node("live", 0, 0, 100),
      node("trashed", 200, 0, 100),
      node("words", 400, 0, 100),
      { ...node("gone", 600, 0, 100), item: {} } as BoardNode,
    ],
    [
      { id: "itm_live", ...picture },
      { id: "itm_trashed", ...picture, trashedAt: "2026-11-01T09:00:00.000Z" },
      { id: "itm_words", kind: "note", width: 0, height: 0 },
    ] as never,
  );
  const on = (...ids: string[]) => chosenOn(doc, new Set(ids.map((i) => `nod_${i}` as NodeID)));
  it.each([
    ["nothing", on(), { count: 0, trashed: 0, opens: false, crops: false }],
    ["a picture", on("live"), { count: 1, trashed: 0, opens: true, crops: true }],
    ["one in the Trash", on("trashed"), { count: 1, trashed: 1, opens: true, crops: true }],
    ["a note", on("words"), { count: 1, trashed: 0, opens: true, crops: false }],
    ["one deleted forever", on("gone"), { count: 1, trashed: 0, opens: false, crops: false }],
    ["several", on("live", "trashed"), { count: 2, trashed: 1, opens: false, crops: false }],
  ])("%s", (_, got, expected) => expect(got).toEqual(expected));
});
