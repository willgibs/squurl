import { describe, expect, it } from "vitest";
import { searchButtonName, searchCount, toolbarFold } from "./toolbarFold.ts";

// Places 254, gaps 12, the actions capsule 158 with Add's word and 32 for each button more.
const parts = (bar: number, searches = true, everything = 0) => ({
  bar,
  places: 254,
  gap: 12,
  actions: 158 + everything,
  everything,
  searches,
});
/** What has folded, in words. */
const folds = (bar: number, searches = true, everything = 0) =>
  Object.entries(toolbarFold(parts(bar, searches, everything)))
    .filter(([, is]) => is)
    .map(([what]) => what);

describe("the toolbar's fold points", () => {
  it("folds the search under places + gap + 200 + gap + actions (636)", () => {
    expect(folds(636)).toEqual([]);
    expect(folds(635.5)).toEqual(["search"]);
  });

  it("drops Add's word under places + gap + 40 + gap + actions (476)", () => {
    expect(folds(476)).toEqual(["search"]);
    expect(folds(475.5)).toEqual(["search", "add"]);
  });

  it("where nothing is searched, drops New Board's word once the two capsules do not fit", () => {
    expect(folds(436, false)).toEqual([]);
    expect(folds(435.5, false)).toEqual(["add"]);
  });

  it("the buttons of everything step aside before Add loses its word", () => {
    expect(folds(668, true, 32)).toEqual([]);
    expect(folds(667.5, true, 32)).toEqual(["search"]);
    expect(folds(508, true, 32)).toEqual(["search"]);
    expect(folds(507.5, true, 32)).toEqual(["search", "everything"]);
    // Without them it folds where it always did.
    expect(folds(476, true, 32)).toEqual(["search", "everything"]);
    expect(folds(475.5, true, 32)).toEqual(["search", "everything", "add"]);
  });

  it("gives the same answer whichever way the toolbar is resized", () => {
    // Only widths that folding does not change go in, so a width has one answer.
    const widths = [700, 636, 600, 476, 400];
    const down = widths.map((w) => folds(w, true, 64));
    const up = [...widths].reverse().map((w) => folds(w, true, 64));
    expect(up.reverse()).toEqual(down);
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
