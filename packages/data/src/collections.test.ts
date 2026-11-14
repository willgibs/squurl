import type { Collection, CollectionID, ItemID } from "@squurl/api/types";
import {
  type CoreClient,
  CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import {
  addToCollection,
  createCollection,
  deleteCollection,
  LIMITS,
  LibraryStore,
  loadCovers,
  moveCollection,
  PartialChangeError,
  removeFromCollection,
  reorderPosition,
  undo,
  updateCollection,
  withOptimisticCollections,
} from "./index.ts";

const connect = (lib: MockLibrary): CoreClient =>
  createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));

const col = (id: string, position: number, parentId?: string): Collection =>
  ({
    id: id as CollectionID,
    name: id,
    position,
    itemCount: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    rev: 0,
    ...(parentId ? { parentId: parentId as CollectionID } : {}),
  }) as Collection;

async function itemIds(client: CoreClient, n: number): Promise<ItemID[]> {
  const res = await client.call("items.query", { filter: {}, sort: "newest", limit: n });
  return res.rows.map((r) => r[0]);
}

describe("collection commands", () => {
  it("create, rename, recolour and delete are each undoable", async () => {
    const lib = new MockLibrary({ items: 5 });
    const client = connect(lib);
    const before = (await client.call("collections.list")).collections.length;

    const made = await createCollection(client, { name: "Posters" });
    expect(made.collection.name).toBe("Posters");
    expect(made.activityIds).toHaveLength(1);

    const renamed = await updateCollection(client, made.collection.id, { name: "Prints" });
    expect(renamed.collection.name).toBe("Prints");
    const coloured = await updateCollection(client, made.collection.id, { color: "#e4422b" });
    expect(coloured.collection.color).toBe("#e4422b");

    await undo(client, coloured.activityIds);
    await undo(client, renamed.activityIds);
    const list = (await client.call("collections.list")).collections;
    const back = list.find((c) => c.id === made.collection.id);
    expect(back?.name).toBe("Posters");
    expect(back?.color).toBeUndefined();

    const gone = await deleteCollection(client, made.collection.id);
    expect(gone.deletedIds).toEqual([made.collection.id]);
    expect((await client.call("collections.list")).collections).toHaveLength(before);
    await undo(client, gone.activityIds);
    expect((await client.call("collections.list")).collections).toHaveLength(before + 1);
  });

  it("deleting a collection keeps its items, and undo brings the memberships back", async () => {
    const lib = new MockLibrary({ items: 6 });
    const client = connect(lib);
    const ids = await itemIds(client, 3);
    const { collection } = await createCollection(client, { name: "Kept" });
    await addToCollection(client, collection.id, ids);
    const gone = await deleteCollection(client, collection.id);
    expect((await client.call("items.get", { ids })).items).toHaveLength(3);
    await undo(client, gone.activityIds);
    const res = await client.call("items.query", { filter: { collectionId: collection.id } });
    expect(res.total).toBe(3);
  });

  it("a save can be in many collections, and removing it from one leaves the others", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    await client.call("items.add", { inputs: [{ kind: "note", text: "one" }] });
    const [id] = await itemIds(client, 1);
    const a = (await createCollection(client, { name: "A" })).collection;
    const b = (await createCollection(client, { name: "B" })).collection;
    await addToCollection(client, a.id, [id as ItemID]);
    await addToCollection(client, b.id, [id as ItemID]);
    const removed = await removeFromCollection(client, a.id, [id as ItemID]);
    expect(removed.changed).toBe(1);
    const item = (await client.call("items.get", { ids: [id as ItemID] })).items[0];
    expect(item?.collectionIds).toEqual([b.id]);
    await undo(client, removed.activityIds);
    const again = (await client.call("items.get", { ids: [id as ItemID] })).items[0];
    expect(new Set(again?.collectionIds)).toEqual(new Set([a.id, b.id]));
  });

  it("a removal split into runs reports the part that went through", async () => {
    const lib = new MockLibrary({ items: 0 });
    const real = connect(lib);
    const inputs = Array.from({ length: 25 }, (_, i) => ({ kind: "note" as const, text: `n${i}` }));
    await real.call("items.add", { inputs });
    const ids = await itemIds(real, 25);
    const { collection } = await createCollection(real, { name: "Split" });
    await addToCollection(real, collection.id, ids);
    let calls = 0;
    const client: CoreClient = {
      subscribe: real.subscribe,
      call: (async (c: string, ...args: unknown[]) => {
        if (c === "collections.removeItems" && ++calls === 2) {
          throw new CoreError({ code: "LIBRARY_LOCKED", message: "busy" });
        }
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(c, ...args);
      }) as CoreClient["call"],
    };
    const original = LIMITS.ids;
    (LIMITS as { ids: number }).ids = 10;
    try {
      const error = await removeFromCollection(client, collection.id, ids).catch((e) => e);
      expect(error).toBeInstanceOf(PartialChangeError);
      const partial = error as PartialChangeError;
      expect(partial.doneIds).toEqual(ids.slice(0, 10));
      expect(partial.requested).toBe(25);
      const left = await real.call("items.query", { filter: { collectionId: collection.id } });
      expect(left.total).toBe(15);
      await undo(real, partial.done.activityIds);
      const all = await real.call("items.query", { filter: { collectionId: collection.id } });
      expect(all.total).toBe(25);
    } finally {
      (LIMITS as { ids: number }).ids = original;
    }
  });

  it("covers put the chosen cover first, then the newest items", async () => {
    const lib = new MockLibrary({ items: 8 });
    const client = connect(lib);
    const ids = await itemIds(client, 5);
    const { collection } = await createCollection(client, { name: "Covered" });
    await addToCollection(client, collection.id, ids);
    const empty = (await createCollection(client, { name: "Empty" })).collection;
    const last = ids[4] as ItemID;
    const { collection: updated } = await updateCollection(client, collection.id, {
      coverItemId: last,
    });
    const covers = await loadCovers(client, [updated, empty]);
    const tiles = covers.get(collection.id)?.map((i) => i.id) ?? [];
    expect(tiles).toHaveLength(3);
    expect(tiles[0]).toBe(last);
    expect(new Set(tiles).size).toBe(3);
    expect(covers.get(empty.id)).toEqual([]);
  });
});

