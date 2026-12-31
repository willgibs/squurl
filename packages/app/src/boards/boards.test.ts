import { BOARD_NODES_MAX } from "@squurl/api/limits";
import type { Board, BoardID, BoardItem, BoardNode, ItemID, NodeID } from "@squurl/api/types";
import { BoardDoc } from "@squurl/canvas";
import { describe, expect, it } from "vitest";
import { BOARD_THINGS_MOST } from "../shell/messages.ts";
import { markThings } from "./BoardMark.tsx";
import { sortedBoards } from "./BoardsView.tsx";
import { faceOf } from "./bar.ts";
import { chosenOn, tidyGroups } from "./chosen.ts";
import { colorChoices, typedHex } from "./colors.ts";
import { newNodeID } from "./ids.ts";
import { LOOKED_AT_MOST, type LookedAt, leftAt, lookAgain } from "./lookedAt.ts";
import * as open from "./openWords.ts";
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
    open.editedWhen(new Date(...a).toISOString(), now);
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
    expect(open.savedOnBoard(none)).toBeNull();
    expect(open.savedOnBoard({ ...none, saved: true })).toEqual({ title: "Saved to your library" });
    expect(open.savedOnBoard({ ...none, restored: 2 })).toEqual({ title: "Restored 2 items" });
    const failures = ["Could not add notes.txt: not a picture, video or PDF"];
    expect(open.savedOnBoard({ ...none, failures })).toEqual({ title: failures[0] });
    expect(open.savedOnBoard({ saved: true, restored: 1, failures })).toEqual({
      title: "Saved to your library",
      description: ["Restored 1 item", ...failures],
    });
  });

  it("names how many more a board takes", () => {
    expect(open.tooManyFor(3)).toBe("Only 3 more things fit on this board");
    expect(open.tooManyFor(1)).toBe("Only 1 more thing fits on this board");
    expect(open.tooManyFor(0)).toBe("A board holds at most 5,000 things, and this one is full");
    expect(open.textTooLong(14_230, 10_000)).toBe(
      "A text on a board holds at most 10,000 characters, and this would be 14,230",
    );
    const all = "The texts on a board hold at most 1,000,000 characters together";
    expect(open.textTooLong(900, 400)).toBe(`${all}, and there is room for 400 more`);
    expect(open.textTooLong(900, -3)).toBe(`${all}, and this board is full`);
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
    expect(open.thingsOn({ nodeCount: 0 })).toBe("empty");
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
  const RED = 0xc02a2a;
  const picture = (color: number, over: Partial<BoardItem> = {}) => ({
    kind: "image",
    width: 400,
    height: 300,
    color,
    ...over,
  });
  /** What the mark shows of things given as side, item (none: the thing is a color). */
  const shown = (things: Record<string, [side: number, item?: object]>) => {
    const nodes = Object.entries(things).map(([id, [side, item]]) =>
      item
        ? node(id, 0, 0, side)
        : ({ ...node(id, 0, 0, side), item: undefined, color: { color: "#336699" } } as BoardNode),
    );
    const items = Object.entries(things).flatMap(([id, [, item]]) =>
      item ? [[`itm_${id}`, { id: `itm_${id}`, ...item }] as const] : [],
    );
    return markThings(nodes, new Map(items) as never).map((n) => n.id.slice(4));
  };

  it("is the largest picture and the next two beside it", () => {
    const all = { a: [100, picture(RED)], b: [300, picture(RED)], c: [200, picture(RED)] } as const;
    expect(shown({ ...all, d: [250, picture(RED)] } as never)).toEqual(["b", "d", "c"]);
    expect(shown({})).toEqual([]);
  });

  it("is the largest alone where fewer than two would be recognized beside it", () => {
    const big = [300, picture(RED)] as [number, object];
    const next = [280, picture(0x336699)] as [number, object];
    const beside = {
      "nearly white": [290, picture(0xf4efe4)],
      "nearly black": [290, picture(0x1a1a1b)],
      "a page": [290, picture(RED, { kind: "url" })],
      "in the Trash": [290, picture(RED, { trashedAt: "2026-11-01T09:00:00.000Z" as never })],
      "a note": [290, picture(RED, { kind: "note", width: 0, height: 0 })],
      "much smaller": [60, picture(RED)],
    } as Record<string, [number, object]>;
    for (const [what, thing] of Object.entries(beside))
      expect(shown({ a: big, b: next, c: thing }), what).toEqual(["a"]);
  });

  it("shows one picture once, however often it is on the board", () => {
    const nodes = ["a", "b", "c"].map((id) => node(id, 0, 0, 100, "itm_same"));
    const items = new Map([["itm_same", { id: "itm_same", ...picture(RED) }]]);
    expect(markThings(nodes, items as never)).toHaveLength(1);
  });

  it("is the one with the most color of pages and of pale or black pictures, else its colors", () => {
    expect(
      shown({
        a: [300, picture(0xffffff, { kind: "url" })],
        b: [100, picture(0x7f746a, { kind: "url" })],
        c: [200, picture(0x101010)],
      }),
    ).toEqual(["b"]);
    expect(shown({ a: [40], b: [60], c: [50] })).toEqual(["b", "c", "a"]);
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
  ])("%s", (_, got, expected) => expect(got).toMatchObject(expected));
});

