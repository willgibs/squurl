import { describe, expect, it } from "vitest";
import {
  alignOps,
  boxOps,
  copyOps,
  distributeOps,
  drawnFrameOps,
  frameOps,
  moveAll,
  orderOps,
  removeOps,
  sizeOps,
  styleOps,
  swatchBoxes,
} from "./edit.ts";
import { BoardDoc, type NodeID } from "./model.ts";
import { applied } from "./ops.ts";
import { iid, item, nid, thing, words } from "./testing/gen.ts";

const frame = { title: "F" };
const ids = (...s: string[]) => s.map(nid);
const newIDs = () => {
  let i = 0;
  return () => nid(`new${i++}`) as NodeID;
};
const paint = (doc: BoardDoc) => doc.paint.join(" ");

describe("moving", () => {
  const doc = BoardDoc.of([
    thing("f", { w: 400, h: 400, frame }),
    thing("held", { x: 20, y: 20, frameId: "f" }),
    thing("loose", { x: 600, z: 2 }),
  ]);

  it("takes what a frame holds along, once", () => {
    const next = applied(doc, moveAll(doc, ids("f", "held"), 10, 5));
    expect(next.get(nid("held"))).toMatchObject({ x: 30, y: 25, frameId: "f" });
    expect(next.get(nid("f"))).toMatchObject({ x: 10, y: 5 });
    expect(moveAll(doc, ids("f"), 10, 5)).toHaveLength(2);
  });

  it("drops a thing into the frame under its middle, on top of what is there, and out again", () => {
    const inside = applied(doc, moveAll(doc, ids("loose"), -500, 0));
    expect(inside.get(nid("loose"))).toMatchObject({ x: 100, frameId: "f" });
    expect(paint(inside)).toBe("f held loose");
    const out = applied(inside, moveAll(inside, ids("held"), 900, 0));
    expect(out.get(nid("held"))).not.toHaveProperty("frameId");
    expect(paint(out)).toBe("f loose held");
  });

  it("says only what changes", () => {
    expect(moveAll(doc, ids("loose"), 0, 7)).toEqual([{ op: "set", id: "loose", set: { y: 7 } }]);
    expect(moveAll(doc, ids("loose"), 0, 0)).toEqual([]);
  });
});

describe("a frame made larger or smaller", () => {
  it("takes in what lies wholly inside it, and lets go of what is out", () => {
    const doc = BoardDoc.of([
      thing("f", { w: 300, h: 300, frame }),
      thing("held", { x: 190, y: 10, frameId: "f" }),
      thing("near", { x: 320, y: 10, z: 2 }),
    ]);
    const wide = applied(doc, boxOps(doc, new Map([[nid("f"), { w: 440 }]])));
    expect(wide.heldBy(nid("f"))).toEqual(["held", "near"]);
    const thin = applied(doc, boxOps(doc, new Map([[nid("f"), { w: 200 }]])));
    expect(thin.heldBy(nid("f"))).toEqual([]);
  });
});

describe("removing and copying", () => {
  const { color: _, ...later } = thing("later", { z: 5 });
  const doc = new BoardDoc(
    new Map(
      [
        thing("f", { w: 300, h: 300, frame }),
        thing("a", {
          frameId: "f",
          item: { itemId: iid("i"), crop: { x: 0, y: 0, w: 0.5, h: 1 } },
        }),
        thing("empty", { x: 400, z: 4, item: {} }),
        later,
      ].map((n) => [n.id, n]),
    ),
    new Map([[iid("i"), item("i")]]),
  );

  it("leaves what a removed frame held", () => {
    expect(removeOps(doc, ids("f"))).toEqual([{ op: "remove", id: "f" }]);
    expect(applied(doc, removeOps(doc, ids("f"))).get(nid("a"))).toBeDefined();
  });

  it("copies a frame with what it holds, and never an empty place or an unknown kind", () => {
    const copy = copyOps(doc, ids("f", "empty", "later"), newIDs(), 16, 16);
    expect(copy.ids).toEqual(["new0"]);
    const next = applied(doc, copy.ops);
    expect(next.get(nid("new1"))).toMatchObject({
      x: 16,
      frameId: "new0",
      item: { itemId: "i", crop: { w: 0.5 } },
    });
    expect(paint(next)).toBe("f a empty later new0 new1");
  });
});

describe("order", () => {
  const at = (id: string, z: number, x = 0) => thing(id, { z, x });
  const doc = BoardDoc.of([at("a", 1), at("b", 2), at("far", 3, 900), at("c", 4)]);
  const step = (id: string, by: Parameters<typeof orderOps>[2], from = doc) =>
    paint(applied(from, orderOps(from, ids(...id.split(" ")), by)));

  it("steps past the next thing it touches, so that a press shows", () => {
    expect(step("a", "forward")).toBe("b a far c");
    expect(step("b", "forward")).toBe("a far c b");
    expect(step("c", "backward")).toBe("a c b far");
  });

  it("goes to the front and the back, several keeping their own order", () => {
    expect(step("a b", "front")).toBe("far c a b");
    expect(step("far c", "back")).toBe("far c a b");
    expect(orderOps(doc, ids("c"), "front")).toEqual([]);
    expect(orderOps(doc, ids("a"), "forward")).toHaveLength(1);
  });

  it("numbers the row again when no number is left between two", () => {
    const tight = BoardDoc.of([at("a", 1), at("b", 1 + Number.EPSILON), at("c", 0)]);
    expect(step("c", "forward", tight)).toBe("a c b");
    const tied = BoardDoc.of([at("a", 1), at("b", 1), at("c", 1)]);
    expect(step("a", "forward", tied)).toBe("b a c");
  });
});

