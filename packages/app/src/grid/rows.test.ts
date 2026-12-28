import { describe, expect, it } from "vitest";
import type { LayoutRow } from "./layout.ts";
import { itemsIn, RowStore } from "./rows.ts";

const row = (id: string): LayoutRow<string> => [id, 100, 50, 0];
const stack = (...ids: [string, ...string[]]): LayoutRow<string> => [
  ids[0],
  100,
  50,
  0,
  undefined,
  undefined,
  ids.map(row),
];
const store = (...rows: LayoutRow<string>[]) => {
  const s = new RowStore<string>();
  s.append(rows);
  return s;
};

describe("rows with stacks among them", () => {
  const rows = [row("a"), stack("b1", "b2", "b3"), row("c"), stack("d1", "d2")];

  it("count cards and items apart", () => {
    const s = store(...rows);
    expect([s.count, s.items, itemsIn(rows)]).toEqual([4, 7, 7]);
    s.clear();
    expect([s.count, s.items, s.indexOf("b2")]).toEqual([0, 0, -1]);
  });

  it("find every item of a stack at its card", () => {
    const s = store(...rows);
    expect(["a", "b1", "b3", "c", "d2", "nowhere"].map((id) => s.indexOf(id))).toEqual([
      0, 1, 1, 2, 3, -1,
    ]);
    expect(s.idsAt(1)).toEqual(["b1", "b2", "b3"]);
    expect(s.idsAt(2)).toEqual(["c"]);
    expect(s.idsAt(9)).toEqual([]);
    expect(s.ids()).toEqual(["a", "b1", "b2", "b3", "c", "d1", "d2"]);
  });

  it("step from item to item, into a stack and out of it", () => {
    const s = store(...rows);
    expect(["a", "b1", "b3", "c", "d2"].map((id) => s.placeOf(id))).toEqual([0, 1, 3, 4, 6]);
    expect(s.itemFrom("a", 1)).toBe("b1");
    expect(s.itemFrom("b3", 1)).toBe("c");
    expect(s.itemFrom("c", -2)).toBe("b2");
    expect(s.itemFrom("d2", 5)).toBe("d2");
  });

  it("are what they were where there is no stack", () => {
    const s = store(row("a"), row("c"));
    expect([s.count, s.items, s.placeOf("c"), s.itemFrom("a", 1)]).toEqual([2, 2, 1, "c"]);
  });
});
