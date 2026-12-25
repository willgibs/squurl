import { expect, test } from "vitest";
import { Cells, cellOf, runsOf, sheetsFor, shownPart } from "./sheets.ts";

const AREA = 1220 * 836;

test.each([12, 60, 300, 8000, 50_000, 100_000])("%i things take under 100 MB", (n) => {
  const s = sheetsFor(n, AREA / n, 2);
  expect(s.bytes).toBeLessThan(100_000_000);
  expect(s.sheets * s.along ** 2).toBeGreaterThanOrEqual(n);
});

test("cells lie beside one another and go on to the next sheet", () => {
  const s = sheetsFor(8000, AREA / 8000, 2);
  expect(cellOf(s, 0)).toEqual({ sheet: 0, x: 0, y: 0 });
  expect(cellOf(s, s.along)).toEqual({ sheet: 0, x: 0, y: s.cell });
  expect(cellOf(s, s.along ** 2)).toEqual({ sheet: 1, x: 0, y: 0 });
});

test("a picture is cut from its middle, a page from its top", () => {
  expect(shownPart({ w: 200, h: 100 }, 1)).toEqual({ x: 50, y: 0, w: 100, h: 100 });
  expect(shownPart({ w: 100, h: 400 }, 0.5)).toEqual({ x: 0, y: 100, w: 100, h: 200 });
  expect(shownPart({ w: 100, h: 400 }, 0.5, true)).toEqual({ x: 0, y: 0, w: 100, h: 200 });
});

test("a thing keeps its cell while others come and go, and a cell is given to one at a time", () => {
  const cells = new Cells<string>();
  const first = cells.give(["a", "b", "c", "d"]);
  expect([...first.cells]).toEqual([0, 1, 2, 3]);
  expect(first.fresh).toEqual([0, 1, 2, 3]);
  // b goes, two come, and the order is another.
  const next = cells.give(["x", "d", "a", "y", "c"]);
  expect([...next.cells]).toEqual([1, 3, 0, 4, 2]);
  expect(next.fresh).toEqual([0, 3]);
  expect([first.gone, next.gone]).toEqual([[], [1]]);
  expect(cells.most).toBe(5);
  expect(new Set(next.cells).size).toBe(5);
});

test("runs end at a gap and at the end of a sheet's row", () => {
  const cells = Float32Array.from([6, 7, 8, 9, 20, 3]);
  expect(runsOf([0, 1, 2, 3, 4, 5], cells, 8)).toEqual([[5], [0, 1], [2, 3], [4]]);
  expect(runsOf([], cells, 8)).toEqual([]);
});
