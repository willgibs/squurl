import type { ItemID } from "@squurl/api/types";
import { expect, test } from "vitest";
import type { LayoutRow } from "../grid/layout.ts";
import { flown } from "./flight.ts";
import { layWall, wallRect } from "./layout.ts";
import { byLikeness, byTime } from "./orders.ts";
import { type Stretch, stretchesOf, timeNames, yearEnds } from "./times.ts";

const BOX = { w: 1200, h: 800 };
const rows = (count: number, words = 0) =>
  Array.from({ length: count + words }, (_, i): LayoutRow<ItemID> => {
    const shape = 600 + ((i * 7919) % 900);
    return [`i${i}` as ItemID, i < count ? 800 : 0, i < count ? shape : 0, (i * 40503) % 0xffffff];
  });
const shape = ([, w, h]: LayoutRow<ItemID>) => (h ? w / h : 1.25);
const pictured = ([, w]: LayoutRow<ItemID>) => w > 0;

test.each([140, 5000])("by likeness what follows in the order of %i lies near on the wall", (n) => {
  const wall = layWall(byLikeness(rows(n), pictured, shape), BOX);
  const middle = (i: number) => {
    const r = wallRect(wall, i);
    return [r.x + r.w / 2, r.y + r.h / 2] as const;
  };
  const steps = Array.from({ length: n - 1 }, (_, i) => {
    const [[ax, ay], [bx, by]] = [middle(i), middle(i + 1)];
    return Math.hypot(ax - bx, ay - by);
  }).sort((a, b) => a - b);
  const side = Math.sqrt((BOX.w * BOX.h) / n);
  // A column is filled to its foot, so that some move up or down in it.
  expect(steps[n >> 1]).toBeLessThan(2 * side);
  expect(steps[Math.floor(n * 0.9)]).toBeLessThan(BOX.w / 6);
});

test("by likeness what has no picture stands after all that have one", () => {
  const wall = layWall(byLikeness(rows(120, 24), pictured, shape), BOX);
  const first = Math.min(...Array.from({ length: 24 }, (_, i) => wall.columnOf[120 + i] as number));
  const last = Math.max(...Array.from({ length: 120 }, (_, i) => wall.columnOf[i] as number));
  expect(first).toBeGreaterThan(last);
});

test.each([
  [1, 300],
  [299, 300],
  [2, 4, 300],
  [150, 298, 299, 300],
])("a part too small for a column stands in one with its neighbor: up to %i, %i …", (...parts) => {
  const wall = layWall(byTime(rows(300), parts, shape), BOX, 24);
  expect([...wall.columns.flatMap((c) => [...c])].sort((a, b) => a - b)).toEqual(
    Array.from({ length: 300 }, (_, i) => i),
  );
  for (let i = 0; i < 300; i++) expect(wallRect(wall, i).h).toBeGreaterThan(5);
  const { x, w } = wallRect(wall, wall.columns.at(-1)?.[0] as number);
  expect(x + w).toBeCloseTo(BOX.w, 0);
});

/** Rows saved on days this far from the first, in days. */
const when = (days: readonly number[]) => {
  let asked = 0;
  const ask = async (some: readonly number[]) => {
    expect(some.length).toBeLessThanOrEqual(200);
    asked++;
    return some.map((r) => new Date(2021, 0, 5 + (days[r] as number), 12));
  };
  return { ask, asked: () => asked };
};

test("each year begins a column of its own, and its name stands over that", async () => {
  // Five years, more of it later.
  const days = Array.from({ length: 6000 }, (_, i) => Math.floor(1800 * Math.sqrt(i / 6000)));
  const { ask, asked } = when(days);
  const found = await stretchesOf(days.length, ask);
  expect(asked()).toBeLessThan(12);
  expect(found.by).toBe("month");
  const ends = yearEnds(found.stretches, days.length);
  const wall = layWall(byTime(rows(days.length), ends, shape), BOX, 24);
  const years = days.map((d) => new Date(2021, 0, 5 + d).getFullYear());
  // To within the few rows that a month's beginning may be off by.
  for (const column of wall.columns) {
    const own = [...column].map((r) => years[r] as number).sort((a, b) => a - b);
    expect(own.filter((y) => y !== own[own.length >> 1]).length).toBeLessThan(column.length / 3);
  }
  const names = timeNames(wall, found, (words) => words.length * 7);
  expect(names.filter((n) => n.first).map((n) => n.words)).toEqual(
    [2021, 2022, 2023, 2024, 2025].map(String),
  );
  expect(wallRect(wall, 0).y).toBeGreaterThanOrEqual(24);
});

test("a few weeks are told by their days, and one of many months leaves out what has no room", () => {
  const wall = layWall(byTime(rows(300), [300], shape), BOX, 24);
  const at = (n: number, day: (i: number) => Date): Stretch[] =>
    Array.from({ length: n }, (_, i) => ({ row: Math.floor((i * 300) / n), at: day(i) }));
  const said = (by: "day" | "month", stretches: Stretch[], wide: number) =>
    timeNames(wall, { by, stretches }, (words) => words.length * wide).map((n) => n.words);
  const days = said(
    "day",
    at(6, (i) => new Date(2026, 10, 28 + i)),
    7,
  );
  expect(days).toEqual(["November 28", "29", "30", "December 1", "2", "3"]);
  const months = at(24, (i) => new Date(2025, i, 1));
  expect(said("month", months, 4).length).toBeGreaterThan(20);
  expect(said("month", months, 14)).toEqual(["2025", "2026"]);
});

test("nothing was saved, or what was asked about has gone", async () => {
  expect(yearEnds((await stretchesOf(0, async () => [])).stretches, 0)).toEqual([0]);
  const gone = await stretchesOf(9, async (some) => some.map(() => null));
  expect(gone.stretches).toEqual([]);
});

test("a flight begins where things stand and ends where they go, and in the air none is lost", () => {
  const from = layWall(byLikeness(rows(300), pictured, shape), BOX).rects;
  const to = layWall(byTime(rows(300), [120, 300], shape), BOX, 24).rects;
  const near = (a: Float32Array, b: Float32Array) =>
    Math.max(...a.map((v, i) => Math.abs(v - (b[i] as number))));
  expect(near(flown(from, to, BOX, 0, false), from)).toBeLessThan(0.01);
  expect(near(flown(from, to, BOX, 1, false), to)).toBeLessThan(0.01);
  // One that begins in the air goes on at once, and does not jump.
  const half = flown(from, to, BOX, 0.5, false);
  expect(near(flown(half, from, BOX, 0, true), half)).toBeLessThan(0.01);
  for (let i = 0; i < half.length; i += 4) {
    expect(half[i]).toBeGreaterThan(-BOX.w / 2);
    expect(half[i]).toBeLessThan(BOX.w * 1.5);
    expect(half[i + 2]).toBeGreaterThan(0);
  }
});
