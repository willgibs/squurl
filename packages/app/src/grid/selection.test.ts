import { describe, expect, it } from "vitest";
import {
  clickSelect,
  dragSelection,
  keyboardSelect,
  lassoSelect,
  Selection,
  type SelectionState,
} from "./selection.ts";

const idAt = (i: number) => `itm_${i}`;
const none = (): SelectionState<string> => ({ selection: Selection.none(), anchor: -1 });
const plain = { toggle: false, shift: false };
const cmd = { toggle: true, shift: false };
const shift = { toggle: false, shift: true };
const cmdShift = { toggle: true, shift: true };

describe("Selection", () => {
  it("select all is symbolic and supports exceptions", () => {
    const all = Selection.everything<string>();
    expect(all.size(50_000)).toBe(50_000);
    const less = all.toggle("itm_3");
    expect(less.has("itm_3")).toBe(false);
    expect(less.has("itm_4")).toBe(true);
    expect(less.size(50_000)).toBe(49_999);
    expect(less.toggle("itm_3").size(50_000)).toBe(50_000);
    expect(less.union(["itm_3"]).has("itm_3")).toBe(true);
  });

  it("toArray returns ids in query order", () => {
    const ids = [0, 1, 2, 3, 4].map(idAt);
    expect(Selection.of(["itm_3", "itm_1"]).toArray(ids)).toEqual(["itm_1", "itm_3"]);
    expect(Selection.everything<string>().toggle("itm_2").toArray(ids)).toEqual([
      "itm_0",
      "itm_1",
      "itm_3",
      "itm_4",
    ]);
  });
});

describe("a stack", () => {
  const cards = [["a"], ["b1", "b2", "b3"], ["c"]];
  const at = (i: number) => cards[i] ?? [];
  const ids = cards.flat();

  it("is selected and let go as one, by a press and by Cmd", () => {
    let s = clickSelect(none(), 1, at, plain);
    expect(s.selection.toArray(ids)).toEqual(["b1", "b2", "b3"]);
    s = clickSelect(s, 0, at, cmd);
    expect(s.selection.size(ids.length)).toBe(4);
    s = clickSelect(s, 1, at, cmd);
    expect(s.selection.toArray(ids)).toEqual(["a"]);
  });

  it("of which a part was selected is selected whole by Cmd", () => {
    const s = clickSelect({ selection: Selection.of(["b2"]), anchor: 1 }, 1, at, cmd);
    expect(s.selection.toArray(ids)).toEqual(["b1", "b2", "b3"]);
  });

  it("is whole in a range, for the keyboard and for a drag", () => {
    const from = clickSelect(none(), 0, at, plain);
    expect(clickSelect(from, 1, at, shift).selection.toArray(ids)).toEqual(["a", "b1", "b2", "b3"]);
    expect(keyboardSelect(from, 1, at, plain).selection.toArray(ids)).toEqual(["b1", "b2", "b3"]);
    expect(dragSelection("b1", Selection.of(["a"]), at(1)).toArray(ids)).toEqual([
      "b1",
      "b2",
      "b3",
    ]);
  });
});

describe("click selection", () => {
  it("plain click selects only that item", () => {
    const s = clickSelect({ selection: Selection.of(["itm_9"]), anchor: 9 }, 2, idAt, plain);
    expect(s.selection.toArray([2, 9].map(idAt))).toEqual(["itm_2"]);
    expect(s.anchor).toBe(2);
  });

  it("Cmd-click toggles and moves the anchor", () => {
    let s = clickSelect(none(), 2, idAt, plain);
    s = clickSelect(s, 5, idAt, cmd);
    expect(s.selection.size(10)).toBe(2);
    s = clickSelect(s, 2, idAt, cmd);
    expect(s.selection.has("itm_2")).toBe(false);
    expect(s.anchor).toBe(2);
  });

  it("Shift-click selects the range from the anchor, either direction", () => {
    let s = clickSelect(none(), 5, idAt, plain);
    s = clickSelect(s, 8, idAt, shift);
    expect(s.selection.toArray(Array.from({ length: 10 }, (_, i) => idAt(i)))).toEqual([
      "itm_5",
      "itm_6",
      "itm_7",
      "itm_8",
    ]);
    s = clickSelect(s, 3, idAt, shift);
    expect(s.selection.size(10)).toBe(3);
    expect(s.anchor).toBe(5);
  });

  it("Cmd-Shift-click adds the range to the selection", () => {
    let s = clickSelect(none(), 0, idAt, plain);
    s = clickSelect(s, 5, idAt, cmd);
    s = clickSelect(s, 7, idAt, cmdShift);
    expect(s.selection.toArray(Array.from({ length: 10 }, (_, i) => idAt(i)))).toEqual([
      "itm_0",
      "itm_5",
      "itm_6",
      "itm_7",
    ]);
  });

  it("Shift-click with no anchor acts like a plain click", () => {
    const s = clickSelect(none(), 4, idAt, shift);
    expect(s.selection.toArray([4].map(idAt))).toEqual(["itm_4"]);
    expect(s.anchor).toBe(4);
  });
});

describe("keyboard selection", () => {
  it("plain moves select, Shift extends, Cmd moves focus only", () => {
    let s = keyboardSelect(none(), 3, idAt, plain);
    expect(s.anchor).toBe(3);
    s = keyboardSelect(s, 6, idAt, shift);
    expect(s.selection.size(10)).toBe(4);
    const same = keyboardSelect(s, 9, idAt, cmd);
    expect(same).toBe(s);
  });
});

describe("lasso selection", () => {
  it("replaces or adds", () => {
    const base = Selection.of(["a"]);
    expect(lassoSelect(base, ["b", "c"], false).toArray(["a", "b", "c"])).toEqual(["b", "c"]);
    expect(lassoSelect(base, ["b", "c"], true).toArray(["a", "b", "c"])).toEqual(["a", "b", "c"]);
  });
});

describe("what a drag carries", () => {
  const ids = ["a", "b", "c", "d"];
  it("a selected card carries the whole selection", () => {
    const sel = Selection.of(["a", "c"]);
    expect(dragSelection("c", sel)).toBe(sel);
    const all = Selection.everything<string>().toggle("d");
    expect(dragSelection("b", all).toArray(ids)).toEqual(["a", "b", "c"]);
  });
  it("a card beside the selection travels alone and the selection stays", () => {
    const sel = Selection.of(["a", "c"]);
    expect(dragSelection("b", sel).toArray(ids)).toEqual(["b"]);
    expect(sel.toArray(ids)).toEqual(["a", "c"]);
    expect(dragSelection("d", Selection.everything<string>().toggle("d")).toArray(ids)).toEqual([
      "d",
    ]);
    expect(dragSelection("a", Selection.none<string>()).toArray(ids)).toEqual(["a"]);
  });
});
