import type { Collection, CollectionID, Item, ItemID, ItemKind } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import { type Clock, CollectionPictures, LibraryStore, PICTURES_GAP_MS } from "./index.ts";

const POSTERS = "col_posters" as CollectionID;
const collection = (id: CollectionID, over: Partial<Collection> = {}) =>
  ({ id, name: id, position: 1, itemCount: 0, rev: 1, ...over }) as Collection;

let n = 0;
/** An item of the fake library, newer than the ones made before it. */
function item(over: Partial<Item> = {}): Item {
  n++;
  return {
    id: `itm_${String(n).padStart(4, "0")}`,
    kind: "image",
    mime: "image/png",
    width: 40,
    height: 30,
    color: 0x336699,
    rev: 1,
    collectionIds: [POSTERS],
    tags: [],
    ...over,
  } as unknown as Item;
}
const link = () => item({ kind: "url", mime: undefined, color: undefined, width: 0, height: 0 });
/** Saved, its thumbnail not made yet. */
const waiting = (over: Partial<Item> = {}) => item({ color: undefined, ...over });

/** A core of `items.query` and `items.get` over a list the test changes, and what it was asked. */
function fakeCore(items: Item[]) {
  const asked: { command: string; params: unknown }[] = [];
  let failing = false;
  const client = {
    subscribe: () => () => {},
    call: async (command: string, params: unknown) => {
      asked.push({ command, params });
      if (failing) throw new Error("busy");
      if (command === "items.get") {
        const { ids } = params as { ids: ItemID[] };
        return { items: items.filter((x) => ids.includes(x.id)), missing: [] };
      }
      const { filter, limit } = params as {
        filter: { collectionIds: CollectionID[]; kinds: ItemKind[] };
        limit: number;
      };
      const rows = items
        .filter((x) => !x.trashedAt && !x.hiddenAt && filter.kinds.includes(x.kind))
        .filter((x) => filter.collectionIds.every((id) => x.collectionIds.includes(id)))
        .sort((a, b) => (a.id < b.id ? 1 : -1));
      return {
        total: rows.length,
        cursor: null,
        rows: rows.slice(0, limit).map((x) => [x.id, x.width, x.height, x.color ?? null]),
      };
    },
  } as unknown as CoreClient;
  const queries = () => asked.filter((a) => a.command === "items.query").length;
  return { client, items, asked, queries, fail: (on: boolean) => (failing = on) };
}

