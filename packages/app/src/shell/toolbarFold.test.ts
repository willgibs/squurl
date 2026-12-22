import { describe, expect, it } from "vitest";
import { searchButtonName, searchCount, toolbarFold } from "./toolbarFold.ts";

// Round 15's numbers: places 254, gaps 12, the actions capsule 158 with Add's word.
const parts = (bar: number, searches = true) => ({
  bar,
  places: 254,
  gap: 12,
  actions: 158,
  searches,
});

describe("the toolbar's fold points", () => {
  it("folds the search under places + gap + 200 + gap + actions (636)", () => {
    expect(toolbarFold(parts(636))).toEqual({ search: false, add: false });
    expect(toolbarFold(parts(635.5))).toEqual({ search: true, add: false });
  });

  it("drops Add's word under places + gap + 40 + gap + actions (476)", () => {
    expect(toolbarFold(parts(476))).toEqual({ search: true, add: false });
    expect(toolbarFold(parts(475.5))).toEqual({ search: true, add: true });
  });

  it("where nothing is searched, drops New Board's word once the two capsules do not fit", () => {
    expect(toolbarFold(parts(436, false))).toEqual({ search: false, add: false });
    expect(toolbarFold(parts(435.5, false))).toEqual({ search: false, add: true });
  });

  it("gives the same answer whichever way the toolbar is resized", () => {
    // Only widths that folding does not change go in, so a width has one answer.
    const down = [700, 636, 600, 476, 400].map((w) => toolbarFold(parts(w)));
    const up = [400, 476, 600, 636, 700].map((w) => toolbarFold(parts(w))).reverse();
    expect(up).toEqual(down);
  });
});

describe("the folded search's count", () => {
  it("counts each chip, and the words as one more", () => {
    expect(searchCount(0, "")).toBe(0);
    expect(searchCount(0, "  ")).toBe(0);
    expect(searchCount(0, "poster")).toBe(1);
    expect(searchCount(2, "")).toBe(2);
    expect(searchCount(2, "poster grid")).toBe(3);
    expect(searchCount(8, "x")).toBe(9);
  });

  it("names the button by what it holds", () => {
    expect(searchButtonName(0)).toBe("Search");
    expect(searchButtonName(1)).toBe("Search, 1 condition");
    expect(searchButtonName(3)).toBe("Search, 3 conditions");
  });
});
