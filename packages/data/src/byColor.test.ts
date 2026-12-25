// The order by color (`by_color`) as the views keep it: a query goes into another order in place,
// and a picture that has been read finds the place its colors give it.
import type { AddInput, ItemID, ItemSort } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import { ItemQuery, LibraryStore, SHELF_ITEMS, ShelfStore } from "./index.ts";
import type { ItemChange } from "./library.ts";
import { affectsQuery, filesDecide, type RowsListener, type ViewQuery } from "./query.ts";
import type { Clock } from "./reading.ts";

const { signal } = new AbortController();
const COLORS = { red: 0xb3202a, green: 0x2f7d43, blue: 0x2348b0, black: 0x101010 };
/** Newest first: blue, black, red, green. */
const AGES = ["blue", "black", "red", "green"] as const;

/** Made for the mock's tests: it reads 33CCE5, a teal, in it. */
const PICTURE: AddInput = {
  kind: "data",
  mime: "image/png",
  base64:
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJElEQVR42mOQszkBRx8uycERLnGGQaiBGEXI4oNRw2g8DAoNAMGTgRCtQlhfAAAAAElFTkSuQmCC",
};

function setup(sort: ItemSort, pageSize = 3) {
  const lib = new MockLibrary({
    analysis: "manual",
    library: {
      collections: [],
      items: AGES.map((title, i) => ({
        title,
        age: (i + 1) * 1000,
        width: 100,
        height: 100,
        palette: [{ color: COLORS[title], share: 1000 }],
      })),
    },
  });
  const client = createCoreClient(inProcessTransport(lib.connect()));
  const q = new ItemQuery(client, { filter: {}, sort }, { pageSize });
  const names = (rows: readonly (readonly unknown[])[]) =>
    rows.map(([id]) => lib.tables.item.get(id as ItemID)?.title ?? "new");
  return { lib, client, q, names };
}

async function load(q: ItemQuery): Promise<void> {
  let cursor: string | null = null;
  do cursor = (await q.page(cursor, signal)).nextCursor;
  while (cursor !== null);
}

/** What the listeners heard: the rows' names, and whether they were in another order. */
function listen(q: ItemQuery, names: (rows: readonly (readonly unknown[])[]) => string[]) {
  const heard: [string[], boolean][] = [];
  const listener: RowsListener = (rows, _total, _only, reordered) =>
    heard.push([names(rows), reordered === true]);
  q.subscribe(listener);
  return heard;
}

describe("another order", () => {
  it("takes the order another list of the same saves has, at once and without a question", async () => {
    const { client, q, names } = setup("newest");
    await load(q);
    const other = new ItemQuery(client, { filter: {}, sort: "by_color" });
    // Not before the other list has every row.
    expect(q.takeOrder(other)).toBe(false);
    await load(other);
    const heard = listen(q, names);
    const call = vi.spyOn(client, "call");
    expect(q.takeOrder(other)).toBe(true);
    expect(heard).toEqual([[names(other.rows()), true]]);
    expect(q.total).toBe(4);
    // It is in that order now: asking for it reads nothing.
    await q.orderBy("by_color");
    expect(call).not.toHaveBeenCalled();
    // Nor from a list of other saves.
    const inbox = new ItemQuery(client, { filter: { scope: "unsorted" }, sort: "newest" });
    await load(inbox);
    expect(q.takeOrder(inbox)).toBe(false);
  });

  it("a copy has the rows at once, and goes on by itself", async () => {
    const { client, q, names } = setup("by_color");
    expect(q.copy()).toBeNull();
    await load(q);
    const call = vi.spyOn(client, "call");
    const copy = q.copy();
    if (!copy) throw new Error("no copy");
    expect(names(copy.rows())).toEqual(names(q.rows()));
    expect([copy.total, copy.complete]).toEqual([4, true]);
    expect(call).not.toHaveBeenCalled();
    q.dispose();
    const heard = listen(copy, names);
    await copy.orderBy("oldest");
    expect(heard).toEqual([[["green", "red", "black", "blue"], true]]);
  });

  it("a removal that waits for the core stays out of an order taken from another list", async () => {
    const { client, q, names } = setup("newest");
    await load(q);
    const other = new ItemQuery(client, { filter: {}, sort: "by_color" });
    await load(other);
    const [first] = q.rows();
    q.removeOptimistic(first ? [first[0]] : []);
    expect(q.takeOrder(other)).toBe(true);
    expect(names(q.rows())).not.toContain("blue");
    expect(q.total).toBe(3);
  });

  it("comes in place, in one piece, and says that it is one", async () => {
    const { q, names } = setup("newest");
    await load(q);
    const heard = listen(q, names);
    await q.orderBy("by_color");
    expect(q.query).toEqual<ViewQuery>({ filter: {}, sort: "by_color" });
    expect(heard).toEqual([[["red", "green", "blue", "black"], true]]);
    // The same again is nothing, and a read of the same order moves nothing.
    await q.orderBy("by_color");
    await q.refresh();
    expect(heard).toHaveLength(1);
    await q.orderBy("oldest");
    expect(heard.at(-1)).toEqual([["green", "red", "black", "blue"], true]);
  });

  it("asked for during the first load comes after it, and the newest choice wins", async () => {
    const { q, names } = setup("newest", 1);
    const heard = listen(q, names);
    const first = await q.page(null, signal);
    const byColor = q.orderBy("by_color");
    const oldest = q.orderBy("oldest");
    let cursor = first.nextCursor;
    while (cursor !== null) cursor = (await q.page(cursor, signal)).nextCursor;
    await Promise.all([byColor, oldest]);
    await vi.waitFor(() => expect(heard).toEqual([[["green", "red", "black", "blue"], true]]));
  });

  it("a core that does not answer leaves the rows as they are, and is asked again", async () => {
    const { client, q, names } = setup("newest");
    await load(q);
    const heard = listen(q, names);
    const call = client.call.bind(client);
    client.call = (() => Promise.reject(new Error("busy"))) as CoreClient["call"];
    await q.orderBy("by_color");
    expect(names(q.rows())).toEqual([...AGES]);
    client.call = call;
    await vi.waitFor(() => expect(heard).toEqual([[["red", "green", "blue", "black"], true]]), {
      timeout: 3000,
    });
  });
});

