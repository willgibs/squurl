import { describe, expect, it } from "vitest";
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

describe("places kept for what is being saved", () => {
  it("stand where they were dropped, else together around the middle", () => {
    const landing = { boxes: [{ x: 10, y: 20, w: 200, h: 100 }] };
    const [dropped] = new Places([wide], letters(), landing, middle).shown();
    expect(dropped).toMatchObject({ op: "add", node: { id: "a", x: 10, y: 20, w: 200, h: 100 } });
    const [pasted] = new Places([wide], letters(), null, middle).shown();
    const n = pasted?.op === "add" ? pasted.node : null;
    expect((n?.x ?? 0) + (n?.w ?? 0) / 2).toBeCloseTo(500, 0);
    expect((n?.y ?? 0) + (n?.h ?? 0) / 2).toBeCloseTo(400, 0);
  });

  it("each go to their own item, and one that did not come moves nothing", () => {
    const places = new Places([wide, tall, wide], letters(), null, middle);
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
    const places = new Places([{ width: 0, height: 0 }], letters(), null, middle);
    const [filled] = places.filled([item("one", 300, 600)]);
    const box = filled?.box ?? { x: 0, y: 0, w: 1, h: 1 };
    expect(box.w / box.h).toBeCloseTo(0.5, 2);
    expect(box.x + box.w / 2).toBeCloseTo(500, 0);
    expect(places.filled([null])).toEqual([]);
  });

  it("hold more than was expected, or less", () => {
    const places = new Places([wide], letters(), null, middle);
    expect(places.filled([])).toEqual([]);
    // Two came where one was seen on its way: neither may be lost.
    const both = places.filled([item("one", 600, 300), item("two", 600, 300)]);
    expect(both.map((f) => f.id)).toEqual(["a", "b"]);
  });
});
