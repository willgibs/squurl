import { describe, expect, it } from "vitest";
import { readingFolds } from "./railFoot.ts";

describe("the reading note's one-line form", () => {
  it("folds when the list would keep fewer than three rows, and not before", () => {
    // 94 px of rows and 8 px of padding is 102 px of list.
    expect(readingFolds(102, 35, false)).toBe(false);
    expect(readingFolds(101, 35, false)).toBe(true);
  });
  it("judges a folded note by the room it would leave unfolded, so it does not flap", () => {
    // Folded, the list gained 35 px: it unfolds only when it still has 102 px unfolded.
    expect(readingFolds(136, 35, true)).toBe(true);
    expect(readingFolds(137, 35, true)).toBe(false);
  });
});