describe("lining up and spacing", () => {
  const doc = BoardDoc.of([
    thing("a", { x: 0, y: 0 }),
    thing("b", { x: 130, y: 40, h: 50 }),
    thing("c", { x: 400, y: 90 }),
    thing("f", { x: 1000, w: 400, h: 400, frame }),
    thing("in", { x: 1010, y: 10, frameId: "f" }),
  ]);
  const after = (ops: ReturnType<typeof alignOps>) => applied(doc, ops);

  it("aligns to the outermost edge", () => {
    expect(after(alignOps(doc, ids("a", "b", "c"), "bottom")).get(nid("b"))?.y).toBe(140);
    expect(after(alignOps(doc, ids("a", "b", "c"), "left")).get(nid("c"))?.x).toBe(0);
  });

  it("aligns a single thing with its frame", () => {
    expect(after(alignOps(doc, ids("in"), "center")).get(nid("in"))?.x).toBe(1150);
    expect(alignOps(doc, ids("a"), "center")).toEqual([]);
  });

  it("evens the spaces between the first and the last", () => {
    expect(after(distributeOps(doc, ids("a", "c", "b"), "x")).get(nid("b"))?.x).toBe(200);
    expect(distributeOps(doc, ids("a", "b"), "x")).toEqual([]);
  });
});

describe("frames and words", () => {
  const doc = BoardDoc.of([
    thing("under", { z: 1, x: 40 }),
    thing("a", { z: 2 }),
    thing("t", { z: 3, x: 200, text: words("Hi") }),
  ]);

  it("puts a frame around things, sixteen away", () => {
    const next = applied(doc, frameOps(doc, ids("a", "t"), nid("f")));
    expect(next.get(nid("f"))).toMatchObject({ x: -16, y: -16, w: 332, h: 132 });
    expect(paint(next)).toBe("under f a t");
  });

  it("draws one that holds what lies wholly inside", () => {
    const next = applied(doc, drawnFrameOps(doc, nid("f"), { x: -10, y: -10, w: 180, h: 200 }));
    expect(next.heldBy(nid("f"))).toEqual(["under", "a"]);
    expect(next.get(nid("t"))).not.toHaveProperty("frameId");
  });

  it("styles the words among what is chosen", () => {
    expect(styleOps(doc, ids("a", "t"), { size: "xl", muted: false })).toEqual([
      { op: "set", id: "t", set: { text: { size: "xl" } } },
    ]);
  });
});

describe("sizes by the keys", () => {
  const picture = new BoardDoc(
    new Map([
      [nid("p"), thing("p", { w: 200, h: 100, item: { itemId: iid("i") } })],
      [nid("c"), thing("c", { x: 300, w: 100, h: 50 })],
      [nid("a"), thing("a", { x: 0, y: 200, w: 50, h: 40, arrow: { start: "top_left", bend: 0 } })],
    ]),
    new Map([[iid("i"), item("i", 200, 100)]]),
  );
  const size = (which: string[], dx: number, dy: number) =>
    applied(
      picture,
      sizeOps(picture, ids(...which), dx, dy, (n) => n),
    );

  it("keep a picture's shape, move a color's edge and an arrow's head", () => {
    expect(size(["p"], 20, 0).get(nid("p"))).toMatchObject({ w: 220, h: 110 });
    expect(size(["c"], 0, 10).get(nid("c"))).toMatchObject({ w: 100, h: 60 });
    expect(size(["a"], -60, 0).get(nid("a"))).toMatchObject({
      x: -10,
      w: 10,
      arrow: { start: "top_right" },
    });
  });

  it("change several in step from their top left", () => {
    const next = size(["p", "c"], 40, 0);
    expect(next.get(nid("p"))).toMatchObject({ x: 0, w: 220, h: 110 });
    expect(next.get(nid("c"))).toMatchObject({ x: 330, w: 110 });
  });
});

describe("a picture's own colors", () => {
  it("make a row under it, no wider than it is", () => {
    const boxes = swatchBoxes(5, { x: 10, y: 0, w: 300, h: 200 });
    expect(boxes[0]).toMatchObject({ x: 10, y: 216 });
    expect((boxes[4]?.x ?? 0) + (boxes[4]?.w ?? 0)).toBeCloseTo(310, 6);
    expect(swatchBoxes(1, { x: 100, y: 100 })).toEqual([{ x: 63, y: 49, w: 74, h: 102 }]);
  });
});
