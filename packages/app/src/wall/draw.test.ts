import { expect, test } from "vitest";
import { WallDrawing } from "./draw.ts";
import type { Wall } from "./layout.ts";
import type { Sheets } from "./sheets.ts";

const sheets: Sheets = { cell: 8, side: 32, along: 4, sheets: 1, bytes: 4096 };
const wall = (count: number) => ({ count, rects: new Float32Array(count * 4) }) as Wall;

/** A drawing on nothing. `since` says of each thing since when it shows a picture, below 0 for none. */
function drawing() {
  let states: Float32Array = new Float32Array(0);
  const wiped: unknown[][] = [];
  const says: Record<string, unknown> = {
    getProgramParameter: () => true,
    texSubImage3D: (...a: unknown[]) => {
      const pixels = a.at(-1);
      if (pixels instanceof Uint8Array && pixels.every((v) => v === 0)) wiped.push([a[2], a[3]]);
    },
    bufferData: (_: number, data: unknown) => {
      // The things' states are the only ones that hold how lit each is.
      if (data instanceof Float32Array && data.length % 4 === 0 && data[1] === 1) states = data;
    },
  };
  const gl = new Proxy(says, {
    get: (known, name: string) =>
      known[name] ?? (/^[A-Z\d_]+$/.test(name) ? name.length : () => ({})),
  });
  const canvas = { dataset: {} as Record<string, string>, getContext: () => gl };
  const on = WallDrawing.on(canvas as unknown as HTMLCanvasElement) as WallDrawing;
  const lay = (cells: readonly number[], gone: readonly number[]) =>
    on.lay(
      wall(cells.length),
      new Uint8Array(cells.length * 4),
      Float32Array.from(cells),
      sheets,
      0,
      null,
      gone,
    );
  const bring = (run: readonly number[], there: readonly boolean[]) =>
    on.bring(run, { width: run.length * 8, height: 8 } as unknown as TexImageSource, there);
  const shows = () =>
    Array.from({ length: states.length / 4 }, (_, i) => (states[i * 4] ?? -1) >= 0);
  return { lay, bring, shows, wiped, count: () => Number(canvas.dataset.pictures) };
}

test("the picture of a thing that has gone goes with it, and nobody shows it after", () => {
  const { lay, bring, shows, count, wiped } = drawing();
  lay([0, 1, 2, 5], []);
  bring([0, 1, 2], [true, true, true]);
  expect(shows()).toEqual([true, true, true, false]);
  // The one in the middle was hidden, and the last deleted.
  lay([0, 2], [1, 5]);
  expect(wiped).toEqual([
    [8, 0],
    [8, 8],
  ]);
  expect(count()).toBe(2);
  // Another was hidden and a note was saved, which has a free cell.
  lay([0, 1], [2]);
  expect(shows()).toEqual([true, false]);
  expect(count()).toBe(1);
  bring([1], [false]);
  expect(shows()).toEqual([true, false]);
});

test("one that is saved as another goes takes its cell and not its picture", () => {
  const { lay, bring, shows, count } = drawing();
  lay([0, 1, 2], []);
  bring([0, 1, 2], [true, true, true]);
  lay([0, 2, 1], [1]);
  expect(shows()).toEqual([true, true, false]);
  expect(count()).toBe(2);
  bring([2], [false]);
  expect(shows()).toEqual([true, true, false]);
});

test("a thing whose picture is gone when it is asked for again has its color again", () => {
  const { lay, bring, shows, count } = drawing();
  lay([0, 1], []);
  bring([0, 1], [true, true]);
  bring([0, 1], [true, false]);
  expect(shows()).toEqual([true, false]);
  expect(count()).toBe(1);
});
