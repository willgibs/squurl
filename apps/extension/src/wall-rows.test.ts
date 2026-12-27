import { describe, expect, test } from "vitest";
import { beside, GAP, rowHeight, SHAPES, wallOf } from "./wall-rows.ts";

const WIDTH = 612;
const shapes = (count: number) =>
  Array.from({ length: count }, (_, i) => [1.5, 0.75, 1, 1.78, 0.67][i % 5] as number);

describe("the wall", () => {
  test.each([1, 2, 3, 5, 13, 40, 400])(
    "of %i: every row but a short last one ends at the edge",
    (count) => {
      const { places, height } = wallOf(shapes(count), WIDTH);
      expect(places).toHaveLength(count);
      const rows = [...new Set(places.map((place) => place.row))].map((row) =>
        places.filter((place) => place.row === row),
      );
      for (const [row, own] of rows.entries()) {
        const last = own.at(-1);
        const end = (last?.left ?? 0) + (last?.width ?? 0);
        if (row < rows.length - 1) expect(end).toBe(WIDTH);
        else expect(end).toBeLessThanOrEqual(WIDTH);
        expect(new Set(own.map((place) => `${place.top} ${place.height}`)).size).toBe(1);
        for (const [index, place] of own.entries()) {
          const before = own[index - 1];
          expect(place.left).toBe(before === undefined ? 0 : before.left + before.width + GAP);
        }
        // Never far from the height that so many ask for.
        expect(own[0]?.height).toBeGreaterThan(rowHeight(count) * 0.55);
        expect(own[0]?.height).toBeLessThan(rowHeight(count) * 1.6);
      }
      expect(height).toBe(Math.max(...places.map((place) => place.top + place.height)));
    },
  );

  test("three alike stand in one row rather than two and one", () => {
    expect(new Set(wallOf([1.5, 1.5, 1.5], WIDTH).places.map((place) => place.row)).size).toBe(1);
  });

  test("no shape takes more room than it is given", () => {
    const { places } = wallOf([40, 0.02, 1, 1, 1, 1, 1, 1], WIDTH);
    for (const { width, height } of places) {
      expect(width / height).toBeLessThan(SHAPES.wide * 1.1);
      expect(width / height).toBeGreaterThan(SHAPES.tall * 0.9);
    }
  });

  test("none at all", () => {
    expect(wallOf([], WIDTH)).toEqual({ places: [], height: 0 });
  });
});

test("up and down go to the one that stands under it, and stay at the ends", () => {
  const { places } = wallOf(new Array(40).fill(1), WIDTH);
  const across = places.filter((place) => place.row === 0).length;
  expect(beside(places, 1, 1)).toBe(across + 1);
  expect(beside(places, across + 1, -1)).toBe(1);
  expect(beside(places, 1, -1)).toBe(1);
  expect(beside(places, 39, 1)).toBe(39);
});
