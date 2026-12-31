import { expect, test } from "vitest";
import { takes } from "./takes.ts";

test("a drag takes the thing that is held, and what is chosen only with it", () => {
  const chosen = new Set([2, 0]);
  expect(takes(3, chosen, null)).toEqual([0, 2]);
  expect(takes(3, chosen, 2)).toEqual([0, 2]);
  expect(takes(3, chosen, 1)).toEqual([1]);
  expect(takes(3, new Set(), 1)).toEqual([1]);
  expect(takes(3, new Set(), null)).toEqual([0, 1, 2]);
});
