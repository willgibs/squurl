import type { Item, ItemID } from "@squurl/api/types";
import { afterEach, expect, test, vi } from "vitest";
import type { CellRow } from "./cells.ts";
import { bringPictures, type CellAsk, cellsFrom, takeNearest, type Waiting } from "./pictures.ts";

const row = (ids: readonly ItemID[]) =>
  ({ picture: {}, there: ids.map(() => true) }) as unknown as CellRow;
const base = {
  cell: 32,
  idAt: (i: number) => `i${i}` as ItemID,
  aspectAt: () => 1,
  groundAt: () => 0,
  shapeAt: () => 1,
  heightAt: () => 32,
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

// ---- many small pictures from one address

afterEach(() => vi.unstubAllGlobals());

/** The browser's canvases, of which only their sizes matter here, and a host that answers for `there`. */
function smallHost(there: readonly number[], get: (ids: readonly ItemID[]) => Promise<Item[]>) {
  const asked: string[] = [];
  class Canvas {
    constructor(
      readonly width: number,
      readonly height: number,
    ) {}
    getContext = () => ({ drawImage() {}, fillRect() {}, putImageData() {} });
    transferToImageBitmap = () => ({ width: this.width, height: this.height, close() {} });
  }
  vi.stubGlobal("OffscreenCanvas", Canvas);
  vi.stubGlobal("ImageData", class {});
  vi.stubGlobal("createImageBitmap", async () => ({ width: 4, height: 4, close() {} }));
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    if (!url.startsWith("small/")) return new Response("a picture");
    return new Response(Uint8Array.from({ length: there.length * 257 }, (_, i) => there[i] ?? 0));
  });
  const maker = cellsFrom({ get, urlOf: (item) => `own/${item.id}`, small: () => "small/8" });
  const ids = there.map((_, i) => `i${i}` as ItemID);
  const ask = (shapes = ids.map(() => 1)) =>
    maker.row(
      {
        ids,
        aspects: ids.map(() => 1),
        grounds: ids.map(() => 0),
        heights: ids.map(() => 8),
        shapes,
        cell: 8,
      },
      new AbortController().signal,
    );
  return { ask, asked };
}
const items = async (ids: readonly ItemID[]) => ids.map((id) => ({ id }) as Item);

test("only what does not come together is read by itself", async () => {
  const { ask, asked } = smallHost([1, 0, 1], items);
  expect((await ask()).there).toEqual([true, true, true]);
  expect(asked).toEqual(["small/8", "own/i1"]);
});

test("one that cannot be read by itself does not take away those that came together", async () => {
  const { ask } = smallHost([1, 0, 1], async () => {
    throw new Error("the library is busy");
  });
  expect((await ask()).there).toEqual([true, false, true]);
});

test("a picture whose shape is not known is read by itself, which has it", async () => {
  const { ask, asked } = smallHost([1, 1], items);
  expect((await ask([1, 0])).there).toEqual([true, true]);
  expect(asked).toEqual(["small/8", "own/i1"]);
});
