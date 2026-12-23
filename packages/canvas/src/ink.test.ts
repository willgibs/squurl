import { describe, expect, it } from "vitest";
import { Grounds, groundsOf, type Ink, inkOn, judge, PLAIN, runOf, SAMPLE } from "./ink.ts";
import { BoardDoc, type BoardItem, type BoardNode, type NodeID } from "./model.ts";

const node = (id: string, z: number, more: Partial<BoardNode>): BoardNode =>
  ({ id, x: 0, y: 0, w: 400, h: 300, z, ...more }) as BoardNode;
const words = (text: string, more: Partial<BoardNode> = {}): BoardNode =>
  node("words", 9, {
    x: 20,
    y: 20,
    w: 200,
    h: 50,
    text: { text, size: "l", face: "sans", bold: false, muted: false, align: "left" },
    ...more,
  });
const picture = (id: string, z: number, more: Partial<BoardNode> = {}): BoardNode =>
  node(id, z, { item: { itemId: `item-${id}` }, ...more } as Partial<BoardNode>);
const item = (id: string, more: Partial<BoardItem> = {}): BoardItem =>
  ({
    id: `item-${id}`,
    kind: "image",
    width: 800,
    height: 600,
    color: 0x808080,
    ...more,
  }) as BoardItem;
/** A picture so light at each of its places, across and down from 0 to 1. */
const sampled = (light: (x: number, y: number) => number) =>
  Uint8Array.from({ length: SAMPLE * SAMPLE }, (_, i) =>
    Math.round(light((i % SAMPLE) / SAMPLE, Math.floor(i / SAMPLE) / SAMPLE) * 255),
  );
const look = (
  nodes: BoardNode[],
  items: BoardItem[],
  light: ((x: number, y: number) => number) | null = null,
  own: Ink = "light",
) => {
  const doc = BoardDoc.of(nodes, items);
  const n = doc.get("words" as NodeID) as BoardNode;
  const box = runOf(n, n.h);
  const under = new Grounds(doc).under(n.id, box);
  const sample = light && sampled(light);
  return inkOn(
    box,
    44,
    under.flatMap((g) => groundsOf(g, doc, () => sample)),
    own,
  );
};

describe("the ink of words", () => {
  it.each<[string, number, Ink]>([
    ["white", 1, "dark"],
    ["a light picture", 0.85, "dark"],
    ["a dark picture", 0.3, "light"],
    ["black", 0, "light"],
  ])("on %s is the same in both appearances", (_, light, ink) => {
    for (const own of ["light", "dark"] as const)
      expect(judge([light, light], own, 0.12)).toEqual({ ink, soft: false });
  });

  it("stays the appearance's own where the two are about as good", () => {
    expect(judge([0.62], "light", 0.12).ink).toBe("light");
    expect(judge([0.62], "dark", 0.12).ink).toBe("dark");
  });

  it("is light with a soft shade where neither reads everywhere, unless most of it is white", () => {
    expect(judge([0.95, 0.2, 0.9, 0.25], "dark", 0.12)).toEqual({ ink: "light", soft: true });
    const nearlyWhite = [...Array(8).fill(0.95), 0.2, 0.2];
    expect(judge(nearlyWhite, "light", 0.12)).toEqual({ ink: "dark", soft: true });
  });

  it("is the appearance's on the bare board, a frame, a card of words and in the Trash", () => {
    expect(look([words("Title")], [])).toBe(PLAIN);
    expect(look([node("f", 1, { frame: { title: "" } }), words("Title")], [])).toBe(PLAIN);
    const note = item("p", { kind: "note", width: 0, height: 0 });
    expect(look([picture("p", 1), words("Title")], [note])).toBe(PLAIN);
    const gone = item("p", { trashedAt: "2026-01-01T00:00:00.000Z" });
    expect(look([picture("p", 1), words("Title")], [gone], () => 1)).toBe(PLAIN);
  });

  it("goes by the part of the picture under them, not by its recorded color", () => {
    const top = (_: number, y: number) => (y < 0.5 ? 0.95 : 0.1);
    const dark = item("p", { color: 0x101010 });
    expect(look([picture("p", 1), words("Title")], [dark], top).ink).toBe("dark");
    expect(look([picture("p", 1), words("Title", { y: 230 })], [dark], top).ink).toBe("light");
    expect(look([picture("p", 1), words("Title")], [dark]).ink).toBe("light");
  });

  it("follows a crop to the part that shows", () => {
    const right = (x: number) => (x > 0.5 ? 0.95 : 0.1);
    const crop = { x: 0.5, y: 0, w: 0.5, h: 1 };
    const cropped = picture("p", 1, {
      item: { itemId: "item-p", crop } as BoardNode["item"] & object,
    });
    expect(look([cropped, words("Title")], [item("p")], right).ink).toBe("dark");
    expect(look([picture("p", 1), words("Title")], [item("p")], right).ink).toBe("light");
  });

  it("goes by what is in front, and not by what lies over the words", () => {
    const under = node("a", 1, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    const front = node("b", 2, { color: { color: "#101010" } } as Partial<BoardNode>);
    const over = node("c", 20, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    expect(look([under, front, over, words("Title")], [])).toMatchObject({
      ink: "light",
      parts: [],
    });
  });

  it("changes at the edge of what they lie half on, each part in its own", () => {
    const half = words("Living room", { x: 300 });
    const said = look([picture("p", 1), half], [item("p")], () => 0.95);
    expect(said.parts).toEqual([{ x: -300, y: -20, w: 400, h: 300, ink: "dark", soft: false }]);
    const white = node("a", 1, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    const black = node("b", 2, { x: 400, color: { color: "#000000" } } as Partial<BoardNode>);
    expect(look([white, black, half], []).parts.map((p) => p.ink)).toEqual(["light", "dark"]);
  });

  it("is one across two things on which the same reads", () => {
    const half = words("Living room", { x: 300 });
    const white = node("a", 1, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    const cream = node("b", 2, { x: 400, color: { color: "#f0e6c8" } } as Partial<BoardNode>);
    expect(look([white, cream, half], [])).toEqual({ ink: "dark", parts: [], soft: [] });
  });

  it("on a saved page is the picture's above its foot and the appearance's on it", () => {
    const page = item("p", { kind: "url" });
    const at = (y: number) =>
      look([picture("p", 1), words("Title", { y })], [page], () => 0.95, "light");
    expect(at(20).ink).toBe("dark");
    expect(at(252)).toBe(PLAIN);
  });

  it("is not asked of the empty part of a wide box", () => {
    const wide = words("Hi", { x: 300, w: 600 });
    const color = node("a", 1, { color: { color: "#ffffff" } } as Partial<BoardNode>);
    expect(look([color, wide], [])).toMatchObject({ ink: "dark", parts: [] });
  });
});
