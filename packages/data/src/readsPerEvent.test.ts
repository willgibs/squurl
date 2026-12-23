import type { CollectionID, Event, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import { LibraryStore, PICTURES_GAP_MS } from "./index.ts";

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
    core,
    store,
    items,
    pass,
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

const ready = (itemIds: ItemID[]) =>
  ({
    event: "media.ready",
    at: "2026-11-13T09:30:00.000Z",
    itemIds,
    truncated: false,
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