describe("reordering", () => {
  const list = [col("a", 1), col("b", 2), col("c", 3), col("d", 4)];

  it("lands between the new neighbours", () => {
    expect(reorderPosition(list, "d" as CollectionID, 1)).toBe(1.5);
    expect(reorderPosition(list, "a" as CollectionID, 3)).toBe(5);
    expect(reorderPosition(list, "c" as CollectionID, 0)).toBe(0);
  });

  it("is null when nothing moves", () => {
    expect(reorderPosition(list, "b" as CollectionID, 1)).toBeNull();
    expect(reorderPosition(list, "x" as CollectionID, 0)).toBeNull();
  });

  it("counts only neighbours with the same parent", () => {
    const nested = [col("a", 1), col("a1", 1, "a"), col("b", 2), col("c", 3)];
    // Dropping c right after a's child puts it between a and b.
    expect(reorderPosition(nested, "c" as CollectionID, 2)).toBe(1.5);
  });

  it("moves an item in the shown list", () => {
    expect(moveCollection(list, "d" as CollectionID, 0).map((c) => c.id)).toEqual([
      "d",
      "a",
      "b",
      "c",
    ]);
  });
});

describe("optimistic collections", () => {
  it("shows a change at once, keeps it once confirmed and drops it when refused", async () => {
    const lib = new MockLibrary({ items: 4 });
    const client = connect(lib);
    const store = new LibraryStore(client, { countInbox: false, debounceMs: 0 });
    await store.start();
    const first = store.getSnapshot().collections[0] as Collection;
    const rename = (name: string) => (l: readonly Collection[]) =>
      l.map((c) => (c.id === first.id ? { ...c, name } : c));

    // Refused: the name comes back.
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const refused = withOptimisticCollections(store, rename("Nope"), async () => {
      await gate;
      throw new Error("refused");
    });
    expect(store.getSnapshot().collections[0]?.name).toBe("Nope");
    release();
    await expect(refused).rejects.toThrow("refused");
    expect(store.getSnapshot().collections[0]?.name).toBe(first.name);

    // Confirmed: the name stays, and the fresh list carries it.
    await withOptimisticCollections(store, rename("Renamed"), () =>
      updateCollection(client, first.id, { name: "Renamed" }),
    );
    expect(store.getSnapshot().collections[0]?.name).toBe("Renamed");
    await vi.waitFor(async () => {
      const core = (await client.call("collections.list")).collections[0];
      expect(core?.name).toBe("Renamed");
      expect(store.getSnapshot().collections[0]?.name).toBe("Renamed");
    });
    store.dispose();
  });
});
