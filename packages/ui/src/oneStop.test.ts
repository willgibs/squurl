import { expect, test } from "vitest";
import { inRows } from "./inRows.ts";
import { along } from "./oneStop.ts";

test("two arrows, Home and End go through a list, which stays at its ends", () => {
  const go = along("ArrowUp", "ArrowDown");
  expect(["ArrowUp", "ArrowDown", "Home", "End"].map((k) => go(k, 1, 4))).toEqual([0, 2, 0, 3]);
  expect(go("ArrowUp", 0, 4)).toBe(0);
  expect(go("ArrowDown", 3, 4)).toBe(3);
  expect(["ArrowLeft", "ArrowRight", "Tab", "a"].map((k) => go(k, 1, 4))).toEqual([
    null,
    null,
    null,
    null,
  ]);
});

test("a round list goes on at the other end", () => {
  const go = along("ArrowLeft", "ArrowRight", true);
  expect(go("ArrowLeft", 0, 3)).toBe(2);
  expect(go("ArrowRight", 2, 3)).toBe(0);
});

test("rows of two: up and down keep to the column, left and right to the row", () => {
  const go = inRows(2);
  // The third row's second control, of four rows.
  const from = (k: string) => go(k, 5, 8);
  expect(["ArrowUp", "ArrowDown", "ArrowLeft", "Home", "End"].map(from)).toEqual([3, 7, 4, 1, 7]);
  expect(from("ArrowRight")).toBe(5);
  expect(go("ArrowUp", 1, 8)).toBe(1);
  expect(go("ArrowDown", 6, 8)).toBe(6);
  expect(from("Tab")).toBeNull();
});
