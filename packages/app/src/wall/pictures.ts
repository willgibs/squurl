// The small pictures of the wall, a row of cells at a time: which are asked for first, and who makes them.
import type { Item, ItemID } from "@squurl/api/types";
import type { LayoutRow } from "../grid/layout.ts";
import { type CellRow, layRow, type RowAsk } from "./cells.ts";
import type { FromCells, ToCells } from "./cells.worker.ts";

/** So many runs are made at once, each by a worker of its own. */
const HANDS = 3;

export interface CellAsk {
  ids: readonly ItemID[];
  aspects: readonly number[];
  grounds: readonly number[];
  cell: number;
}

export interface CellMaker {
  row(ask: CellAsk, signal: AbortSignal): Promise<CellRow>;
  /** Nothing more is asked of it. */
  close(): void;
}

/** Makes a row of cells from the pictures' own addresses. */
export function cellsFrom(o: {
  get(ids: readonly ItemID[]): Promise<readonly Item[]>;
  urlOf(item: Item, cell: number): string | undefined;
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
  return {
    async row({ ids, aspects, grounds, cell }, signal) {
      const items = new Map((await o.get(ids)).map((item) => [item.id, item]));
      signal.throwIfAborted();
      const urls = ids.map((id) => {
        const item = items.get(id);
        return item && o.urlOf(item, cell);
      });
      const ask = { urls, aspects, grounds, cell };
      const id = ++last;
      const hand = worker(id);
      if (!hand) return layRow(ask);
      hand.postMessage({ id, ask } satisfies ToCells);
      return new Promise<CellRow>((resolve) => waiting.set(id, { ask, resolve }));
    },
    close() {
      stop();
      waiting.clear();
    },
  };
}

/**
 * The things of which a list says something else than it did before, such as their color: a picture was
 * replaced, or one that was only just saved has been looked at and has a preview now.
 */
export function turnedOther(
  was: readonly LayoutRow<ItemID>[],
  now: readonly LayoutRow<ItemID>[],
): number[] {
  if (was === now || was.length === 0) return [];
  const before = new Map(was.map((row) => [row[0], row]));
  return now.flatMap((row, i) => {
    const old = before.get(row[0]);
    return old && old !== row && row.some((said, k) => said !== old[k]) ? [i] : [];
  });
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