describe("several things on a board with a frame", () => {
  const at = (id: string, what: object, frame?: string): BoardNode =>
    ({
      id: `nod_${id}`,
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      z: 1,
      ...what,
      ...(frame ? { frameId: `nod_${frame}` } : {}),
    }) as unknown as BoardNode;
  const pic = { item: { itemId: "itm_1" } };
  const color = { color: { color: "#336699" } };
  const text = { text: { text: "Words", face: "sans", size: "m" } };
  const doc = BoardDoc.of([
    at("a", pic),
    at("b", color),
    at("t", text),
    at("u", text),
    at("arrow", { arrow: { start: "top_left", bend: 0 } }),
    at("f", { frame: { title: "Cover" } }),
    at("in1", pic, "f"),
    at("in2", pic, "f"),
    at("g", { frame: { title: "" } }),
    at("alone", pic, "g"),
    at("later", {}),
  ]);
  const ids = (...names: string[]) => new Set(names.map((n) => `nod_${n}` as NodeID));
  const groups = (chosen?: Set<NodeID>) =>
    tidyGroups(doc, chosen).map((g) => g.map((id) => id.slice(4)).sort());

  it("are tidied each in their own place, and a frame stands for what it holds", () => {
    expect(groups(ids("a", "b", "in1", "in2"))).toEqual([
      ["a", "b"],
      ["in1", "in2"],
    ]);
    expect(groups(ids("f"))).toEqual([["in1", "in2"]]);
    expect(groups(ids("f", "in1", "a", "b"))).toEqual([
      ["in1", "in2"],
      ["a", "b"],
    ]);
  });
  it("leave words, arrows and what a later version made where they are", () => {
    expect(groups(ids("t", "u", "arrow", "later"))).toEqual([]);
    expect(groups(ids("a", "t", "later"))).toEqual([]);
  });
  it("are everything on the board when nothing is chosen", () => {
    expect(groups()).toEqual([
      ["a", "b"],
      ["in1", "in2"],
    ]);
  });
  it("are lined up only where there is something to line up with", () => {
    expect(chosenOn(doc, ids("a", "b"))).toMatchObject({ aligns: true, spaces: false });
    expect(chosenOn(doc, ids("a", "b", "t"))).toMatchObject({ aligns: true, spaces: true });
    // What a chosen frame holds goes with it.
    expect(chosenOn(doc, ids("f", "in1", "in2"))).toMatchObject({ aligns: false, frames: true });
    expect(chosenOn(doc, ids("f", "g"))).toMatchObject({ aligns: true, frames: false });
    expect(chosenOn(doc, ids("t", "u"))).toMatchObject({ words: true, tidies: false });
    expect(chosenOn(doc, ids("later"))).toMatchObject({ only: "unknown", words: false });
  });

  const state = { tool: "select", editing: null, cropping: null, lifting: null } as const;
  it.each([
    ["nothing chosen", state, ids(), "tools"],
    ["a picture", state, ids("a"), "chosen"],
    ["texts alone", state, ids("t", "u"), "words"],
    ["a text and a picture", state, ids("t", "a"), "chosen"],
    ["a tool in hand, whatever is chosen", { ...state, tool: "arrow" as const }, ids("a"), "tools"],
    ["new words", { ...state, editing: "nod_new" as NodeID }, ids(), "words"],
    ["a frame's title", { ...state, editing: "nod_f" as NodeID }, ids("f"), "chosen"],
    ["a crop", { ...state, cropping: "nod_a" as NodeID }, ids("a"), "crop"],
    [
      "things to choose from",
      { ...state, lifting: { id: "nod_a" as NodeID, things: 3, chosen: 0 } },
      ids("a"),
      "lift",
    ],
  ])("the bar for %s", (_, now, chosen, face) => expect(faceOf(now, doc, chosen)).toBe(face));
});

describe("the colors a board offers", () => {
  const palettes: Record<string, { color: number; share: number }[]> = {
    itm_a: [
      { color: 0x1b3c6e, share: 600 },
      { color: 0xd7d3c0, share: 300 },
      { color: 0xc8562f, share: 100 },
    ],
    // Nearly the first picture's blue: one choice, not two.
    itm_b: [{ color: 0x1c3d6f, share: 900 }],
  };
  const itemOf = (id: string) => ({ palette: palettes[id] ?? [] }) as never;
  const color = (hex: string, y: number) =>
    ({ ...node(hex, 0, y, 10), item: undefined, color: { color: hex } }) as unknown as BoardNode;

  it("are those it has, then those of its pictures, each once", () => {
    const doc = BoardDoc.of([
      node("a", 0, 0, 100),
      node("b", 200, 0, 100),
      color("#C8562F", 300),
      color("#c8562f", 320),
    ]);
    expect(colorChoices(doc, itemOf)).toEqual({
      onBoard: ["#c8562f"],
      // The pale one is nearly gray, so it stands after those with a hue.
      ofPictures: ["#1c3d6f", "#d7d3c0"],
      first: [],
    });
  });
  it("are a few to begin with on a board that has none", () => {
    const { onBoard, ofPictures, first } = colorChoices(BoardDoc.of([]), itemOf);
    expect([onBoard, ofPictures]).toEqual([[], []]);
    expect(first.length).toBeGreaterThan(5);
  });
  it("can be typed as people write them", () => {
    expect(typedHex(" 1B3C6E ")).toBe("#1b3c6e");
    expect(typedHex("#fa0")).toBe("#ffaa00");
    for (const no of ["", "blue", "#12345", "12345678"]) expect(typedHex(no)).toBeNull();
  });
});
