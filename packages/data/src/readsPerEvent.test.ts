import type { CollectionID, Event, ItemFilter, ItemID, ItemSort } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import { CALM_MS } from "./calm.ts";
import { LibraryStore, PICTURES_GAP_MS } from "./index.ts";
import { ItemCount } from "./itemCount.ts";
import { ItemQuery, ROWS_WAIT_MS, rowsOf } from "./query.ts";

/** Longer than the store waits to join events, and than the mock takes to answer. */
const quiet = () => new Promise((r) => setTimeout(r, 30));

/** A started store over 40 collections of which three are in sight, and what it asks the core. */
async function started() {
  const lib = new MockLibrary({ items: 60 });
  const core = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  const ids: CollectionID[] = [];
  const items = (await core.call("items.query", { limit: 60 })).rows.map((r) => r[0]);
  for (let i = 0; i < 40; i++) {
    const { collection } = await core.call("collections.create", { name: `Set ${i}` });
    await core.call("collections.addItems", { id: collection.id, itemIds: items.slice(i, i + 3) });
    ids.push(collection.id);
  }
  const asked: Record<string, number> = {};
  const heard = new Set<(e: Event) => void>();
  const back = new Set<() => void>();
  const client: CoreClient = {
    call: ((command: string, ...rest: unknown[]) => {
      asked[command] = (asked[command] ?? 0) + 1;
      return (core.call as (...args: unknown[]) => Promise<unknown>)(command, ...rest);
    }) as CoreClient["call"],
    subscribe: (fn) => {
      heard.add(fn);
      const off = core.subscribe(fn);
      return () => {
        heard.delete(fn);
        off();
      };
    },
    onReconnect: (fn) => {
      back.add(fn);
      return () => back.delete(fn);
    },
  };
  let now = 0;
  const due: { at: number; fn: () => void }[] = [];
  const clock = {
    now: () => now,
    after: (ms: number, fn: () => void) => {
      const entry = { at: now + ms, fn };
      due.push(entry);
      return () => void due.splice(due.indexOf(entry), 1);
    },
  };
  const store = new LibraryStore(client, { debounceMs: 0, clock });
  await store.start();
  for (const id of ids.slice(0, 3)) store.pictures.want(id);
  await quiet();
  const pass = (ms: number) => {
    now += ms;
    for (const d of due.filter((x) => x.at <= now)) {
      due.splice(due.indexOf(d), 1);
      d.fn();
    }
  };
  pass(PICTURES_GAP_MS);
  await quiet();
  return {
    lib,
    core,
    clock,
    store,
    items,
    pass,
    /** The core is reachable again after a gap in which events were lost. */
    reconnect: () => {
      for (const fn of [...back]) fn();
    },
    emit: (e: Event) => {
      for (const fn of [...heard]) fn(e);
    },
    /** What was asked since the last time. */
    asked: () => {
      const since = { ...asked };
      for (const key of Object.keys(asked)) delete asked[key];
      return since;
    },
  };
}

const ready = (itemIds: ItemID[], truncated = false) =>
  ({
    event: "media.ready",
    at: "2026-11-13T09:30:00.000Z",
    itemIds,
    truncated,
    variants: [],
  }) as unknown as Event;

describe("what the store reads for one event", () => {
  it("media that is ready reads the pictures in sight, once a second, and no list", async () => {
    const t = await started();
    t.asked();
    const before = t.store.getSnapshot();
    // Four a second, as an import sends them.
    for (let i = 0; i < 4; i++) {
      t.emit(ready([t.items[i] as ItemID]));
      await quiet();
    }
    expect(t.asked()).toEqual({ "items.query": 3, "items.get": 1 });
    expect(t.store.getSnapshot()).toBe(before);
    // The last of them is not forgotten.
    t.pass(PICTURES_GAP_MS);
    await quiet();
    expect(t.asked()).toEqual({ "items.query": 3, "items.get": 1 });
    t.pass(PICTURES_GAP_MS);
    await quiet();
    expect(t.asked()).toEqual({});
    t.store.dispose();
  });

  it("an edited title reads each list once, whatever the number of collections", async () => {
    const t = await started();
    t.asked();
    const { collections } = t.store.getSnapshot();
    await t.core.call("items.update", { id: t.items[0] as ItemID, title: "Another" });
    await quiet();
    expect(t.asked()).toEqual({
      "library.info": 1,
      "collections.list": 1,
      // The Inbox's count, and the three pictures in sight.
      "items.query": 4,
      "items.get": 1,
    });
    // No collection changed, so what shows them has nothing to draw.
    expect(t.store.getSnapshot().collections).toBe(collections);
    t.store.dispose();
  });

  it("a collection that did change is a new list", async () => {
    const t = await started();
    const { collections } = t.store.getSnapshot();
    const first = collections.find((c) => c.name === "Set 0")?.id as CollectionID;
    await t.core.call("collections.removeItems", { id: first, itemIds: t.items.slice(0, 1) });
    await quiet();
    const now = t.store.getSnapshot().collections;
    expect(now).not.toBe(collections);
    expect(now.find((c) => c.id === first)?.itemCount).toBe(2);
    t.store.dispose();
  });
});

