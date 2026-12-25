import type { ItemID } from "@squurl/api/types";
import { expect, test } from "vitest";
import type { LayoutRow } from "../grid/layout.ts";
import type { CellRow } from "./cells.ts";
import { bringPictures, type CellAsk, takeNearest, turnedOther, type Waiting } from "./pictures.ts";

const row = (ids: readonly ItemID[]) =>
  ({ picture: {}, there: ids.map(() => true) }) as unknown as CellRow;
const base = {
  cell: 32,
  idAt: (i: number) => `i${i}` as ItemID,
  aspectAt: () => 1,
  groundAt: () => 0,
  calm: async () => {},
};

test("the runs come from where one looks outward, wherever that is by then", () => {
  const waiting: Waiting[] = [];
  for (let x = 0; x < 5; x++) for (let y = 0; y < 4; y++) waiting.push({ run: [x * 4 + y], x, y });
  expect(takeNearest(waiting, 2.1, 1.1)).toEqual([9]);
  expect(takeNearest(waiting, 2.1, 1.1)).not.toEqual([9]);
  expect(takeNearest(waiting, 4, 3)).toEqual([19]);
  const rest = Array.from({ length: 17 }, () => takeNearest(waiting, 0, 0)?.[0]);
  expect(new Set(rest).size).toBe(17);
  expect(takeNearest(waiting, 0, 0)).toBeUndefined();
});

test("each run is made once, in the order it is given, and one that fails costs only itself", async () => {
  const runs = [[5, 6], [0, 1], [2, 3], [4]];
  const asked: string[] = [];
  const came: number[][] = [];
  await bringPictures({
    ...base,
    next: () => runs.shift(),
    make: async ({ ids }: CellAsk) => {
      asked.push(ids.join());
      if (ids.includes("i4" as ItemID)) throw new Error("gone");
      return row(ids);
    },
    bring: (run) => came.push([...run]),
    signal: new AbortController().signal,
  });
  expect(asked[0]).toBe("i5,i6");
  expect([...asked].sort()).toEqual(["i0,i1", "i2,i3", "i4", "i5,i6"]);
  expect(came.flat().sort()).toEqual([0, 1, 2, 3, 5, 6]);
});

test("a wall that is left asks for nothing more and is handed nothing", async () => {
  const gone = new AbortController();
  const came: unknown[] = [];
  let asked = 0;
  let n = 0;
  const done = bringPictures({
    ...base,
    next: () => (n < 40 ? [n++] : undefined),
    make: async ({ ids }: CellAsk) => {
      if (++asked === 5) gone.abort();
      return row(ids);
    },
    bring: (run) => came.push(run),
    signal: gone.signal,
  });
  await expect(done).rejects.toThrow();
  expect(asked).toBeLessThan(9);
  expect(came.length).toBeLessThan(6);
});

test("a thing the list says something else of is asked for again, and no other", () => {
  const row = (id: string, w = 40, color: number | null = 7) =>
    [id, w, 30, color] as unknown as LayoutRow<ItemID>;
  const was = [row("a"), row("b"), row("c", 0, null)];
  expect(turnedOther([], was)).toEqual([]);
  expect(turnedOther(was, was)).toEqual([]);
  // In another order and with a new one: still the same.
  expect(turnedOther(was, [row("new"), row("b"), row("a"), row("c", 0, null)])).toEqual([]);
  // One was replaced, and one that was just saved has its size and color now.
  expect(turnedOther(was, [row("a", 41), row("b"), row("c", 40, 9)])).toEqual([0, 2]);
});
