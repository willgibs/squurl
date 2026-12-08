import type { Event } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import {
  type Clock,
  LibraryStore,
  nextReading,
  READING_INFO_GAP_MS,
  type ReadingProgress,
  toBase64,
} from "./index.ts";

/** Feeds pending counts through the rule in order. */
function run(...counts: number[]): (ReadingProgress | null)[] {
  const out: (ReadingProgress | null)[] = [];
  let r: ReadingProgress | null = null;
  for (const n of counts) {
    r = nextReading(r, n);
    out.push(r);
  }
  return out;
}

describe("nextReading", () => {
  it("shows no note below 100 at the start, and one from 100", () => {
    expect(run(99)).toEqual([null]);
    expect(run(100)).toEqual([{ total: 100, done: 0, share: 0 }]);
  });

  it("stays below 100 until nothing waits, then forgets the count", () => {
    const [, low, gone, again] = run(150, 20, 0, 120);
    expect(low).toEqual({ total: 150, done: 130, share: 130 / 150 });
    expect(gone).toBeNull();
    expect(again).toEqual({ total: 120, done: 0, share: 0 });
    expect(run(150, 0, 99)[2]).toBeNull();
  });

  it("counts done and grows the total when pictures are added meanwhile", () => {
    const [a, b, c, d] = run(1240, 928, 1028, 1428);
    expect(a).toEqual({ total: 1240, done: 0, share: 0 });
    expect(b).toEqual({ total: 1240, done: 312, share: 312 / 1240 });
    // The bar holds at 312 of 1,240 while the line says 312 of 1,340.
    expect(c).toEqual({ total: 1340, done: 312, share: 312 / 1240 });
    expect(d).toEqual({ total: 1740, done: 312, share: 312 / 1240 });
  });

  it("never moves the bar backwards", () => {
    const states = run(1240, 928, 1028, 1428, 1000, 1500, 300, 10);
    let share = 0;
    for (const s of states) {
      expect(s?.share ?? 0).toBeGreaterThanOrEqual(share);
      share = s?.share ?? 0;
    }
    expect(states.at(-1)?.done).toBe((states.at(-1)?.total ?? 0) - 10);
  });

  it("is the largest pending count seen until anything is done", () => {
    expect(run(200, 250, 300).at(-1)).toEqual({ total: 300, done: 0, share: 0 });
  });

  it("keeps the same object when nothing changed, and ignores junk", () => {
    const r = nextReading(null, 500);
    expect(nextReading(r, 500)).toBe(r);
    for (const junk of [undefined, null, "500", Number.NaN, -3, Number.POSITIVE_INFINITY, 0.5]) {
      expect(nextReading(r, junk)).toBeNull();
    }
  });

  it("counts whole pictures, and numbers past 2^31", () => {
    expect(run(150.7, 20.2).at(-1)).toEqual({ total: 150, done: 130, share: 130 / 150 });
    const big = 2 ** 31 + 5;
    expect(run(big, big - 5).at(-1)).toEqual({ total: big, done: 5, share: 5 / big });
  });
});

