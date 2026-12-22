import { describe, expect, it } from "vitest";
import { newBoxes, placeBeside } from "./carry.ts";
import { item } from "./testing/gen.ts";

const b = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

describe("things brought in", () => {
  it("come as large as the core makes a new item, several in tidy rows", () => {
    expect(newBoxes([item("a", 400, 300)])).toEqual([b(0, 0, 400, 300)]);
    const boxes = newBoxes([item("a", 400, 300), item("b", 300, 400), { width: 0, height: 0 }]);
    expect(boxes).toHaveLength(3);
    expect(boxes[0]).toMatchObject({ x: 0, y: 0 });
  });

  it("take their place in a column, as wide as it is, or in a row, as high", () => {
    const column = [b(0, 0, 300, 500)];
    const under = placeBeside(b(-30, 520, 400, 200), column, 16, 40);
    expect(under?.box).toEqual(b(0, 516, 300, 150));
    expect(under?.lines.map((l) => l.at)).toEqual([0, 300]);
    const next = placeBeside(b(320, 40, 280, 400), column, 16, 40);
    expect(next?.box).toEqual(b(316, 0, 350, 500));
  });

  it("keep their size when that would change it too much, and never cover anything", () => {
    const column = [b(0, 0, 100, 500)];
    expect(placeBeside(b(-150, 516, 400, 200), column, 16, 40)).toBeNull();
    const taken = [b(0, 0, 300, 500), b(0, 516, 300, 90)];
    expect(placeBeside(b(0, 520, 310, 200), taken, 16, 20)).toBeNull();
    expect(placeBeside(b(0, 700, 310, 200), [b(0, 0, 300, 500)], 16, 40)).toBeNull();
  });
});
