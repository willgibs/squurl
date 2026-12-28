import { expect, test } from "vitest";
import { makerOf, makersOf } from "./maker.ts";

test("a maker's name is a stranger's text: seen as it is written, on one line, without tricks", () => {
  expect(makerOf({ author: "Lena Orsund" })).toBe("Lena Orsund");
  expect(makerOf({ author: "Lena\u202e\nOrsund\u200b" })).toBe("Lena Orsund");
  expect(makerOf({ author: "<b>Lena</b>" })).toBe("<b>Lena</b>");
  expect(makerOf({ author: " \u200b" })).toBe("");
  expect(makerOf({})).toBe("");
});

test("the makers of several: who made most comes first, and nobody last", () => {
  const items = ["Ada", undefined, "Lena", undefined, undefined, "Lena"].map((author) =>
    author === undefined ? {} : { author },
  );
  expect(makersOf(items)).toEqual([
    { name: "Lena", count: 2 },
    { name: "Ada", count: 1 },
    { name: "", count: 3 },
  ]);
});
