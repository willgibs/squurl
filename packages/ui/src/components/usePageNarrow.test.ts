import { describe, expect, it } from "vitest";
import { PAGE_ONE_COLUMN_BELOW, pageFold, ROWS_STACKED_BELOW } from "./usePageNarrow.ts";

describe("pageFold", () => {
  it("is one column below the measured width and two from it up", () => {
    expect(PAGE_ONE_COLUMN_BELOW).toBe(916);
    expect(pageFold(915.5).narrow).toBe(true);
    expect(pageFold(916)).toEqual({ narrow: false, stacked: false });
    expect(pageFold(996)).toEqual({ narrow: false, stacked: false }); // the stories' 1280
  });

  it("puts a row's control under its name below the second measured width", () => {
    expect(ROWS_STACKED_BELOW).toBe(516);
    expect(pageFold(436)).toEqual({ narrow: true, stacked: true }); // the window at its smallest
    expect(pageFold(515.5).stacked).toBe(true);
    expect(pageFold(516)).toEqual({ narrow: true, stacked: false });
  });

  it("leaves a page not laid out yet as drawn", () => {
    expect(pageFold(0)).toEqual({ narrow: false, stacked: false });
  });
});
