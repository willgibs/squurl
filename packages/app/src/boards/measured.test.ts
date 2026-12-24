import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { measured } from "./measured.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const id = (name: string) => `itm_${name}` as ItemID;

/** Records that take their sizes when told, and a core that says for which none will come. */
function rig(kinds: Record<string, Item["kind"]>, none: string[] = []) {
  const items = new Map(
    Object.entries(kinds).map(([name, kind]) => [id(name), { id: id(name), kind, width: 0 }]),
  );
  const listeners = new Set<() => void>();
  const asked: ItemID[][] = [];
  const client = {
    call: async (_: string, { ids }: { ids: ItemID[] }) => {
      asked.push(ids);
      return { media: [], pending: [], missing: ids.filter((i) => none.map(id).includes(i)) };
    },
  } as unknown as CoreClient;
  const records = {
    get: (i: ItemID) => items.get(i) as Item | undefined,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const size = (name: string, width: number) => {
    items.set(id(name), { ...(items.get(id(name)) as Item), width });
    for (const fn of listeners) fn();
  };
  let done = false;
  const wait = measured(client, records, Object.keys(kinds).map(id)).then(() => {
    done = true;
  });
  return { size, asked, listeners, wait, isDone: () => done };
}

test("a PDF and a video keep their places until both are measured", async () => {
  const r = rig({ pdf: "file", film: "video" });
  await vi.advanceTimersByTimeAsync(400);
  r.size("pdf", 300);
  await vi.advanceTimersByTimeAsync(100);
  expect(r.isDone()).toBe(false);
  r.size("film", 1920);
  await vi.advanceTimersByTimeAsync(0);
  expect(r.isDone()).toBe(true);
  expect(r.listeners.size).toBe(0);
});

test("nothing waits for what has no size: a link, a note, a file with nothing to show", async () => {
  const words = rig({ link: "url", note: "note" });
  await vi.advanceTimersByTimeAsync(0);
  expect(words.isDone()).toBe(true);
  expect(words.asked).toEqual([]);
  const locked = rig({ locked: "file" }, ["locked"]);
  await vi.advanceTimersByTimeAsync(0);
  expect(locked.isDone()).toBe(true);
});

test("one that takes too long does not hold the others up for more than 3 s", async () => {
  const r = rig({ slow: "video" });
  await vi.advanceTimersByTimeAsync(2900);
  expect(r.isDone()).toBe(false);
  await vi.advanceTimersByTimeAsync(200);
  expect(r.isDone()).toBe(true);
});
