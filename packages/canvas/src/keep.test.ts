import { describe, expect, it } from "vitest";
import { boxesAround, type Carried } from "./carry.ts";
import { Places } from "./keep.ts";
import type { NodeID } from "./model.ts";
import { item } from "./testing/gen.ts";

const letters = () => {
  let n = 0;
  return () => "abcdef"[n++] as NodeID;
};
const middle = { x: 500, y: 400 };
const wide = { width: 600, height: 300 };
const tall = { width: 300, height: 600 };
const kept = (things: Carried[]) => new Places(things, letters(), boxesAround(things, middle));

describe("places kept for what is being saved", () => {
  it("stand where they are put", () => {
    const [place] = new Places([wide], letters(), [{ x: 10, y: 20, w: 200, h: 100 }]).shown();
    expect(place).toMatchObject({ op: "add", node: { id: "a", x: 10, y: 20, w: 200, h: 100 } });
  });

  it("each go to their own item, and one that did not come moves nothing", () => {
    const places = kept([wide, tall, wide]);
    const boxes = places.shown().map((op) => (op.op === "add" ? op.node : null));
    const filled = places.filled([item("one", 600, 300), null, item("three", 1200, 600)]);
    expect(filled.map((f) => [f.id, f.item.id])).toEqual([
      ["a", "one"],
      ["c", "three"],
    ]);
    expect(filled[0]?.box).toMatchObject({ x: boxes[0]?.x, w: boxes[0]?.w });
    expect(filled[1]?.box).toMatchObject({ x: boxes[2]?.x, y: boxes[2]?.y });
  });

  it("take the shape of what came when it is another, around the same middle", () => {
    const places = kept([{ width: 0, height: 0 }]);
    const [filled] = places.filled([item("one", 300, 600)]);
    const box = filled?.box ?? { x: 0, y: 0, w: 1, h: 1 };
    expect(box.w / box.h).toBeCloseTo(0.5, 2);
    expect(box.x + box.w / 2).toBeCloseTo(500, 0);
    expect(places.filled([null])).toEqual([]);
  });

  it("hold more than was expected, or less", () => {
    const places = kept([wide]);
    expect(places.filled([])).toEqual([]);
    // Two came where one was seen on its way: neither may be lost.
    const both = places.filled([item("one", 600, 300), item("two", 600, 300)]);
    expect(both.map((f) => f.id)).toEqual(["a", "b"]);
  });
});
