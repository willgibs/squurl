import type { Collection, CollectionID, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import { LibraryStore, SHELF_ITEMS, ShelfStore } from "./index.ts";
import type { Clock } from "./reading.ts";

/** The app's client, its library store as the shell runs it, and what each shelf asked. */
async function setup(collections: number, items = 80) {
  const lib = new MockLibrary({ items, seed: 1, agentAccess: true });
  const real = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  const other = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  for (const c of (await other.call("collections.list")).collections)
    if (!c.parentId) await other.call("collections.delete", { id: c.id });
  const all = (await other.call("items.query", {})).rows.map((r) => r[0]);
  const ids: CollectionID[] = [];
  for (let i = 0; i < collections; i++) {
    const { collection } = await other.call("collections.create", { name: `C${i}` });
    await other.call("collections.addItems", { id: collection.id, itemIds: all.slice(i, i + 5) });
    ids.push(collection.id);
  }
  const asked: string[] = [];
  let fail = 0;
  const client: CoreClient = {
    ...real,
    subscribe: (h) => real.subscribe(h),
    call: ((command: string, params?: { filter?: { collectionIds?: string[] } }) => {
      const id = command === "items.query" && params?.filter?.collectionIds?.[0];
      if (id) {
        asked.push(`C${ids.indexOf(id as CollectionID)}`);
        if (fail > 0) {
          fail--;
          return Promise.reject(new Error("busy"));
        }
      }
      return (real.call as (c: string, p?: unknown) => Promise<unknown>)(command, params);
    }) as CoreClient["call"],
  };
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const clock: Clock = {
    now: () => now,
    after(ms, fn) {
      const t = { at: now + ms, fn };
      timers.push(t);
      return () => void timers.splice(timers.indexOf(t), timers.includes(t) ? 1 : 0);
    },
  };
  const pass = (ms: number) => {
    now += ms;
    for (const t of timers.splice(0)) (t.at <= now ? t.fn : () => timers.push(t))();
  };
  const library = new LibraryStore(real, { debounceMs: 1 });
  await library.start();
  const store = new ShelfStore(client, library, clock);
  let list: readonly Collection[] = [];
  const follow = () => {
    list = library.getSnapshot().collections;
    store.follow(list, "newest", library.getSnapshot().info?.hiddenCount);
  };
  follow();
  library.subscribe(follow);
  return { other, all, ids, asked, store, pass, failNext: (n: number) => (fail = n) };
}

const rowsOf = (store: ShelfStore, id: CollectionID | undefined) =>
  store.get(id as CollectionID)?.rows.map((r) => r[0]);

describe("ShelfStore", () => {
  it("reads the shelves in view, from the top, and no others", async () => {
    const s = await setup(20);
    s.store.want(s.ids.slice(2, 8));
    await vi.waitFor(() => expect(s.store.ready).toBe(true));
    expect(s.asked).toEqual(["C2", "C3", "C4", "C5", "C6", "C7"]);
    s.store.want(s.ids.slice(3, 9));
    await vi.waitFor(() => expect(s.store.ready).toBe(true));
    expect(s.asked.slice(6)).toEqual(["C8"]);
  });

  it("asks nothing again while items arrive elsewhere, and only the shelf that gains one", async () => {
    const s = await setup(10);
    s.store.want(s.ids);
    await vi.waitFor(() => expect(s.store.ready).toBe(true));
    s.asked.length = 0;
    s.pass(1000);
    for (let i = 0; i < 20; i++)
      await s.other.call("items.add", { inputs: [{ kind: "note", text: `n${i}` }] });
    await new Promise((r) => setTimeout(r, 30));
    expect(s.asked).toEqual([]);
    const [fresh] = (await s.other.call("items.query", { limit: 1 })).rows;
    await s.other.call("collections.addItems", {
      id: s.ids[4] as CollectionID,
      itemIds: [fresh?.[0] as ItemID],
    });
    await vi.waitFor(() => expect(rowsOf(s.store, s.ids[4])).toContain(fresh?.[0]));
    expect(new Set(s.asked)).toEqual(new Set(["C4"]));
  });

  it("follows an item hidden, shown again and trashed", async () => {
    const s = await setup(2);
    s.store.want(s.ids);
    await vi.waitFor(() => expect(s.store.ready).toBe(true));
    const [first] = rowsOf(s.store, s.ids[0]) as ItemID[];
    const there = () => rowsOf(s.store, s.ids[0])?.includes(first as ItemID);
    for (const [command, now] of [
      ["items.hide", false],
      ["items.unhide", true],
      ["items.trash", false],
    ] as const) {
      await s.other.call(command, { ids: [first as ItemID] });
      await vi.waitFor(() => {
        s.pass(300);
        expect(there()).toBe(now);
      });
    }
  });

  it("puts the chosen cover first, also one further in than a shelf goes", async () => {
    const s = await setup(1, 200);
    const id = s.ids[0] as CollectionID;
    await s.other.call("collections.addItems", { id, itemIds: s.all });
    const deep = s.all[150] as ItemID;
    await s.other.call("collections.update", { id, coverItemId: deep });
    s.store.want([id]);
    const leads = (first: ItemID) =>
      vi.waitFor(() => {
        s.pass(300);
        expect(rowsOf(s.store, id)?.[0]).toBe(first);
      });
    await leads(deep);
    expect(rowsOf(s.store, id)).toHaveLength(SHELF_ITEMS);
    expect(s.store.get(id)?.total).toBe(s.all.length);
    await s.other.call("collections.update", { id, coverItemId: s.all[3] as ItemID });
    await leads(s.all[3] as ItemID);
    expect(rowsOf(s.store, id)?.filter((x) => x === s.all[3])).toHaveLength(1);
  });

  it("waits longer after each failure, and keeps what it shows", async () => {
    const s = await setup(1);
    s.failNext(2);
    s.store.want(s.ids);
    await vi.waitFor(() => expect(s.asked).toHaveLength(1));
    await vi.waitFor(() => {
      s.pass(1000);
      expect(s.asked).toHaveLength(2);
    });
    // The second has failed, and its wait begins, before time goes on.
    await new Promise((r) => setTimeout(r, 5));
    s.pass(1000);
    await new Promise((r) => setTimeout(r, 5));
    expect(s.asked).toHaveLength(2);
    s.pass(1000);
    await vi.waitFor(() => expect(s.store.ready).toBe(true));
    expect(s.asked).toHaveLength(3);
  });
});

describe("the shelf of a kept search", () => {
  /** A library with its kept searches, each query the shelves asked counted. */
  async function kept() {
    const lib = new MockLibrary({ items: 40, seed: 1 });
    const real = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
    const other = createCoreClient(inProcessTransport(lib.connect({ kind: "cli" })));
    const asked: string[] = [];
    const client: CoreClient = {
      ...real,
      subscribe: (h) => real.subscribe(h),
      call: ((command: string, params?: unknown) => {
        asked.push(command);
        return (real.call as (c: string, p?: unknown) => Promise<unknown>)(command, params);
      }) as CoreClient["call"],
    };
    const [first, second] = (await real.call("items.query", { limit: 2 })).rows.map((r) => r[0]);
    const { tag } = await real.call("tags.add", { name: "poster", itemIds: [first as ItemID] });
    const { search } = await real.call("searches.create", {
      name: "Posters",
      conditions: [{ type: "tag", id: tag.id }],
    });
    let now = 0;
    const timers: { at: number; fn: () => void }[] = [];
    const clock: Clock = {
      now: () => now,
      after(ms, fn) {
        const t = { at: now + ms, fn };
        timers.push(t);
        return () => void timers.splice(timers.indexOf(t), timers.includes(t) ? 1 : 0);
      },
    };
    const pass = (ms: number) => {
      now += ms;
      for (const t of timers.splice(0)) (t.at <= now ? t.fn : () => timers.push(t))();
    };
    const library = new LibraryStore(real, { debounceMs: 1 });
    await library.start();
    let day = 10;
    const store = new ShelfStore(client, library, clock, () => ({
      now: new Date(Date.UTC(2026, 2, day, 12)),
      timeZone: "UTC",
    }));
    const follow = () => store.follow([], "newest", undefined, library.getSnapshot().searches);
    follow();
    library.subscribe(follow);
    const next = () => {
      day++;
    };
    return { real, other, asked, store, pass, search, first, second, tag, follow, next };
  }

  it("is read when it is in view, and gains what comes to fit it", async () => {
    const s = await kept();
    expect(s.asked).toEqual([]);
    s.store.want([s.search.id]);
    await vi.waitFor(() => expect(s.store.get(s.search.id)?.total).toBe(1));
    await s.real.call("tags.add", { name: "poster", itemIds: [s.second as ItemID] });
    await vi.waitFor(() => {
      s.pass(1000);
      expect(s.store.get(s.search.id)?.total).toBe(2);
    });
  });

  it("is asked again calmly while items keep changing, and not at all out of view", async () => {
    const s = await kept();
    s.store.want([s.search.id]);
    await vi.waitFor(() => expect(s.store.ready).toBe(true));
    s.asked.length = 0;
    // Thirty changes by somebody else within one second.
    for (let i = 0; i < 30; i++) {
      await s.other.call("items.add", { inputs: [{ kind: "note", text: `n${i}` }] });
      s.pass(30);
      await new Promise((r) => setTimeout(r, 2));
    }
    expect(s.asked.length).toBeLessThanOrEqual(2);
    s.pass(5000);
    await new Promise((r) => setTimeout(r, 5));
    s.store.want([]);
    s.asked.length = 0;
    await s.real.call("items.add", { inputs: [{ kind: "note", text: "last" }] });
    s.pass(5000);
    await new Promise((r) => setTimeout(r, 10));
    expect(s.asked).toEqual([]);
  });

  it("asks nothing for what is deleted, a tag or the picture it is about", async () => {
    const s = await kept();
    const { search } = await s.real.call("searches.create", {
      name: "Like it",
      conditions: [{ type: "like", id: s.second as ItemID }],
    });
    await s.real.call("items.trash", { ids: [s.second as ItemID] });
    await s.real.call("items.deleteForever", { ids: [s.second as ItemID] });
    await s.real.call("tags.delete", { id: s.tag.id });
    await vi.waitFor(() => {
      s.follow();
      s.asked.length = 0;
      s.store.want([s.search.id, search.id]);
      expect(s.store.get(search.id)).toEqual({ rows: [], total: 0 });
      expect(s.store.get(s.search.id)).toEqual({ rows: [], total: 0 });
    });
    expect(s.asked).toEqual([]);
  });

  it("past midnight is asked for the new day", async () => {
    const s = await kept();
    const { search } = await s.real.call("searches.create", {
      name: "Today",
      conditions: [{ type: "added", range: "today" }],
    });
    s.store.want([search.id]);
    await vi.waitFor(() => expect(s.store.ready).toBe(true));
    await vi.waitFor(() => expect(s.store.get(search.id)).toBeDefined());
    s.asked.length = 0;
    s.pass(1000);
    s.store.want([search.id]);
    expect(s.asked).toEqual([]);
    s.next();
    s.store.want([search.id]);
    expect(s.asked).toEqual(["items.query"]);
  });
});
