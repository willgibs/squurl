import { describe, expect, it } from "vitest";
import { computeLayout, type LayoutRow } from "../grid/index.ts";
import { fitAbout, type StartPlace, startPlaces } from "./startLayout.ts";

const GRID = { columns: 4, gap: 16, width: 964, plain: { height: 104 } };
const BAND = { width: 1168, height: 332 };
const row = (id: string, w: number, h: number): LayoutRow<string> => [id, w, h, 0x888888];
/** Rows of many shapes: tall, wide, square, and one of each extreme. */
const shapes = [
  [468, 1400],
  [1400, 628],
  [900, 900],
  [40, 4000],
  [4000, 40],
  [700, 1000],
] as const;
const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const [w, h] = shapes[i % shapes.length] as readonly [number, number];
    return row(`i${i}`, w, h);
  });
const all = () => true;
const standing = (places: (StartPlace | null)[]) => places.filter((p) => p !== null);

describe("the start's pictures", () => {
  it("stand in the columns their grid has them in, whatever their shapes", () => {
    const list = rows(40);
    const places = startPlaces(list, GRID, BAND, all);
    const { colOf } = computeLayout(list, GRID.columns, GRID.gap, GRID.width);
    expect(places.map((p) => p?.column)).toEqual([...colOf.slice(0, list.length)]);
    // The band is wider than the grid, so its columns are too, edge to edge.
    expect(Math.min(...standing(places).map((p) => p.x))).toBe(0);
    expect(Math.max(...standing(places).map((p) => p.x + p.w))).toBe(BAND.width);
  });

  it("stand in those columns too where the first of the list are notes, long and short", () => {
    const text = (amount: number, w: number) => amount + w / 10;
    const plain = { height: 104, text };
    const list = rows(40).map((r, i) => (i % 3 ? r : ([r[0], 0, 0, null, 90 * (i % 7)] as const)));
    const places = startPlaces(list, { ...GRID, plain }, BAND, (i) => i % 3 !== 0);
    const { colOf } = computeLayout(list, GRID.columns, GRID.gap, GRID.width, plain);
    places.forEach((p, i) => {
      expect(p?.column).toBe(i % 3 ? colOf[i] : undefined);
    });
  });

  it("follow each other down a column with the grid's gap, from uneven tops", () => {
    const places = standing(startPlaces(rows(40), GRID, BAND, all));
    const tops: number[] = [];
    for (let c = 0; c < GRID.columns; c++) {
      const column = places.filter((p) => p.column === c);
      tops.push(column[0]?.y ?? -1);
      column.slice(1).forEach((p, i) => {
        const above = column[i] as StartPlace;
        expect(p.y).toBe(above.y + above.h + GRID.gap);
      });
    }
    expect(new Set(tops).size).toBe(GRID.columns);
    expect(Math.min(...tops)).toBe(0);
    expect(Math.max(...tops)).toBeLessThan(BAND.height / 4);
  });

  it("reach the window's foot, however few or short they are", () => {
    for (const list of [[row("a", 4000, 40)], rows(3), [row("a", 1400, 600), row("b", 900, 900)]]) {
      const places = standing(startPlaces(list, GRID, BAND, all));
      expect(places).toHaveLength(list.length);
      for (const p of places) {
        const last = places.filter((o) => o.column === p.column).at(-1) as StartPlace;
        expect(last.y + last.h).toBeGreaterThan(BAND.height);
      }
    }
  });

  it("stand together in the middle when there are fewer than the columns", () => {
    const [a, b] = standing(startPlaces(rows(2), GRID, BAND, all));
    const left = a?.x ?? 0;
    const right = BAND.width - ((b?.x ?? 0) + (b?.w ?? 0));
    expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
    expect(left).toBeGreaterThan(0);
  });

  it("leave out a row without a picture and close its place", () => {
    const list = [row("a", 900, 900), row("note", 0, 0), ...rows(6)];
    const places = startPlaces(list, GRID, BAND, (i) => i !== 1);
    expect(places[1]).toBeNull();
    expect(standing(places)).toHaveLength(7);
    expect(startPlaces(list, GRID, BAND, () => false).every((p) => p === null)).toBe(true);
    expect(startPlaces([], GRID, BAND, all)).toEqual([]);
  });

  it("have smaller steps in a low window", () => {
    const low = standing(startPlaces(rows(40), GRID, { width: 688, height: 160 }, all));
    const tops = [0, 1, 2, 3].map((c) => low.find((p) => p.column === c)?.y ?? -1);
    expect(tops).toEqual([0, 29, 11, 20]);
  });
});

it("a first save is shown whole in its box, about the point", () => {
  const tall = fitAbout({ x: 600, y: 300 }, { w: 400, h: 300 }, { w: 200, h: 600 });
  expect(tall).toEqual({ x: 550, y: 150, w: 100, h: 300 });
  const wide = fitAbout({ x: 600, y: 300 }, { w: 400, h: 300 }, { w: 800, h: 200 });
  expect(wide).toEqual({ x: 400, y: 250, w: 400, h: 100 });
});