describe("what the grid reads for one event", () => {
  const signal = new AbortController().signal;

  /** A grid's query over the 60 saves, seven to a page, with nine cards on screen. */
  async function grid(filter: ItemFilter = {}, sort: ItemSort = "newest", Kind = ItemQuery) {
    const t = await started();
    let pages = 0;
    let records = 0;
    // The grid's calls alone: the store has its own.
    const client: CoreClient = {
      subscribe: t.core.subscribe,
      call: ((command: string, ...rest: unknown[]) => {
        if (command === "items.query") pages++;
        if (command === "items.get") records++;
        return (t.core.call as (...args: unknown[]) => Promise<unknown>)(command, ...rest);
      }) as CoreClient["call"],
    };
    const q = new Kind(client, { filter, sort }, { pageSize: 7, clock: t.clock });
    const load = async (between?: (page: number) => void) => {
      let cursor: string | null = null;
      let page = 0;
      do {
        cursor = (await q.page(cursor, signal)).nextCursor;
        between?.(++page);
      } while (cursor !== null);
    };
    await load();
    const visible = q
      .rows()
      .slice(0, 9)
      .map((r) => r[0]);
    // As the shell has it: the query takes the change in, and cards on screen ask for records.
    t.store.onItemsChanged((change) => {
      q.changed(change);
      const seen = visible.filter((id) => change.truncated || change.itemIds.includes(id));
      if (seen.length > 0) queueMicrotask(() => void q.records(seen, signal));
    });
    /** What the query told the grid: how many rows, or all of them. */
    const said: (number | "all")[] = [];
    q.subscribe((_rows, _total, only) => said.push(only ? only.length : "all"));
    return {
      ...t,
      q,
      load,
      said,
      visible,
      /** Saves far below the cards on screen. */
      below: q
        .rows()
        .slice(20, 26)
        .map((r) => r[0]),
      /** What the ingest of these files finds out, and the event that says so. */
      read: async (ids: ItemID[], facts: object, truncated = false) => {
        for (const id of ids) Object.assign(t.lib.tables.item.get(id) ?? {}, facts);
        t.emit(ready(truncated ? [] : ids, truncated));
        await quiet();
      },
      wait: async (ms: number) => {
        t.pass(ms);
        await quiet();
      },
      reads: () => {
        const since = { pages, records };
        pages = 0;
        records = 0;
        return since;
      },
      /** The rows as the core has them now. */
      held: async () => rowsOf(await t.core.call("items.query", { filter, sort })),
    };
  }

  it("a picture that was read costs its own row, on screen or off, and no page", async () => {
    const t = await grid();
    expect(t.reads()).toEqual({ pages: 9, records: 0 });
    // On screen, the record its card asks for holds the row.
    await t.read(t.visible.slice(0, 2), { color: 0x112233 });
    await t.wait(ROWS_WAIT_MS);
    expect(t.reads()).toEqual({ pages: 0, records: 1 });
    expect(t.said).toEqual([2]);
    // Off screen, what a few events named is one call.
    for (const id of t.below) await t.read([id], { color: 0x445566, width: 640, height: 480 });
    await t.wait(ROWS_WAIT_MS);
    expect(t.reads()).toEqual({ pages: 0, records: 1 });
    expect(t.said).toEqual([2, 6]);
    expect(t.q.rows()).toEqual(await t.held());
    // A row that is as it was is nothing to draw.
    await t.read(t.below, {});
    await t.wait(ROWS_WAIT_MS);
    expect(t.said).toEqual([2, 6]);
    t.store.dispose();
  });

  it("a save that is not in the view costs nothing", async () => {
    const t = await grid({ addedAfter: "2030-01-01T00:00:00.000Z" });
    t.reads();
    await t.read(t.items.slice(0, 5), { color: 1 });
    await t.wait(CALM_MS);
    expect(t.reads()).toEqual({ pages: 0, records: 0 });
    t.store.dispose();
  });

  it("a row is the same from its record as from its page: a note, a link, a page's picture", async () => {
    const t = await grid();
    const [note, link, page, video] = t.below as [ItemID, ItemID, ItemID, ItemID];
    const words = "A line of words\nand another";
    await t.read([note], { kind: "note", note: words, title: "Words", width: 800, height: 600 });
    const bare = { url: "https://example.com/a", width: 0, height: 0, color: undefined };
    await t.read([link], { kind: "url", ...bare });
    await t.read([page], { kind: "url", ...bare, width: 1200, height: 900, color: 0xff });
    await t.read([video], { kind: "video", width: 1920, height: 1080, color: 0 });
    await t.wait(ROWS_WAIT_MS);
    const rows = await t.held();
    expect(t.q.rows()).toEqual(rows);
    const row = (id: ItemID) => rows.find((r) => r[0] === id);
    expect(row(note)?.[4]).toBeGreaterThan(1000);
    expect(row(page)?.[5]).toBe(true);
    expect(row(link)).toHaveLength(4);
    t.store.dispose();
  });

  it.each([
    ["whether it has a picture", { picture: false }, { kind: "file", width: 0, height: 0 }],
  ])(
    "where %s decides, every page is read at once and then at most once a second, last of all the end",
    async (_, filter, facts) => {
      const t = await grid(filter);
      const pages = () => Math.max(1, Math.ceil(t.q.total / 7));
      await t.wait(CALM_MS);
      t.reads();
      const found = t.items.slice(10, 18);
      await t.read(found.slice(0, 1), facts);
      expect(t.reads().pages).toBe(pages());
      // Seven more in the same second: one read, at its end, with all of them.
      for (const id of found.slice(1)) await t.read([id], facts);
      expect(t.reads().pages).toBe(0);
      await t.wait(CALM_MS);
      expect(t.reads().pages).toBe(pages());
      expect(t.q.rows().map((r) => r[0])).toEqual(expect.arrayContaining(found));
      expect(t.q.rows()).toEqual(await t.held());
      await t.wait(10 * CALM_MS);
      expect(t.reads().pages).toBe(0);
      t.store.dispose();
    },
  );

  it("where the kind decides, the saves named are read, at once and then at most once a second", async () => {
    const t = await grid({ kinds: ["video"] });
    await t.wait(CALM_MS);
    t.reads();
    const pictures = t.items.filter((id) => t.lib.tables.item.get(id)?.kind === "image");
    const found = pictures.slice(10, 18);
    const facts = { kind: "video", width: 1920, height: 1080 };
    await t.read(found.slice(0, 1), facts);
    expect(t.reads()).toEqual({ pages: 1, records: 1 });
    for (const id of found.slice(1)) await t.read([id], facts);
    expect(t.reads()).toEqual({ pages: 0, records: 0 });
    await t.wait(CALM_MS);
    // One call says they are videos; their places among so few rows are sooner read than looked for.
    expect(t.reads()).toEqual({ pages: 2, records: 1 });
    expect(t.q.rows().map((r) => r[0])).toEqual(expect.arrayContaining(found));
    expect(t.q.rows()).toEqual(await t.held());
    t.store.dispose();
  });

  it("an event that does not name all it means, and a core that is back, are every page", async () => {
    const t = await grid();
    await t.wait(CALM_MS);
    t.reads();
    await t.read(t.below, { color: 0x778899 }, true);
    expect(t.reads().pages).toBe(9);
    expect(t.q.rows()).toEqual(await t.held());
    // After a gap at once, however lately the last read was.
    for (const id of t.below) Object.assign(t.lib.tables.item.get(id) ?? {}, { color: 5 });
    t.reconnect();
    await quiet();
    expect(t.reads().pages).toBe(9);
    expect(t.q.rows()).toEqual(await t.held());
    t.store.dispose();
  });

  it("what is read while the grid still loads is in its rows when it has loaded", async () => {
    const t = await grid();
    t.reads();
    const early = t.q.rows()[2]?.[0] as ItemID;
    await t.load((page) => {
      if (page !== 3) return;
      Object.assign(t.lib.tables.item.get(early) ?? {}, { color: 0xabcdef });
      t.emit(ready([early]));
    });
    await t.wait(ROWS_WAIT_MS);
    expect(t.reads().pages).toBe(9);
    expect(t.q.rows()).toEqual(await t.held());
    t.store.dispose();
  });

  it("a change in the feed beside it is not undone by an older record", async () => {
    const t = await grid();
    const [id] = t.below as [ItemID];
    // The record is on its way when the change comes.
    t.emit(ready([id]));
    t.pass(ROWS_WAIT_MS);
    await t.core.call("items.trash", { ids: [id] });
    await quiet();
    await t.wait(ROWS_WAIT_MS);
    expect(t.q.rows().some((r) => r[0] === id)).toBe(false);
    expect(t.q.rows()).toEqual(await t.held());
    t.store.dispose();
  });

  it("a count beside a search is asked for again only where a file can decide it", async () => {
    const plain = await grid({}, "newest", ItemCount);
    plain.reads();
    await plain.read(plain.items.slice(0, 5), { color: 1 });
    await plain.wait(CALM_MS);
    expect(plain.reads()).toEqual({ pages: 0, records: 0 });
    plain.store.dispose();
    const kinds = await grid({ kinds: ["video"] }, "newest", ItemCount);
    await kinds.wait(CALM_MS);
    kinds.reads();
    const { total } = kinds.q;
    const pictures = kinds.items.filter((id) => kinds.lib.tables.item.get(id)?.kind === "image");
    for (const id of pictures.slice(0, 4)) await kinds.read([id], { kind: "video" });
    await kinds.wait(CALM_MS);
    expect(kinds.reads()).toEqual({ pages: 2, records: 0 });
    expect(kinds.q.total).toBe(total + 4);
    kinds.store.dispose();
  });
});
