import type { Collection, CollectionID, HexColor, ItemID, UndoTarget } from "@squurl/api/types";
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
  applyReorder,
  coreOrder,
  createCollection,
  deleteCollection,
  hideCollection,
  type ItemChange,
  isSiblingsChanged,
  LIMITS,
  LibraryStore,
  moveCollection,
  PartialChangeError,
  removeFromCollection,
  reorderCollections,
  reorderPlan,
  siblingIndex,
  siblingPlace,
  undo,
  unhideCollection,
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
  it("create, rename, recolor and delete are each undoable", async () => {
    const lib = new MockLibrary({ items: 5 });
    const client = connect(lib);
    const before = (await client.call("collections.list")).collections.length;

    const made = await createCollection(client, { name: "Posters" });
    expect(made.collection.name).toBe("Posters");
    expect(made.undo).toBeDefined();

    const renamed = await updateCollection(client, made.collection.id, { name: "Prints" });
    expect(renamed.collection.name).toBe("Prints");
    const colored = await updateCollection(client, made.collection.id, { color: "#e4422b" });
    expect(colored.collection.color).toBe("#e4422b");

    await undo(client, colored.undo as UndoTarget);
    await undo(client, renamed.undo as UndoTarget);
    const list = (await client.call("collections.list")).collections;
    const back = list.find((c) => c.id === made.collection.id);
    expect(back?.name).toBe("Posters");
    expect(back?.color).toBeUndefined();

    const gone = await deleteCollection(client, made.collection.id);
    expect(gone.deletedIds).toEqual([made.collection.id]);
    expect((await client.call("collections.list")).collections).toHaveLength(before);
    await undo(client, gone.undo as UndoTarget);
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
    await undo(client, gone.undo as UndoTarget);
    const res = await client.call("items.query", { filter: { collectionIds: [collection.id] } });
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
    await undo(client, removed.undo as UndoTarget);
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
      const left = await real.call("items.query", { filter: { collectionIds: [collection.id] } });
      expect(left.total).toBe(15);
      await undo(real, partial.done.undo as UndoTarget);
      const all = await real.call("items.query", { filter: { collectionIds: [collection.id] } });
      expect(all.total).toBe(25);
    } finally {
      (LIMITS as { ids: number }).ids = original;
    }
  });
});

