// The small pictures of the wall, a row of cells at a time: which are asked for first, and who makes them.
import type { Item, ItemID } from "@squurl/api/types";
import { type HostServices, SMALL_MOST, SMALL_SIDE } from "../host.ts";
import { type CellRow, layRow, type RowAsk } from "./cells.ts";
import type { FromCells, ToCells } from "./cells.worker.ts";
import { wordsOf } from "./words.ts";

/** So many runs are made at once, each by a worker of its own. */
const HANDS = 3;

export interface CellAsk {
  ids: readonly ItemID[];
  aspects: readonly number[];
  grounds: readonly number[];
  /** Of the whole pictures, as width over height; 0 where it is not known. */
  shapes: readonly number[];
  /** How high each stands on the wall, in points: words are set for that. */
  heights: readonly number[];
  cell: number;
}

export interface CellMaker {
  row(ask: CellAsk, signal: AbortSignal): Promise<CellRow>;
  /** Nothing more is asked of it. */
  close(): void;
}

/** Two rows of the same things, each with some of the pictures. */
function together(a: CellRow, b: CellRow): CellRow {
  const canvas = new OffscreenCanvas(a.picture.width, a.picture.height);
  const at = canvas.getContext("2d");
  at?.drawImage(a.picture, 0, 0);
  at?.drawImage(b.picture, 0, 0);
  a.picture.close();
  b.picture.close();
  return {
    picture: canvas.transferToImageBitmap(),
    there: a.there.map((is, i) => is || !!b.there[i]),
    ...(b.worded ? { worded: b.worded } : {}),
  };
}

/** Makes a row of cells from the pictures' own addresses. */
export function cellsFrom(o: {
  get(ids: readonly ItemID[]): Promise<readonly Item[]>;
  urlOf(item: Item, cell: number): string | undefined;
  /** One address for many, where the host has it. */
  small?: HostServices["smallPictures"] | undefined;
}): CellMaker {
  const waiting = new Map<number, { ask: RowAsk; resolve(row: Promise<CellRow>): void }>();
  let last = 0;
  /** Empty until the first row; null where there is none, and the page does it itself. */
  let workers: Worker[] | null = [];
  const stop = () => {
    for (const worker of workers ?? []) worker.terminate();
    workers = null;
  };
  const alone = () => {
    stop();
    for (const { ask, resolve } of waiting.values()) resolve(layRow(ask));
    waiting.clear();
  };
  const start = (): Worker => {
    const made = new Worker(new URL("./cells.worker.ts", import.meta.url), { type: "module" });
    made.onmessage = ({ data }: MessageEvent<FromCells>) => {
      const { row } = data;
      const failed = Promise.reject<CellRow>(new Error("no row"));
      waiting.get(data.id)?.resolve(row ? Promise.resolve(row) : failed);
      failed.catch(() => {});
      waiting.delete(data.id);
    };
    made.onerror = alone;
    return made;
  };
  /** They take turns; null where the page has to do it. */
  const worker = (id: number): Worker | null => {
    if (!workers) return null;
    try {
      if (workers.length < HANDS) workers.push(start());
    } catch {
      alone();
    }
    return workers?.[id % workers.length] ?? null;
  };
  const lay = async (ask: RowAsk): Promise<CellRow> => {
    const id = ++last;
    const hand = worker(id);
    if (!hand) return layRow(ask);
    hand.postMessage({ id, ask } satisfies ToCells);
    return new Promise<CellRow>((resolve) => waiting.set(id, { ask, resolve }));
  };
  let refused = false;
  return {
    async row(ask, signal) {
      const { ids, shapes, heights, cell } = ask;
      const none = ids.map(() => undefined);
      let known: CellRow | null = null;
      if (o.small && !refused && cell <= SMALL_SIDE && ids.length <= SMALL_MOST) {
        const small = { url: o.small(ids, cell), side: cell, shapes };
        known = await lay({ ...ask, urls: none, small }).catch(() => null);
        signal.throwIfAborted();
        // A host that does not answer is not asked again and again.
        refused = !known;
      }
      const left = ids.filter((_, i) => !known?.there[i]);
      if (known && left.length === 0) return known;
      try {
        const items = new Map((await o.get(left)).map((item) => [item.id, item]));
        signal.throwIfAborted();
        const urls = ids.map((id) => {
          const item = items.get(id);
          return item && o.urlOf(item, cell);
        });
        // What has no picture of its own says what it is, also where its address leads nowhere.
        const words = ids.map((id, i) => {
          const item = shapes[i] ? undefined : items.get(id);
          return item ? wordsOf(item) : null;
        });
        if (known && urls.every((url, i) => !url && !words[i])) return known;
        const own = await lay({ ...ask, urls, words, heights });
        return known ? together(known, own) : own;
      } catch (error) {
        // What came together does not go with what could not be read by itself.
        if (!known || signal.aborted) throw error;
        return known;
      }
    },
    close() {
      stop();
      waiting.clear();
    },
  };
}

/** Runs of cells that are to be brought, each with where it is on the wall. */
export interface Waiting {
  run: readonly number[];
  x: number;
  y: number;
}

/** Takes the run nearest to a point out of those that wait; undefined when none does. */
export function takeNearest(
  waiting: Waiting[],
  x: number,
  y: number,
): readonly number[] | undefined {
  let best = -1;
  let least = Number.POSITIVE_INFINITY;
  waiting.forEach((w, i) => {
    const far = (w.x - x) ** 2 + (w.y - y) ** 2;
    if (far < least) [best, least] = [i, far];
  });
  const [taken] = best < 0 ? [] : waiting.splice(best, 1);
  return taken?.run;
}

/**
 * Brings the pictures of things, a run of cells at a time (`runsOf`), and hands each run over as it is
 * there. `next` says which, asked anew each time, for the pointer goes on meanwhile. One that fails is
 * left in its colors. Ends when `next` has no more.
 */
export async function bringPictures(o: {
  next(): readonly number[] | undefined;
  cell: number;
  idAt(thing: number): ItemID;
  aspectAt(thing: number): number;
  groundAt(thing: number): number;
  /** The shape of its whole picture, 0 where it is not known. */
  shapeAt(thing: number): number;
  heightAt(thing: number): number;
  make: CellMaker["row"];
  bring(run: readonly number[], row: CellRow): void;
  /** Resolves when there is time for another: not while something flies. */
  calm(): Promise<void>;
  signal: AbortSignal;
}): Promise<void> {
  const more = async (): Promise<void> => {
    for (;;) {
      await o.calm();
      o.signal.throwIfAborted();
      const run = o.next();
      if (!run) return;
      try {
        const ask = {
          ids: run.map(o.idAt),
          aspects: run.map(o.aspectAt),
          grounds: run.map(o.groundAt),
          shapes: run.map(o.shapeAt),
          heights: run.map(o.heightAt),
          cell: o.cell,
        };
        const row = await o.make(ask, o.signal);
        o.signal.throwIfAborted();
        o.bring(run, row);
      } catch (error) {
        o.signal.throwIfAborted();
        // Its things stand in their colors.
        void error;
      }
    }
  };
  await Promise.all(Array.from({ length: HANDS }, more));
}