/** A clock the test moves by hand. */
function manualClock(): Clock & { advance(ms: number): void } {
  let now = 0;
  let timers: { at: number; fn: () => void }[] = [];
  return {
    now: () => now,
    after(ms, fn) {
      const t = { at: now + ms, fn };
      timers.push(t);
      return () => {
        timers = timers.filter((x) => x !== t);
      };
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((t) => t !== due);
        now = due.at;
        due.fn();
      }
      now = end;
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/** A client over the mock that counts `library.info` reads and lets the test emit events. */
function counted(lib: MockLibrary): {
  client: CoreClient;
  reads: number[];
  emit: (e: Event) => void;
  clock: ReturnType<typeof manualClock>;
} {
  const real = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  const clock = manualClock();
  const reads: number[] = [];
  const box = { emit: (_e: Event) => {} };
  const client: CoreClient = {
    call: ((method: string, params?: unknown) => {
      if (method === "library.info") reads.push(clock.now());
      return (real.call as (m: string, p?: unknown) => Promise<unknown>)(method, params);
    }) as CoreClient["call"],
    subscribe: (h) => {
      box.emit = h;
      return real.subscribe(h);
    },
  };
  return { client, reads, emit: (e) => box.emit(e), clock };
}

const ready: Event = {
  event: "analysis.ready",
  at: "2026-12-01T00:00:00.000Z",
  itemIds: [],
  truncated: true,
};

describe("LibraryStore reading", () => {
  it("reads library.info at most once every two seconds after analysis.ready", async () => {
    const lib = new MockLibrary({ items: 3 });
    const { client, reads, emit, clock } = counted(lib);
    const store = new LibraryStore(client, { countInbox: false, clock });
    await store.start();
    reads.length = 0;
    for (const at of [0, 500, 1000, 1500]) {
      clock.advance(at - clock.now());
      emit(ready);
    }
    expect(reads).toEqual([0]);
    clock.advance(READING_INFO_GAP_MS - clock.now());
    expect(reads).toEqual([0, READING_INFO_GAP_MS]);
    clock.advance(10_000);
    expect(reads).toEqual([0, READING_INFO_GAP_MS]);
    store.dispose();
  });

  it("delivers the last count when events stop inside the gap", async () => {
    const lib = new MockLibrary({ items: 3 });
    const { client, emit, clock } = counted(lib);
    let waiting = 500;
    lib.analysis.pendingCount = () => waiting;
    const store = new LibraryStore(client, { countInbox: false, clock });
    await store.start();
    expect(store.getSnapshot().reading?.total).toBe(500);
    emit(ready);
    await flush();
    waiting = 0;
    clock.advance(300);
    emit(ready);
    await flush();
    expect(store.getSnapshot().reading?.total).toBe(500);
    clock.advance(READING_INFO_GAP_MS);
    await flush();
    expect(store.getSnapshot().reading).toBeNull();
    store.dispose();
  });

  it("cancels the due read on dispose", async () => {
    const lib = new MockLibrary({ items: 3 });
    const { client, reads, emit, clock } = counted(lib);
    const store = new LibraryStore(client, { countInbox: false, clock });
    await store.start();
    emit(ready);
    emit(ready);
    reads.length = 0;
    store.dispose();
    clock.advance(10_000);
    expect(reads).toEqual([]);
  });

  it("still tells item listeners about every event; only the count is limited", async () => {
    const lib = new MockLibrary({ items: 3 });
    const { client, reads, emit, clock } = counted(lib);
    const store = new LibraryStore(client, { countInbox: false, clock });
    await store.start();
    const seen: unknown[] = [];
    store.onItemsChanged((c) => seen.push(c));
    reads.length = 0;
    for (let n = 0; n < 4; n++) emit(ready);
    expect(seen).toHaveLength(4);
    expect(reads).toHaveLength(1);
    store.dispose();
  });

  it("never lets an older read that lands late move the note backwards", async () => {
    const lib = new MockLibrary({ items: 3 });
    const real = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
    let waiting = 1000;
    lib.analysis.pendingCount = () => waiting;
    const held: (() => void)[] = [];
    let hold = false;
    const client: CoreClient = {
      call: (async (method: string, params?: unknown) => {
        const answer = await (real.call as (m: string, p?: unknown) => Promise<unknown>)(
          method,
          params,
        );
        if (method === "library.info" && hold) await new Promise<void>((r) => held.push(r));
        return answer;
      }) as CoreClient["call"],
      subscribe: (h) => real.subscribe(h),
    };
    const store = new LibraryStore(client, { countInbox: false, clock: manualClock() });
    await store.start();
    hold = true;
    store.refreshInfo(); // answers 1000
    await flush();
    waiting = 600;
    store.refreshInfo(); // answers 600
    await flush();
    held[1]?.();
    await flush();
    const after = { total: 1000, done: 400, share: 0.4 };
    expect(store.getSnapshot().reading).toEqual(after);
    held[0]?.();
    await flush();
    expect(store.getSnapshot().reading).toEqual(after);
    store.dispose();
  });

  it("reads once more when asked (the window became active)", async () => {
    const lib = new MockLibrary({ items: 3 });
    const { client, reads, clock } = counted(lib);
    const store = new LibraryStore(client, { countInbox: false, clock });
    await store.start();
    reads.length = 0;
    store.refreshInfo();
    expect(reads).toHaveLength(1);
    store.dispose();
  });

  it("shows the note for 100 pictures waiting and drops it when they are read", async () => {
    const lib = new MockLibrary({ items: 0, seed: 1, analysis: "manual" });
    const { client, clock } = counted(lib);
    const store = new LibraryStore(client, { countInbox: false, debounceMs: 0, clock });
    await store.start();
    expect(store.getSnapshot().reading).toBeNull();
    const inputs = Array.from({ length: 100 }, (_, n) => ({
      kind: "data" as const,
      mime: "image/png",
      base64: distinctPng(n),
    }));
    const added = await client.call("items.add", { inputs });
    expect(added.outcomes.every((o) => "id" in o)).toBe(true);
    store.refreshInfo();
    await flush();
    expect(store.getSnapshot().reading).toEqual({ total: 100, done: 0, share: 0 });
    lib.finishAnalysis();
    clock.advance(READING_INFO_GAP_MS);
    await flush();
    expect(store.getSnapshot().reading).toBeNull();
    store.dispose();
  });
});

// A PNG of 4 by 2, made distinct by a tEXt chunk the mock does not read as text.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
function distinctPng(n: number): string {
  const data = Uint8Array.from(`Comment\0${n}`, (c) => c.charCodeAt(0));
  const chunk = new Uint8Array(12 + data.length);
  new DataView(chunk.buffer).setUint32(0, data.length);
  chunk.set(
    Uint8Array.from("tEXt", (c) => c.charCodeAt(0)),
    4,
  );
  chunk.set(data, 8);
  const end = PNG.length - 12;
  const out = new Uint8Array(PNG.length + chunk.length);
  out.set(PNG.subarray(0, end));
  out.set(chunk, end);
  out.set(PNG.subarray(end), end + chunk.length);
  return toBase64(out);
}