describe("reordering", () => {
  const list = [col("a", 1), col("b", 2), col("c", 3), col("d", 4)];

  const order = (id: string, to: number, from = list) =>
    reorderPlan(from, id as CollectionID, to)?.ids ?? null;

  it("sends the whole level in its new order", () => {
    expect(order("d", 1)).toEqual(["a", "d", "b", "c"]);
    expect(order("a", 3)).toEqual(["b", "c", "d", "a"]);
    expect(order("c", 0)).toEqual(["c", "a", "b", "d"]);
  });

  it("is null when nothing moves", () => {
    expect(order("b", 1)).toBeNull();
    expect(order("x", 0)).toBeNull();
  });

  it("counts only siblings, and names the parent of a nested level", () => {
    const nested = [col("a", 1), col("a1", 1, "a"), col("b", 2), col("c", 3), col("a2", 2, "a")];
    // Dropping c right after a's child puts it between a and b.
    expect(reorderPlan(nested, "c" as CollectionID, 2)).toEqual({ ids: ["a", "c", "b"] });
    expect(reorderPlan(nested, "a2" as CollectionID, 1)).toEqual({
      parentId: "a",
      ids: ["a2", "a1"],
    });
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

describe("review: nothing lost, nothing drifts", () => {
  it("deleting a parent takes its child, and one undo restores both with their saves", async () => {
    const lib = new MockLibrary({ items: 6 });
    const client = connect(lib);
    const ids = await itemIds(client, 4);
    const parent = (await createCollection(client, { name: "Parent" })).collection;
    const made = await client.call("collections.create", { name: "Child", parentId: parent.id });
    const child = made.collection;
    await addToCollection(client, parent.id, ids.slice(0, 2));
    await addToCollection(client, child.id, ids.slice(2, 4));
    const gone = await deleteCollection(client, parent.id);
    expect(new Set(gone.deletedIds)).toEqual(new Set([parent.id, child.id]));
    await undo(client, gone.undo as UndoTarget);
    const list = (await client.call("collections.list")).collections;
    expect(list.find((c) => c.id === child.id)?.parentId).toBe(parent.id);
    const inChild = await client.call("items.query", { filter: { collectionIds: [child.id] } });
    const inParent = await client.call("items.query", { filter: { collectionIds: [parent.id] } });
    expect(new Set(inChild.rows.map((r) => r[0]))).toEqual(new Set(ids.slice(2, 4)));
    expect(inParent.total).toBe(2);
  });

  it("replacing a cover undoes to the cover before it", async () => {
    const lib = new MockLibrary({ items: 6 });
    const client = connect(lib);
    const ids = await itemIds(client, 2);
    const c = (await createCollection(client, { name: "Covered" })).collection;
    await addToCollection(client, c.id, ids);
    await updateCollection(client, c.id, { coverItemId: ids[0] as ItemID });
    const replaced = await updateCollection(client, c.id, { coverItemId: ids[1] as ItemID });
    await undo(client, replaced.undo as UndoTarget);
    const list = (await client.call("collections.list")).collections;
    expect(list.find((x) => x.id === c.id)?.coverItemId).toBe(ids[0]);
  });

  it("a move is one change: the core shows the new order and one undo puts it back", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    for (const name of ["A", "B", "C", "D"]) await createCollection(client, { name });
    const mine = async () =>
      (await client.call("collections.list")).collections.filter((c) =>
        ["A", "B", "C", "D"].includes(c.name),
      );
    const shown = coreOrder((await client.call("collections.list")).collections);
    const find = (name: string) => shown.find((c) => c.name === name) as Collection;
    // D right after A.
    const plan = reorderPlan(shown, find("D").id, shown.indexOf(find("A")) + 1);
    expect(plan).not.toBeNull();
    const r = await reorderCollections(client, plan as NonNullable<typeof plan>);
    expect(r.undo).toBeDefined();
    expect((await mine()).map((c) => c.name)).toEqual(["A", "D", "B", "C"]);
    await undo(client, r.undo as UndoTarget);
    expect((await mine()).map((c) => c.name)).toEqual(["A", "B", "C", "D"]);
  });

  it("a level that changed meanwhile is refused as siblings_changed, and nothing moves", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    for (const name of ["A", "B"]) await createCollection(client, { name });
    const shown = coreOrder((await client.call("collections.list")).collections);
    const plan = reorderPlan(shown, (shown[shown.length - 1] as Collection).id, 0);
    await createCollection(client, { name: "C" });
    const err = await reorderCollections(client, plan as NonNullable<typeof plan>).catch(
      (e: unknown) => e,
    );
    expect(isSiblingsChanged(err)).toBe(true);
    expect(isSiblingsChanged(new Error("no"))).toBe(false);
    const after = coreOrder((await client.call("collections.list")).collections);
    expect(after.slice(0, shown.length).map((c) => c.id)).toEqual(shown.map((c) => c.id));
  });

  it("a refused move with its events lost: rolled back, read again, nothing lost or doubled", async () => {
    const lib = new MockLibrary({ items: 0 });
    const real = connect(lib);
    // The store hears no events, so only the read after the refusal can show the new list.
    const client: CoreClient = { ...real, subscribe: () => () => {} };
    for (const name of ["A", "B"]) await createCollection(real, { name });
    const store = new LibraryStore(client, { countInbox: false, debounceMs: 0 });
    await store.start();
    const names = () => store.getSnapshot().collections.map((c) => c.name);
    let other: CollectionID | null = null;
    for (const [why, change] of [
      [
        "added",
        async () => {
          other = (await createCollection(real, { name: "C" })).collection.id;
        },
      ],
      ["deleted", () => deleteCollection(real, other as CollectionID)],
    ] as const) {
      const shown = store.getSnapshot().collections;
      const plan = reorderPlan(shown, (shown[shown.length - 1] as Collection).id, 0);
      expect(plan, why).not.toBeNull();
      await change();
      const err = await withOptimisticCollections(
        store,
        (l) => applyReorder(l, plan as NonNullable<typeof plan>),
        () => reorderCollections(client, plan as NonNullable<typeof plan>),
      ).catch((e: unknown) => e);
      // The mock answers siblings_changed for both; the Swift core may answer NOT_FOUND for a
      // collection that has gone. Either way the list is read again.
      expect(err, why).toBeInstanceOf(CoreError);
      await store.reloadCollections();
      const core = coreOrder((await real.call("collections.list")).collections);
      expect(names(), why).toEqual(core.map((c) => c.name));
      expect(new Set(names()).size, why).toBe(names().length);
    }
  });

  it("keyboard moves step over a parent's children; the core's order keeps families together", () => {
    const nested = [col("a", 1), col("a1", 1, "a"), col("b", 2), col("c", 3)];
    // b one place earlier lands before a (not between a and its child).
    expect(siblingIndex(nested, "b" as CollectionID, -1)).toBe(0);
    // a one place later lands after b, past its own child.
    const to = siblingIndex(nested, "a" as CollectionID, 1) as number;
    const plan = reorderPlan(nested, "a" as CollectionID, to);
    expect(plan).toEqual({ ids: ["b", "a", "c"] });
    const moved = applyReorder(nested, plan as NonNullable<typeof plan>);
    expect(moved.map((c) => c.id)).toEqual(["b", "a", "a1", "c"]);
    // A child moves among its own siblings only.
    expect(siblingIndex(nested, "a1" as CollectionID, 1)).toBeNull();
    expect(siblingPlace(nested, "c" as CollectionID)).toEqual({ index: 2, count: 3 });
  });
});

describe("review: optimistic changes in flight", () => {
  const gate = () => {
    let open!: () => void;
    let fail!: (e: Error) => void;
    const p = new Promise<void>((r, j) => {
      open = r;
      fail = j;
    });
    return { p, open, fail };
  };

  it("two changes at once: the second refused leaves the first, answers in any order", async () => {
    const lib = new MockLibrary({ items: 2 });
    const client = connect(lib);
    const store = new LibraryStore(client, { countInbox: false, debounceMs: 0 });
    await store.start();
    const [x, y] = store.getSnapshot().collections as [Collection, Collection];
    const rename = (id: CollectionID, name: string) => (l: readonly Collection[]) =>
      l.map((c) => (c.id === id ? { ...c, name } : c));
    const first = gate();
    const second = gate();
    const a = withOptimisticCollections(store, rename(x.id, "X2"), async () => {
      await first.p;
      return updateCollection(client, x.id, { name: "X2" });
    });
    const b = withOptimisticCollections(store, rename(y.id, "Y2"), async () => {
      await second.p;
      throw new Error("refused");
    });
    const shown = (id: CollectionID) =>
      store.getSnapshot().collections.find((c) => c.id === id)?.name;
    expect([shown(x.id), shown(y.id)]).toEqual(["X2", "Y2"]);
    // The second answers first, refused: only its change is taken back.
    second.fail(new Error("refused"));
    await expect(b).rejects.toThrow("refused");
    expect([shown(x.id), shown(y.id)]).toEqual(["X2", y.name]);
    first.open();
    await a;
    await vi.waitFor(() => expect([shown(x.id), shown(y.id)]).toEqual(["X2", y.name]));
    store.dispose();
  });

  it("another client's change while ours is pending shows both, and ours is kept", async () => {
    const lib = new MockLibrary({ items: 2, agentAccess: true });
    const client = connect(lib);
    const agent = createCoreClient(inProcessTransport(lib.connect({ kind: "agent" })));
    const store = new LibraryStore(client, { countInbox: false, debounceMs: 0 });
    await store.start();
    const [x, y] = store.getSnapshot().collections as [Collection, Collection];
    const hold = gate();
    const ours = withOptimisticCollections(
      store,
      (l) => l.map((c) => (c.id === x.id ? { ...c, color: "#e4422b" as HexColor } : c)),
      async () => {
        await hold.p;
        return updateCollection(client, x.id, { color: "#e4422b" as HexColor });
      },
    );
    await agent.call("collections.update", { id: y.id, name: "From an agent" });
    await vi.waitFor(() =>
      expect(store.getSnapshot().collections.find((c) => c.id === y.id)?.name).toBe(
        "From an agent",
      ),
    );
    expect(store.getSnapshot().collections.find((c) => c.id === x.id)?.color).toBe("#e4422b");
    hold.open();
    await ours;
    await vi.waitFor(() => {
      const list = store.getSnapshot().collections;
      expect(list.find((c) => c.id === x.id)?.color).toBe("#e4422b");
      expect(list.find((c) => c.id === y.id)?.name).toBe("From an agent");
    });
    store.dispose();
  });
});

describe("a collection that is hidden", () => {
  it("has whatever shows items read them again, and again when it is back", async () => {
    const lib = new MockLibrary({ items: 5 });
    const client = connect(lib);
    const { collection } = await client.call("collections.create", { name: "Northlight" });
    await client.call("items.add", {
      inputs: [
        { kind: "note", text: "harbor" },
        { kind: "note", text: "pier" },
      ],
      collectionId: collection.id,
    });
    const store = new LibraryStore(client, { debounceMs: 0 });
    await store.start();
    const heard: ItemChange[] = [];
    store.onItemsChanged((change) => heard.push(change));
    // Nothing went or came at the first read.
    expect(heard).toEqual([]);
    expect(store.getSnapshot().info?.itemCount).toBe(7);

    await hideCollection(client, collection.id);
    await vi.waitFor(() => expect(heard).toMatchObject([{ truncated: true, atOnce: true }]));
    await vi.waitFor(() => expect(store.getSnapshot().info?.itemCount).toBe(5));

    // One that stays hidden and changes its name takes nothing out of sight.
    await updateCollection(client, collection.id, { name: "Northern Light" });
    await vi.waitFor(() =>
      expect(store.getSnapshot().hidden).toMatchObject([{ name: "Northern Light" }]),
    );
    expect(heard).toHaveLength(1);

    await unhideCollection(client, collection.id);
    await vi.waitFor(() => expect(heard).toHaveLength(2));
    await vi.waitFor(() => expect(store.getSnapshot().info?.itemCount).toBe(7));
    store.dispose();
  });
});