function manualClock() {
  let now = 0;
  const due: { at: number; fn: () => void }[] = [];
  const clock: Clock = {
    now: () => now,
    after(ms, fn) {
      const entry = { at: now + ms, fn };
      due.push(entry);
      return () => void due.splice(due.indexOf(entry), 1);
    },
  };
  const pass = (ms: number) => {
    now += ms;
    for (const e of due.splice(0)) e.at <= now ? e.fn() : due.push(e);
  };
  return { clock, pass, waiting: () => due.length };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

/** The picture shown for one collection of `items`. */
async function shown(items: Item[], over: Partial<Collection> = {}) {
  const core = fakeCore(items);
  const p = new CollectionPictures(core.client);
  p.follow([collection(POSTERS, over)]);
  p.want(POSTERS);
  await settle();
  return { picture: p.get(POSTERS), core };
}

describe("which picture stands for a collection", () => {
  it("is the newest one in it", async () => {
    const [, newest] = [item(), item()];
    expect((await shown([item({ collectionIds: [] }), newest as Item])).picture).toBe(newest);
  });

  it("is the cover the person chose, however old", async () => {
    const cover = item();
    expect((await shown([cover, item()], { coverItemId: cover.id })).picture).toBe(cover);
  });

  it("passes over a cover that is hidden, in the Trash, or no longer in the collection", async () => {
    for (const gone of [
      { hiddenAt: "2026-12-21T12:00:00.000Z" },
      { trashedAt: "2026-12-21T12:00:00.000Z" },
      { collectionIds: [] },
    ]) {
      const cover = item(gone as Partial<Item>);
      const other = item();
      expect((await shown([cover, other], { coverItemId: cover.id })).picture).toBe(other);
    }
  });

  it("passes over one whose thumbnail is not made yet, for the last one that is", async () => {
    const ready = item();
    expect((await shown([ready, waiting()])).picture).toBe(ready);
    expect((await shown([waiting()], { itemCount: 1 })).picture).toBe("words");
  });

  it("finds a picture under any number of links, in at most two queries", async () => {
    const picture = item();
    const { picture: found, core } = await shown([picture, ...Array.from({ length: 30 }, link)]);
    expect(found).toBe(picture);
    expect(core.queries()).toBe(2);
  });

  it("takes a PDF's page and a drawing, which has no thumbnail and no color", async () => {
    const pdf = item({ kind: "file", mime: "application/pdf" });
    expect((await shown([pdf])).picture).toBe(pdf);
    const svg = waiting({ mime: "image/svg+xml", width: 0, height: 0 });
    expect((await shown([svg])).picture).toBe(svg);
  });

  it("is none for an empty collection, and says so of one that holds only links and notes", async () => {
    expect((await shown([])).picture).toBe("empty");
    const note = item({ kind: "note", mime: undefined, color: undefined, width: 0, height: 0 });
    expect((await shown([link(), note], { itemCount: 2 })).picture).toBe("words");
  });
});

describe("what it costs", () => {
  const many = Array.from({ length: 200 }, (_, i) =>
    collection(`col_${i}` as CollectionID, { position: i }),
  );

  it("asks only for the collections in sight, once, whoever draws them", async () => {
    const core = fakeCore(many.map((c) => item({ collectionIds: [c.id] })));
    const p = new CollectionPictures(core.client);
    p.follow(many);
    await settle();
    expect(core.asked).toEqual([]);
    for (const c of many.slice(0, 20)) p.want(c.id);
    p.want(many[0]?.id as CollectionID);
    await settle();
    expect(core.queries()).toBe(20);
    expect(core.asked.filter((a) => a.command === "items.get")).toHaveLength(1);
    p.want(many[20]?.id as CollectionID);
    await settle();
    expect(core.queries()).toBe(21);
  });

  it("reads again at most once a second while changes keep coming, and ends on the last", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    p.follow([collection(POSTERS)]);
    p.want(POSTERS);
    await settle();
    expect(core.queries()).toBe(1);
    for (let i = 0; i < 8; i++) {
      core.items.push(item());
      p.follow([collection(POSTERS)]);
      pass(100);
      await settle();
    }
    expect(core.queries()).toBe(1);
    pass(PICTURES_GAP_MS);
    await settle();
    expect(core.queries()).toBe(2);
    expect(p.get(POSTERS)).toBe(core.items.at(-1));
  });

  it("says when a picture is current: not while it is read, nor while a change waits", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    p.follow([collection(POSTERS)]);
    p.want(POSTERS);
    expect(p.current(POSTERS)).toBe(false);
    await settle();
    expect(p.current(POSTERS)).toBe(true);
    p.follow([collection(POSTERS)]);
    expect(p.current(POSTERS)).toBe(false);
    pass(PICTURES_GAP_MS);
    await settle();
    expect(p.current(POSTERS)).toBe(true);
    // Nor between a change and the list that follows it, unless that list never comes.
    p.expect();
    expect(p.current(POSTERS)).toBe(false);
    p.expect(false);
    expect(p.current(POSTERS)).toBe(true);
  });

  it("stops asking for a mark that left the screen, and keeps its picture", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    p.follow([collection(POSTERS)]);
    const release = p.want(POSTERS);
    await settle();
    release();
    release();
    pass(PICTURES_GAP_MS);
    p.follow([collection(POSTERS)]);
    await settle();
    expect(core.queries()).toBe(1);
    expect(p.get(POSTERS)).toBe(core.items[0]);
  });

  it("tells nobody when the pictures are the same", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    const heard = vi.fn();
    p.subscribe(heard);
    p.follow([collection(POSTERS)]);
    p.want(POSTERS);
    await settle();
    expect(heard).toHaveBeenCalledTimes(1);
    pass(PICTURES_GAP_MS);
    core.items[0] = { ...(core.items[0] as Item) };
    p.follow([collection(POSTERS)]);
    await settle();
    expect(core.queries()).toBe(2);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("keeps the picture when the core refuses, and reads it with the next change", async () => {
    const { clock, pass } = manualClock();
    const core = fakeCore([item()]);
    const p = new CollectionPictures(core.client, undefined, clock);
    p.follow([collection(POSTERS)]);
    p.want(POSTERS);
    await settle();
    core.items.push(item());
    core.fail(true);
    pass(PICTURES_GAP_MS);
    p.follow([collection(POSTERS)]);
    await settle();
    expect(core.queries()).toBe(2);
    expect(p.get(POSTERS)).toBe(core.items[0]);
    core.fail(false);
    pass(PICTURES_GAP_MS);
    p.follow([collection(POSTERS)]);
    await settle();
    expect(p.get(POSTERS)).toBe(core.items[1]);
  });
});

describe("in a library", () => {
  it("follows a picture added, moved to the Trash and brought back", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
    const { clock, pass } = manualClock();
    const store = new LibraryStore(client, { debounceMs: 0, countInbox: false, clock });
    await store.start();
    const { collection: c } = await client.call("collections.create", { name: "Posters" });
    store.pictures.want(c.id);
    const next = async (id: ItemID | "empty") => {
      await vi.waitFor(() => {
        pass(PICTURES_GAP_MS);
        const p = store.pictures.get(c.id);
        expect(typeof p === "object" ? p.id : p).toBe(id);
      });
    };
    await next("empty");

    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const { outcomes } = await client.call("items.add", {
      inputs: [{ kind: "data", mime: "image/png", base64: png, collectionIds: [c.id] } as never],
    });
    const added = outcomes[0];
    if (added?.status !== "added") throw new Error("not added");
    await client.call("collections.addItems", { id: c.id, itemIds: [added.id] });
    await next(added.id);
    await client.call("items.trash", { ids: [added.id] });
    await next("empty");
    await client.call("items.restore", { ids: [added.id] });
    await next(added.id);
    // From the moment the change is heard, not only once the list is read again.
    await vi.waitFor(() => expect(store.pictures.current(c.id)).toBe(true));
    const heard = new Promise<boolean>((done) => {
      const off = store.onItemsChanged(() => {
        off();
        queueMicrotask(() => done(store.pictures.current(c.id)));
      });
    });
    await client.call("items.trash", { ids: [added.id] });
    expect(await heard).toBe(false);
    store.dispose();
  });
});
