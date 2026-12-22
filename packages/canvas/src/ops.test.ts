import { describe, expect, it } from "vitest";
import { BoardDoc, kindOf, nameOf, readingOrder, wordsRoom } from "./model.ts";
import { applied, mergedSets, setOp } from "./ops.ts";
import { iid, item, nid, thing, words } from "./testing/gen.ts";

const order = (doc: BoardDoc) => doc.paint.join(" ");

describe("order", () => {
  it("is z and then the id, a frame right before what it holds", () => {
    const doc = BoardDoc.of([
      thing("b", { z: 2 }),
      thing("a", { z: 2 }),
      thing("f", { z: 1, frame: { title: "F" } }),
      thing("in2", { z: 9, frameId: "f" }),
      thing("in1", { z: 3, frameId: "f" }),
      thing("low", { z: 0.5 }),
    ]);
    expect(order(doc)).toBe("low f in1 in2 a b");
  });

  it("shows a thing whose frame is not there on the board itself", () => {
    expect(order(BoardDoc.of([thing("a", { frameId: "gone" })]))).toBe("a");
  });

  it("reads down and across, a frame's things after it", () => {
    const doc = BoardDoc.of([
      thing("right", { x: 300, z: 1 }),
      thing("left", { x: 0, y: 2, z: 2 }),
      thing("f", { y: 200, z: 0, frame: { title: "" } }),
      thing("held", { y: 210, z: 0, frameId: "f" }),
      thing("last", { y: 400, z: 0 }),
    ]);
    expect(readingOrder(doc).join(" ")).toBe("left right f held last");
  });
});

describe("operations", () => {
  it("adds in front, with what was left out", () => {
    const doc = new BoardDoc(
      new Map([[nid("a"), thing("a", { z: 4.5 })]]),
      new Map([[iid("i"), item("i", 800, 200)]]),
    );
    const next = applied(doc, [
      { op: "add", node: { id: nid("p"), x: 1.006, y: 0, w: 400, item: { itemId: iid("i") } } },
      { op: "add", node: { id: nid("q"), x: 0, y: 0, item: { itemId: iid("i") } } },
      {
        op: "add",
        node: { id: nid("t"), x: 0, y: 0, w: 9, h: 9, text: { text: "Hi", bold: true } },
      },
    ]);
    expect(next.get(nid("p"))).toMatchObject({ x: 1.01, w: 400, h: 100, z: 5 });
    // 120,000 square px at 4 to 1.
    expect(next.get(nid("q"))).toMatchObject({ w: 692.82, h: 173.21, z: 6 });
    expect(next.get(nid("t"))?.text).toEqual({ ...words("Hi"), bold: true });
    expect(doc.nodes.size).toBe(1);
  });

  it("changes only the fields named, inside a kind too, and null clears", () => {
    const doc = BoardDoc.of([
      thing("t", { text: { ...words("Hi"), color: "#112233" }, frameId: "f" }),
      thing("f", { frame: { title: "" } }),
    ]);
    const next = applied(doc, [
      { op: "set", id: nid("t"), set: { x: 5, frameId: null, text: { size: "xl", color: null } } },
    ]);
    const t = next.get(nid("t"));
    expect(t).toMatchObject({ x: 5, y: 0, text: { text: "Hi", size: "xl" } });
    expect(t).not.toHaveProperty("frameId");
    expect(t?.text).not.toHaveProperty("color");
  });

  it("leaves what a removed frame held on the board, and passes over what is gone", () => {
    const doc = BoardDoc.of([thing("f", { frame: { title: "" } }), thing("a", { frameId: "f" })]);
    const next = applied(doc, [
      { op: "remove", id: nid("f") },
      { op: "set", id: nid("f"), set: { x: 1 } },
      { op: "remove", id: nid("never") },
    ]);
    expect([...next.nodes.values()]).toEqual([thing("a")]);
  });

  it("gives the same board back when nothing changes, and names only what does", () => {
    const doc = BoardDoc.of([thing("a", { x: 10 })]);
    const set = { op: "set", id: nid("a"), set: { x: 10.001 } } as const;
    expect(applied(doc, [set])).toBe(doc);
    expect(setOp(thing("a", { x: 10 }), { x: 10, y: 3 })).toEqual({
      op: "set",
      id: "a",
      set: { y: 3 },
    });
  });

  it("joins key presses, the later field winning", () => {
    const a = { op: "set", id: nid("a"), set: { x: 1, text: { bold: true } } } as const;
    const b = { op: "set", id: nid("a"), set: { x: 2, y: 5, text: { muted: true } } } as const;
    expect(mergedSets([a], [b])).toEqual([
      { op: "set", id: "a", set: { x: 2, y: 5, text: { bold: true, muted: true } } },
    ]);
  });
});

describe("the room for words", () => {
  const full = "\u{1F3A8}".repeat(10_000);
  const board = (count: number) =>
    BoardDoc.of(Array.from({ length: count }, (_, i) => thing(`t${i}`, { text: words(full) })));

  it("is what a text holds, until the board has little left; characters count, not their bytes", () => {
    expect(wordsRoom(BoardDoc.of([]))).toBe(10_000);
    expect(wordsRoom(board(99))).toBe(10_000);
    expect(wordsRoom(board(100))).toBe(0);
    // The words of the text itself make room for others in it.
    expect(wordsRoom(board(100), nid("t3"))).toBe(10_000);
    expect(wordsRoom(board(101))).toBe(-10_000);
  });
});

describe("a kind made after this version", () => {
  const { color: _, ...later } = thing("n");
  const doc = BoardDoc.of([later, thing("a", { z: 2 })]);

  it("keeps its place, and is moved, ordered and removed", () => {
    expect(kindOf(later)).toBe("unknown");
    expect(nameOf(later)).toContain("newer version");
    const next = applied(doc, [{ op: "set", id: nid("n"), set: { x: 40, z: 3 } }]);
    expect(order(next)).toBe("a n");
    expect(applied(next, [{ op: "remove", id: nid("n") }]).nodes.size).toBe(1);
  });
});