describe("a picture added in the order by color", () => {
  it("stands last until it is read, and then where its colors belong", async () => {
    const { lib, client, q, names } = setup("by_color");
    const store = new LibraryStore(client, { debounceMs: 0, countInbox: false });
    await store.start();
    store.onItemsChanged((c) => q.changed(c));
    await load(q);
    const heard = listen(q, names);
    await client.call("items.add", { inputs: [PICTURE] });
    await vi.waitFor(() =>
      expect(names(q.rows())).toEqual(["red", "green", "blue", "black", "new"]),
    );
    lib.finishAnalysis();
    await vi.waitFor(
      () => expect(names(q.rows())).toEqual(["red", "green", "new", "blue", "black"]),
      { timeout: 3000 },
    );
    // It took its place; the rows did not go into another order.
    expect(heard.some(([, reordered]) => reordered)).toBe(false);
    store.dispose();
  });

  it("is what decides whether every row is read again; in other orders it is not", () => {
    for (const read of [["item_text"], ["item_media", "item_color"]] as const) {
      expect(affectsQuery({}, read, "by_color")).toBe(true);
      expect(filesDecide({}, read, "by_color")).toBe(true);
      expect(filesDecide({}, read, "newest")).toBe(false);
    }
    expect(affectsQuery({}, ["item_text"], "newest")).toBe(false);
    expect(filesDecide({}, ["item"], "by_color")).toBe(false);
  });
});

describe("a collection's shelf", () => {
  it("takes in a picture from further on once its colors are read", async () => {
    const lib = new MockLibrary({
      analysis: "manual",
      library: {
        collections: [{ name: "Full" }],
        items: Array.from({ length: SHELF_ITEMS }, (_, i) => ({
          title: `black ${i}`,
          age: (i + 1) * 1000,
          width: 100,
          height: 100,
          palette: [{ color: COLORS.black, share: 1000 }],
          collections: ["Full"],
        })),
      },
    });
    const client = createCoreClient(inProcessTransport(lib.connect()));
    const library = new LibraryStore(client, { debounceMs: 1 });
    await library.start();
    const [full] = library.getSnapshot().collections;
    if (!full) throw new Error("no collection");
    const { outcomes } = await client.call("items.add", {
      inputs: [PICTURE],
      collectionId: full.id,
    });
    const [added] = outcomes;
    const id = added && "id" in added ? added.id : undefined;
    const store = new ShelfStore(client, library);
    store.follow((await client.call("collections.list")).collections, "by_color", 0);
    store.want([full.id]);
    const ids = () => store.get(full.id)?.rows.map((r) => r[0]) ?? [];
    await vi.waitFor(() => expect(ids()).toHaveLength(SHELF_ITEMS));
    // Not read yet, it stands last of all, past the shelf's end.
    expect(ids()).not.toContain(id);
    lib.finishAnalysis();
    await vi.waitFor(() => expect(ids()[0]).toBe(id));
  });

  it("is asked again calmly while many pictures are read elsewhere", async () => {
    const { client } = setup("by_color");
    const { collection } = await client.call("collections.create", { name: "Quiet" });
    let changed: (change: ItemChange) => void = () => {};
    const events = {
      onItemsChanged(fn: (change: ItemChange) => void) {
        changed = fn;
        return () => {};
      },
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
    const read: ItemChange = {
      itemIds: ["itm_elsewhere" as ItemID],
      entities: ["item_text"],
      truncated: false,
      atOnce: false,
    };
    const call = vi.spyOn(client, "call");
    const store = new ShelfStore(client, events, clock);
    store.follow([collection], "by_color", 0);
    store.want([collection.id]);
    await vi.waitFor(() => expect(store.ready).toBe(true));
    call.mockClear();
    // Ten seconds of an import: four events a second, none of an item on the shelf.
    for (let i = 0; i < 40; i++) {
      now += 250;
      for (const t of timers.splice(0)) (t.at <= now ? t.fn : () => timers.push(t))();
      changed(read);
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(call.mock.calls.length).toBeGreaterThan(5);
    expect(call.mock.calls.length).toBeLessThanOrEqual(11);
    // In another order such a change is nothing to it.
    store.follow([collection], "newest", 0);
    await vi.waitFor(() => expect(store.ready).toBe(true));
    await new Promise((r) => setTimeout(r, 5));
    now += 5000;
    for (const t of timers.splice(0)) t.fn();
    await new Promise((r) => setTimeout(r, 5));
    call.mockClear();
    changed(read);
    now += 5000;
    for (const t of timers.splice(0)) t.fn();
    await new Promise((r) => setTimeout(r, 5));
    expect(call).not.toHaveBeenCalled();
  });
});
