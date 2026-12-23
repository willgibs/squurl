import { describe, expect, it } from "vitest";
import type { LayoutRow } from "./layout.ts";
import { type GridSource, type LayoutPage, loadAllPages, RecordCache } from "./source.ts";

function fakeSource(total: number, pageSize: number) {
  const calls: (string | null)[] = [];
  const recordCalls: (readonly number[])[] = [];
  const source: GridSource<number, { id: number }> = {
    async page(cursor) {
      calls.push(cursor);
      const start = cursor === null ? 0 : Number(cursor);
      const end = Math.min(total, start + pageSize);
      const rows: LayoutRow<number>[] = [];
      for (let i = start; i < end; i++) rows.push([i, 100, 100, 0]);
      return { total, rows, nextCursor: end < total ? String(end) : null };
    },
    async records(ids) {
      recordCalls.push(ids);
      return new Map(ids.map((id) => [id, { id }]));
    },
  };
  return { source, calls, recordCalls };
}

describe("loadAllPages", () => {
  it("fetches every page in order", async () => {
    const { source, calls } = fakeSource(2500, 1000);
    const pages: LayoutPage<number>[] = [];
    await loadAllPages(source, new AbortController().signal, (p) => pages.push(p));
    expect(calls).toEqual([null, "1000", "2000"]);
    expect(pages.flatMap((p) => p.rows.map((r) => r[0]))).toEqual(
      Array.from({ length: 2500 }, (_, i) => i),
    );
  });

  it("stops when aborted", async () => {
    const { source } = fakeSource(5000, 1000);
    const ac = new AbortController();
    let n = 0;
    const done = loadAllPages(source, ac.signal, () => {
      if (++n === 2) ac.abort(new Error("superseded"));
    });
    await expect(done).rejects.toThrow("superseded");
    expect(n).toBe(2);
  });
});

describe("RecordCache", () => {
  it("batches requests into one call per frame and skips cached ids", async () => {
    const { source, recordCalls } = fakeSource(0, 1);
    const frames: (() => void)[] = [];
    let changes = 0;
    const cache = new RecordCache(
      source,
      () => changes++,
      (fn) => {
        frames.push(fn);
        return () => {};
      },
    );
    cache.request([1, 2, 3]);
    cache.request([3, 4]);
    expect(frames).toHaveLength(1);
    frames.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(recordCalls).toEqual([[1, 2, 3, 4]]);
    expect(cache.get(4)).toEqual({ id: 4 });
    expect(changes).toBe(1);
    cache.request([1, 2, 5]);
    frames.shift()?.();
    await Promise.resolve();
    expect(recordCalls[1]).toEqual([5]);
  });

  it("evicts the least recently wanted records beyond capacity", async () => {
    const { source } = fakeSource(0, 1);
    const frames: (() => void)[] = [];
    const cache = new RecordCache(
      source,
      () => {},
      (fn) => {
        frames.push(fn);
        return () => {};
      },
      3,
    );
    const flush = async () => {
      frames.shift()?.();
      await Promise.resolve();
      await Promise.resolve();
    };
    cache.request([1, 2, 3]);
    await flush();
    cache.request([1]); // touch 1
    cache.request([4]);
    await flush();
    expect(cache.size).toBe(3);
    expect(cache.get(2)).toBeUndefined();
    expect(cache.get(1)).toBeDefined();
  });
});

describe("RecordCache invalidation", () => {
  it("drops an answer that was already in flight when its ids were invalidated", async () => {
    let version = 1;
    const answers: (() => void)[] = [];
    const source: GridSource<number, { id: number; v: number }> = {
      page: async () => ({ total: 0, rows: [], nextCursor: null }),
      records: (ids) => {
        const v = version;
        return new Promise((resolve) =>
          answers.push(() => resolve(new Map(ids.map((id) => [id, { id, v }])))),
        );
      },
    };
    const frames: (() => void)[] = [];
    const cache = new RecordCache(
      source,
      () => {},
      (fn) => {
        frames.push(fn);
        return () => {};
      },
    );
    cache.request([1]);
    frames.shift()?.();
    // The record changes in the core while the first fetch is on its way.
    version = 2;
    cache.invalidate([1]);
    answers.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.get(1)).toBeUndefined();
    // It is fetched again, and the fresh answer is kept.
    frames.shift()?.();
    answers.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.get(1)).toEqual({ id: 1, v: 2 });
  });

  it("keeps a changed record until the new one is here, and forgets one that is gone", async () => {
    let version: number | null = 1;
    const answers: (() => void)[] = [];
    const source: GridSource<number, { v: number }> = {
      page: async () => ({ total: 0, rows: [], nextCursor: null }),
      records: (ids) => {
        const v = version;
        const found = new Map(v === null ? [] : ids.map((id) => [id, { v }] as const));
        return new Promise((resolve) => answers.push(() => resolve(found)));
      },
    };
    const frames: (() => void)[] = [];
    const cache = new RecordCache(
      source,
      () => {},
      (fn) => {
        frames.push(fn);
        return () => {};
      },
    );
    const answer = async () => {
      frames.shift()?.();
      answers.shift()?.();
      await Promise.resolve();
      await Promise.resolve();
    };
    cache.request([1]);
    await answer();
    for (const [next, was] of [
      [2, 1],
      [null, 2],
    ] as const) {
      version = next;
      cache.invalidate([1]);
      cache.request([1]);
      expect(cache.get(1)).toEqual({ v: was });
      // What acts on it is not given what it was.
      expect(cache.current(1)).toBeUndefined();
      await answer();
      expect(cache.current(1)).toEqual(next === null ? undefined : { v: next });
    }
    expect(cache.get(1)).toBeUndefined();
    expect(cache.batches).toBe(3);
  });
});

it("invalidating everything keeps what shows until it is read again, and drops answers in flight", async () => {
  let version = 1;
  const answers: (() => void)[] = [];
  const source: GridSource<number, { id: number; v: number }> = {
    page: async () => ({ total: 0, rows: [], nextCursor: null }),
    records: (ids) => {
      const v = version;
      return new Promise((resolve) =>
        answers.push(() => resolve(new Map(ids.map((id) => [id, { id, v }])))),
      );
    },
  };
  const frames: (() => void)[] = [];
  const cache = new RecordCache(
    source,
    () => {},
    (fn) => {
      frames.push(fn);
      return () => {};
    },
  );
  cache.request([1]);
  frames.shift()?.();
  answers.shift()?.();
  await Promise.resolve();
  await Promise.resolve();
  cache.request([2]);
  frames.shift()?.();
  version = 2;
  cache.invalidate("all");
  answers.shift()?.();
  await Promise.resolve();
  await Promise.resolve();
  // A card that shows 1 keeps its picture; nothing acts on what 1 was, and 2 never came.
  expect(cache.get(1)).toEqual({ id: 1, v: 1 });
  expect(cache.current(1)).toBeUndefined();
  expect(cache.get(2)).toBeUndefined();
  cache.request([1]);
  frames.shift()?.();
  answers.shift()?.();
  await Promise.resolve();
  await Promise.resolve();
  expect(cache.current(1)).toEqual({ id: 1, v: 2 });
  expect(cache.get(2)).toEqual({ id: 2, v: 2 });
});
