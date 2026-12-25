import type { ItemID } from "@squurl/api/types";
import { expect, test } from "vitest";
import type { LayoutRow } from "../grid/layout.ts";
import { familyStarts, wallThings } from "./families.ts";

/** Rows of so many of each family, and what asking for them cost. */
function rowsOf(counts: readonly number[]) {
  const all = counts.flatMap((n, f) => Array.from({ length: n }, () => f));
  const asked: number[] = [];
  return {
    all,
    asked,
    ask: async (rows: readonly number[]) => {
      asked.push(rows.length);
      return rows.map((r) => all[r] ?? null);
    },
  };
}
const startsOf = (counts: readonly number[]) => {
  let sum = 0;
  return [0, ...counts.map((n) => (sum += n))];
};

test.each([
  [
    "a library of fifty thousand",
    [3000, 5000, 2500, 3700, 4600, 2200, 4800, 1400, 13600, 9100, 100],
  ],
  ["families that nothing is of", [0, 0, 7, 0, 0, 0, 900, 0, 0, 40_000, 3]],
  ["one family", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12]],
  ["one of each", [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]],
  ["nothing", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
])("%s: every beginning is found with few questions", async (_, counts) => {
  const lib = rowsOf(counts);
  expect([...(await familyStarts(lib.all.length, lib.ask))]).toEqual(startsOf(counts));
  expect(lib.asked.length).toBeLessThanOrEqual(5);
  expect(Math.max(0, ...lib.asked)).toBeLessThanOrEqual(200);
});

test("rows that went meanwhile leave the beginnings in their order", async () => {
  const counts = [100, 0, 900, 50, 0, 0, 400, 0, 2000, 700, 9];
  const lib = rowsOf(counts);
  const starts = await familyStarts(lib.all.length, async (rows) =>
    (await lib.ask(rows)).map((f, i) => (i % 5 === 2 ? null : f)),
  );
  expect([...starts]).toEqual([...starts].sort((a, b) => a - b));
  expect(starts.at(-1)).toBe(lib.all.length);
});

test("a row without a picture stands last, whatever its color", () => {
  const rows = [
    ["a", 4, 3, 0xcc2222],
    ["b", 4, 3, 0xeeeeee],
    ["c", 0, 0, null],
  ] as unknown as LayoutRow<ItemID>[];
  const starts = Int32Array.from([0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3]);
  const t = wallThings(rows, starts, () => 1);
  expect(t.across[0]).toBeLessThan(t.across[1] as number);
  expect(t.across[1]).toBeLessThan(t.across[2] as number);
});

test("plain grays stand at one place, whatever they lean to, and the light above the dark", () => {
  const rows = [0xffffff, 0xf7f7f5, 0x8a8a8c, 0x111214].map((c, i) => [`${i}`, 4, 3, c]);
  const t = wallThings(
    rows as unknown as LayoutRow<ItemID>[],
    Int32Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 4]),
    () => 1,
  );
  expect(new Set(t.across).size).toBe(1);
  expect([...t.light]).toEqual([...t.light].sort((a, b) => b - a));
});

test("colors go over into grays: the palest violet last, then rosy browns before the others", () => {
  const across = (starts: number[], colors: number[]) =>
    wallThings(
      colors.map((c, i) => [`${i}`, 4, 3, c]) as unknown as LayoutRow<ItemID>[],
      Int32Array.from(starts),
      () => 1,
    ).across;
  const violets = across([0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2], [0x6a2ee8, 0xbdb6cc]);
  expect(violets[0]).toBeLessThan(violets[1] as number);
  const browns = across([0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 3, 3], [0xd9c2c4, 0xdccbb0, 0xcfd0b4]);
  expect([...browns]).toEqual([...browns].sort((a, b) => a - b));
  // All of them stay in their own family.
  expect(Math.floor(violets[1] as number)).toBe(7);
  expect(Math.floor(browns[2] as number)).toBe(8);
});
