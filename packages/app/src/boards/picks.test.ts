import type { NodeID } from "@squurl/api/types";
import { applied, BoardDoc, type BoardNode, type Box, readingOrder } from "@squurl/canvas";
import { describe, expect, it } from "vitest";
import { boardOf, type Picked, seenIn, standTogether, toggled } from "./picks.ts";

const id = (name: string) => `nod_${name}` as NodeID;
const node = (name: string, box: Box, more: Partial<BoardNode> = {}): BoardNode =>
  ({ id: id(name), z: 0, ...box, ...more }) as BoardNode;
const frame = (name: string, box: Box) => node(name, box, { frame: { title: name } });
const text = (name: string, box: Box, frameId?: string) =>
  node(name, box, {
    text: { text: name, face: "sans", size: "m", bold: false, align: "left" } as BoardNode["text"],
    ...(frameId ? { frameId: id(frameId) } : {}),
  });
const pick = (name: string | null, box: Box, things: string[], more: Partial<Picked> = {}) =>
  ({
    key: `${name} ${more.step ?? 0}`,
    id: name && id(name),
    step: 0,
    at: 1,
    title: name,
    box,
    zoom: 1,
    framed: true,
    things: things.map(id),
    ...more,
  }) as Picked;

const A = { x: 1000, y: 500, w: 400, h: 300 };
const B = { x: 2000, y: 500, w: 1200, h: 300 };
const doc = BoardDoc.of(
  [
    frame("a", A),
    text("a1", { x: 1010, y: 510, w: 100, h: 50 }, "a"),
    frame("in", { x: 1200, y: 600, w: 100, h: 100 }),
    text("in1", { x: 1210, y: 610, w: 20, h: 20 }, "in"),
    frame("b", B),
    text("b1", { x: 2010, y: 510, w: 100, h: 50 }, "b"),
    text("b2", { x: 2810, y: 510, w: 100, h: 50 }, "b"),
    text("besides", { x: 1100, y: 520, w: 100, h: 50 }),
  ].map((n, z) => ({ ...n, z })),
  [],
);
const a = pick("a", A, ["a1", "in1"], { at: 1 });
const step = pick("b", { x: 2700, y: 500, w: 400, h: 300 }, ["b2"], { at: 2, step: 2 });

describe("what was picked", () => {
  it("stands as it is shown, whenever it was picked, and goes by the same key", () => {
    const third = pick("c", A, ["a1"], { at: 3 });
    const all = [third, step, a].reduce(toggled, [] as Picked[]);
    expect(all).toEqual([a, step, third]);
    expect(toggled(all, { ...step })).toEqual([a, third]);
  });

  it("holds what was seen there: a frame with those in it, a step without the rest of its frame", () => {
    expect(seenIn(doc, a).map((n) => n.id)).toEqual(["a", "a1", "in", "in1"].map(id));
    expect(seenIn(doc, step).map((n) => n.id)).toEqual([id("b2")]);
    expect(seenIn(doc, pick("a", A, ["gone"]))).toEqual([]);
  });
});

describe("the picks together", () => {
  const room = { w: 1000, h: 600 };
  const shape = (w: number, h: number, zoom = 100) => ({ w, h, zoom });
  const inside = (boxes: Box[]) =>
    boxes.every(
      (b) =>
        b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= room.w + 0.01 && b.y + b.h <= room.h + 0.01,
    );
  const apart = (boxes: Box[]) =>
    boxes.every((b, i) =>
      boxes
        .slice(i + 1)
        .every(
          (c) =>
            b.x + b.w <= c.x + 0.01 ||
            c.x + c.w <= b.x + 0.01 ||
            b.y + b.h <= c.y + 0.01 ||
            c.y + c.h <= b.y + 0.01,
        ),
    );

  it("one is as large as it was shown at most, in the middle", () => {
    expect(standTogether([shape(400, 300)], room, 20)).toEqual([{ x: 100, y: 0, w: 800, h: 600 }]);
    expect(standTogether([shape(400, 300, 1)], room, 20)).toEqual([
      { x: 300, y: 150, w: 400, h: 300 },
    ]);
  });

  it("all of them are whole in the window, none over another, in their shapes", () => {
    const sets = [
      Array.from({ length: 40 }, (_, i) => shape(300 + ((i * 97) % 500), 400)),
      [shape(4000, 200), shape(200, 3000), shape(400, 400), shape(1600, 900)],
      Array.from({ length: 7 }, () => shape(200, 2000)),
      Array.from({ length: 5 }, () => shape(3000, 150)),
      Array.from({ length: 300 }, () => shape(400, 300)),
    ];
    for (const set of sets) {
      const boxes = standTogether(set, room, 8);
      expect(boxes).toHaveLength(set.length);
      expect([inside(boxes), apart(boxes)]).toEqual([true, true]);
      for (const [i, b] of boxes.entries()) {
        const s = set[i] as { w: number; h: number };
        expect(b.w / b.h).toBeCloseTo(s.w / s.h, 3);
        expect(b.w).toBeGreaterThan(5);
      }
    }
  });

  it("a very wide one takes no room from the others", () => {
    const [wide, ...rest] = standTogether(
      [shape(4000, 200), shape(400, 300), shape(400, 300)],
      room,
      20,
    );
    expect(wide?.w).toBeCloseTo(1000);
    for (const b of rest) expect(b.h).toBeGreaterThan(300);
  });
});

describe("a board of the picks", () => {
  let n = 0;
  const made = (picks: Picked[]) =>
    applied(
      BoardDoc.of([], []),
      boardOf(doc, picks, () => id(`new${n++}`)),
    );

  it("has copies of them side by side, each frame with what it held, and a step in one of its own", () => {
    const board = made([a, step]);
    const frames = [...board.nodes.values()].filter((x) => x.frame);
    expect(frames.map((f) => [f.frame?.title, f.x, f.y, f.w, f.h])).toEqual([
      ["a", 0, 0, 400, 300],
      ["in", 200, 100, 100, 100],
      ["b", 480, 0, 400, 300],
    ]);
    const heldBy = (title: string) => {
      const f = frames.find((x) => x.frame?.title === title);
      return f && [...board.heldBy(f.id)].map((x) => board.get(x)?.text?.text);
    };
    expect([heldBy("a"), heldBy("in"), heldBy("b")]).toEqual([["a1"], ["in1"], ["b2"]]);
    const b2 = [...board.nodes.values()].find((x) => x.text?.text === "b2");
    expect([b2?.x, b2?.y]).toEqual([480 + 110, 10]);
    // None has the id of what it is a copy of.
    expect([...board.nodes.keys()].filter((x) => doc.get(x))).toEqual([]);
    expect(readingOrder(board)).toHaveLength(6);
  });
});
