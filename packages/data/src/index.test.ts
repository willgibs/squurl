import { LAYOUT_PAGE_DEFAULT, MAX_IDS, MAX_REQUEST_BYTES } from "@squurl/api";
import type { Event, Item, ItemID, UndoTarget } from "@squurl/api/types";
import {
  type CoreClient,
  CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, test, vi } from "vitest";
import { CALM_MOST_MS } from "./calm.ts";
import {
  addFiles,
  addPaths,
  addTag,
  affectsQuery,
  changeState,
  deleteForever,
  emptyTrash,
  followItem,
  type ItemChange,
  ItemQuery,
  LIMITS,
  LibraryStore,
  PartialChangeError,
  PictureTextMatches,
  queryKey,
  removeDescriptions,
  removeTag,
  undo,
  type ViewRow,
  withOptimisticRemoval,
} from "./index.ts";

const signal = new AbortController().signal;

function connect(lib: MockLibrary, kind: "app" | "agent" = "app"): CoreClient {
  return createCoreClient(inProcessTransport(lib.connect({ kind })));
}

/** Loads a query the way the grid does: every page, in order. */
async function loadAll(q: ItemQuery): Promise<ViewRow[]> {
  const rows: ViewRow[] = [];
  let cursor: string | null = null;
  do {
    const page = await q.page(cursor, signal);
    rows.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return rows;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Wraps a client so calls to one command wait until the test releases them, one by one in any
 * order: for answers that arrive late or out of order.
 */
function heldClient(real: CoreClient, command: string) {
  const held: { release: () => void }[] = [];
  let holding = false;
  const client: CoreClient = {
    subscribe: real.subscribe,
    call: (async (c: string, ...args: unknown[]) => {
      const result = await (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
        c,
        ...args,
      );
      if (holding && c === command) {
        await new Promise<void>((release) => held.push({ release }));
      }
      return result;
    }) as CoreClient["call"],
  };
  return {
    client,
    hold: (on: boolean) => {
      holding = on;
    },
    held,
  };
}

test("builds query keys", () => {
  expect(queryKey("items.query")).toEqual(["items.query"]);
  expect(queryKey("items.query", { q: "x" })).toEqual(["items.query", { q: "x" }]);
});

test("limits match the contract", () => {
  expect(LIMITS.pageSize).toBe(LAYOUT_PAGE_DEFAULT);
  expect(LIMITS.ids).toBe(MAX_IDS);
  expect(LIMITS.requestBytes).toBe(MAX_REQUEST_BYTES);
});

describe("ItemQuery", () => {
  it("pages through every row in order and fetches records in 500s", async () => {
    const lib = new MockLibrary({ items: 1200 });
    const client = connect(lib);
    const spy = vi.spyOn(client, "call");
    const q = new ItemQuery(client, { filter: {}, sort: "newest" }, { pageSize: 500 });
    const rows = await loadAll(q);
    const total = (await client.call("library.info")).itemCount;
    expect(rows.length).toBe(total);
    expect(q.complete).toBe(true);
    expect(spy.mock.calls.filter(([c]) => c === "items.query").length).toBe(Math.ceil(total / 500));
    const ids = rows.slice(0, 700).map((r) => r[0]);
    const recs = await q.records(ids, signal);
    expect(recs.size).toBe(700);
    expect(spy.mock.calls.filter(([c]) => c === "items.get").length).toBe(2);
  });

  it("refreshes when another client adds an item, and reports the new rows", async () => {
    const lib = new MockLibrary({ items: 20, agentAccess: true });
    const app = connect(lib);
    const agent = connect(lib, "agent");
    const q = new ItemQuery(app, { filter: {}, sort: "newest" });
    const before = await loadAll(q);
    const seen: (readonly ViewRow[])[] = [];
    q.subscribe((rows) => seen.push(rows));
    const res = await agent.call("items.add", { inputs: [{ kind: "note", text: "hello" }] });
    const added = res.outcomes[0];
    if (added?.status !== "added") throw new Error("not added");
    await q.refresh();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.length).toBe(before.length + 1);
    expect(seen[0]?.[0]?.[0]).toBe(added.id);
    // Nothing changed: no new rows are announced.
    await q.refresh();
    expect(seen).toHaveLength(1);
  });

  it("removes optimistically, keeps them gone on success and restores them on failure", async () => {
    const lib = new MockLibrary({ items: 20 });
    const client = connect(lib);
    const q = new ItemQuery(client, { filter: {}, sort: "newest" });
    const rows = await loadAll(q);
    const ids = rows.slice(0, 3).map((r) => r[0]);
    const seen: number[] = [];
    q.subscribe((r) => seen.push(r.length));

    await withOptimisticRemoval(q, ids, () => changeState(client, "trash", ids));
    expect(seen[0]).toBe(rows.length - 3); // at once
    await vi.waitFor(() => expect(q.rows().length).toBe(rows.length - 3));
    expect(q.rows().some((r) => ids.includes(r[0]))).toBe(false);

    const more = q
      .rows()
      .slice(0, 2)
      .map((r) => r[0]);
    const failing = withOptimisticRemoval(q, more, async () => {
      await tick();
      throw new CoreError({ code: "INTERNAL", message: "boom" });
    });
    expect(q.rows().length).toBe(rows.length - 5);
    await expect(failing).rejects.toThrow("boom");
    expect(q.rows().length).toBe(rows.length - 3); // rolled back
  });

  it("a refresh that overlaps a reload of the first page is not applied on top of it", async () => {
    const lib = new MockLibrary({ items: 30 });
    const h = heldClient(connect(lib), "items.query");
    const q = new ItemQuery(h.client, { filter: {}, sort: "newest" }, { pageSize: 10 });
    const rows = await loadAll(q);
    h.hold(true);
    const refresh = q.refresh();
    await vi.waitFor(() => expect(h.held.length).toBe(1));
    h.hold(false);
    // The grid starts over while the refresh's first page is still on its way.
    const first = await q.page(null, signal);
    h.held[0]?.release();
    // Let the stale refresh finish its later pages; the reload is still on its first page.
    await refresh;
    let cursor = first.nextCursor;
    while (cursor !== null) cursor = (await q.page(cursor, signal)).nextCursor;
    await vi.waitFor(() => expect(q.complete).toBe(true));
    const ids = q.rows().map((r) => r[0]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(rows.length);
  });

  it("when part of a split change fails, that part stays gone and can be undone", async () => {
    const lib = new MockLibrary({ items: 0 });
    const real = connect(lib);
    const inputs = Array.from({ length: 30 }, (_, i) => ({ kind: "note" as const, text: `p${i}` }));
    await real.call("items.add", { inputs });
    let trashCalls = 0;
    const client: CoreClient = {
      subscribe: real.subscribe,
      call: (async (c: string, ...args: unknown[]) => {
        if (c === "items.trash" && ++trashCalls === 2) {
          throw new CoreError({ code: "LIBRARY_LOCKED", message: "busy" });
        }
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(c, ...args);
      }) as CoreClient["call"],
    };
    const q = new ItemQuery(client, { filter: {}, sort: "newest" });
    const rows = await loadAll(q);
    const ids = rows.map((r) => r[0]);
    const original = LIMITS.ids;
    (LIMITS as { ids: number }).ids = 10;
    try {
      const run = withOptimisticRemoval(q, ids, () => changeState(client, "trash", ids));
      const error = await run.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PartialChangeError);
      const partial = error as PartialChangeError;
      expect(partial.doneIds).toEqual(ids.slice(0, 10));
      expect(partial.done.activityIds).toHaveLength(1);
      expect(partial.requested).toBe(30);
      // The first ten went to the Trash and stay out of the view; the other twenty are back.
      expect(q.rows().map((r) => r[0])).toEqual(ids.slice(10));
      await vi.waitFor(async () => expect((await real.call("library.info")).trashCount).toBe(10));
      await undo(real, partial.done.undo as UndoTarget);
      expect((await real.call("library.info")).trashCount).toBe(0);
    } finally {
      (LIMITS as { ids: number }).ids = original;
    }
  });

  it("a refresh during an in-flight removal does not bring the items back", async () => {
    const lib = new MockLibrary({ items: 10 });
    const client = connect(lib);
    const q = new ItemQuery(client, { filter: {}, sort: "newest" });
    const rows = await loadAll(q);
    const id = rows[0]?.[0] as ItemID;
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const done = withOptimisticRemoval(q, [id], async () => {
      await gate;
      return changeState(client, "trash", [id]);
    });
    await q.refresh(); // the core still has the item
    expect(q.rows().some((r) => r[0] === id)).toBe(false);
    release();
    await done;
    await vi.waitFor(() => expect(q.rows().length).toBe(rows.length - 1));
  });
});

describe("deleteForever and emptyTrash", () => {
  it("delete only what is in the trash, and only for the app's own client", async () => {
    const lib = new MockLibrary({ items: 20, seed: 4, agentAccess: true });
    const client = connect(lib);
    const { rows } = await client.call("items.query", { filter: {}, sort: "newest" });
    const [a, b, c, out] = rows.map((r) => r[0] as ItemID);
    if (!a || !b || !c || !out) throw new Error("too few items");
    await changeState(client, "trash", [a, b, c]);

    const agent = connect(lib, "agent");
    await expect(deleteForever(agent, [a])).rejects.toMatchObject({ code: "SCOPE_DENIED" });
    await expect(emptyTrash(agent)).rejects.toMatchObject({ code: "SCOPE_DENIED" });

    expect(await deleteForever(client, [a, b, out])).toEqual({ deleted: 2, deletedIds: [a, b] });
    const before = (await client.call("library.info")).trashCount;
    expect(await emptyTrash(client)).toBe(before);
    expect((await client.call("library.info")).trashCount).toBe(0);
    expect(await emptyTrash(client)).toBe(0);
    const left = await client.call("items.get", { ids: [a, c, out] });
    expect(left.items.map((i) => i.id)).toEqual([out]);
  });
});

describe("affectsQuery", () => {
  it("refreshes only for entities the filter depends on", () => {
    expect(affectsQuery({}, ["item"])).toBe(true);
    expect(affectsQuery({}, ["item_tag"])).toBe(false);
    expect(affectsQuery({ tagIds: ["tag_x" as never] }, ["item_tag"])).toBe(true);
    expect(affectsQuery({}, ["collection_item"])).toBe(false);
    expect(affectsQuery({ scope: "unsorted" }, ["collection_item"])).toBe(true);
    expect(affectsQuery({}, ["tag", "collection"])).toBe(false);
  });

  it("reads the lists, and a batch reacts to tags and memberships", () => {
    const tagIds = ["tag_x" as never];
    const collectionIds = ["col_x" as never];
    const batchId = "bat_x" as never;
    expect(affectsQuery({ tagIds }, ["item_tag"])).toBe(true);
    expect(affectsQuery({ tagIds }, ["collection_item"])).toBe(false);
    expect(affectsQuery({ collectionIds }, ["collection_item"])).toBe(true);
    expect(affectsQuery({ collectionIds }, ["item_tag"])).toBe(false);
    expect(affectsQuery({ batchId }, ["item_tag"])).toBe(true);
    expect(affectsQuery({ batchId }, ["collection_item"])).toBe(true);
    expect(affectsQuery({ batchId }, ["tag", "collection"])).toBe(false);
  });

  it("a detail's words are searched, and a batch may have made it", () => {
    expect(affectsQuery({ text: "handrail" }, ["item_detail"])).toBe(true);
    expect(affectsQuery({ batchId: "bat_x" as never }, ["item_detail"])).toBe(true);
    expect(affectsQuery({}, ["item_detail"])).toBe(false);
    expect(affectsQuery({ tagIds: ["tag_x" as never] }, ["item_detail"])).toBe(false);
  });
});

describe("a detail another client makes", () => {
  // What others do is read again after a pause, which alone is as long as `waitFor` waits by itself.
  const calmly = { timeout: CALM_MOST_MS + 2000 };
  it("reaches the open search, its caption and the open item, and so do its new words and its end", async () => {
    const lib = new MockLibrary({ items: 30, agentAccess: true });
    const client = connect(lib);
    const agent = connect(lib, "agent");
    const store = new LibraryStore(client, { debounceMs: 0, countInbox: false });
    await store.start();
    const [id] = (await client.call("items.query", { filter: { kinds: ["image"] } })).rows.map(
      (r) => r[0],
    ) as [ItemID];

    const search = new ItemQuery(client, { filter: { text: "zwickelbow" }, sort: "newest" });
    expect(await loadAll(search)).toEqual([]);
    const captions = new PictureTextMatches(client);
    captions.setText("zwickelbow");
    captions.want([id]);
    store.onItemsChanged((c) => {
      search.changed(c);
      captions.follow(c);
    });
    let open: Item | null = null;
    const stop = followItem(client, store, id, (item) => {
      open = item;
    });
    const words = () => open?.details?.map((d) => d.words);
    await vi.waitFor(() => expect(open?.id).toBe(id));
    expect(words()).toBeUndefined();

    const place = { x: 0.1, y: 0.2, width: 0.3, height: 0.25 };
    const { detail } = await agent.call("details.add", {
      itemId: id,
      place,
      words: "The zwickelbow at the landing",
    });
    await vi.waitFor(() => {
      expect(words()).toEqual(["The zwickelbow at the landing"]);
      expect(search.rows().map((r) => r[0])).toEqual([id]);
      expect(captions.getSnapshot().get(id)).toEqual({
        snippet: "The zwickelbow at the landing",
        detail: detail.id,
      });
    }, calmly);

    await agent.call("details.update", { id: detail.id, words: "Only the wall" });
    await vi.waitFor(() => {
      expect(words()).toEqual(["Only the wall"]);
      expect(search.rows()).toEqual([]);
      expect(captions.getSnapshot().size).toBe(0);
    }, calmly);

    await agent.call("details.remove", { id: detail.id });
    await vi.waitFor(() => expect(open?.details).toBeUndefined(), calmly);
    stop();
    captions.dispose();
    store.dispose();
  }, 20_000);
});

describe("LibraryStore", () => {
  it("loads lists and follows changes from any client", async () => {
    const lib = new MockLibrary({ items: 50, agentAccess: true });
    const store = new LibraryStore(connect(lib), { debounceMs: 0 });
    await store.start();
    const s = store.getSnapshot();
    expect(s.status).toBe("ready");
    expect(s.collections.length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(store.getSnapshot().inboxCount).not.toBeNull());

    const changes: boolean[] = [];
    store.onItemsChanged((c) => changes.push(c.atOnce));
    const agent = connect(lib, "agent");
    await agent.call("collections.create", { name: "From an agent" });
    await vi.waitFor(() =>
      expect(store.getSnapshot().collections.some((c) => c.name === "From an agent")).toBe(true),
    );
    await agent.call("items.add", { inputs: [{ kind: "note", text: "x" }] });
    await vi.waitFor(() => expect(changes).toEqual([false]));
    store.dispose();
  });

  it("an older answer that arrives late never replaces a newer one", async () => {
    const lib = new MockLibrary({ items: 10, agentAccess: true });
    const h = heldClient(connect(lib), "tags.list");
    const store = new LibraryStore(h.client, { debounceMs: 0, countInbox: false });
    await store.start();
    const agent = connect(lib, "agent");
    const ids = (await agent.call("items.query", { limit: 1 })).rows.map((r) => r[0]);
    h.hold(true);
    await agent.call("tags.add", { name: "first", itemIds: ids });
    await vi.waitFor(() => expect(h.held.length).toBe(1));
    // Another agent's change would wait for this read to end; the person's own does not.
    await h.client.call("tags.add", { name: "second", itemIds: ids });
    await vi.waitFor(() => expect(h.held.length).toBe(2));
    // The newer load answers first, then the older one.
    h.held[1]?.release();
    await vi.waitFor(() =>
      expect(store.getSnapshot().tags.some((t) => t.name === "second")).toBe(true),
    );
    h.held[0]?.release();
    await tick();
    await tick();
    expect(store.getSnapshot().tags.some((t) => t.name === "second")).toBe(true);
    store.dispose();
  });

  it("media.ready refetches the items it names and moves their media version", async () => {
    const lib = new MockLibrary({ items: 5 });
    const real = connect(lib);
    let emit: (e: Event) => void = () => {};
    const client: CoreClient = {
      call: real.call,
      subscribe: (h) => {
        emit = h;
        return () => {};
      },
    };
    const store = new LibraryStore(client, { debounceMs: 0, countInbox: false });
    await store.start();
    const a = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as ItemID;
    const b = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4F" as ItemID;
    const seen: ItemChange[] = [];
    store.onItemsChanged((c) => seen.push(c));
    expect(store.mediaVersion(a)).toBe(0);
    const ready = (itemIds: ItemID[], truncated = false) =>
      ({
        event: "media.ready",
        at: "2026-11-13T00:00:00.000Z",
        itemIds,
        truncated,
        variants: ["thumbnail"],
      }) as Event;
    emit(ready([a]));
    expect(seen).toEqual([
      {
        itemIds: [a],
        truncated: false,
        entities: ["item_media", "item_color"],
        atOnce: false,
        media: true,
      },
    ]);
    expect(affectsQuery({}, seen[0]?.entities ?? [])).toBe(true);
    const first = store.mediaVersion(a);
    expect(first).not.toBe(0);
    expect(store.mediaVersion(b)).toBe(0);
    // A truncated event may cover any item: every version moves.
    emit(ready([], true));
    expect(store.mediaVersion(a)).not.toBe(first);
    expect(store.mediaVersion(b)).not.toBe(0);
    store.dispose();
  });

  it("analysis.ready refetches the records it names, without reloading their images", async () => {
    const lib = new MockLibrary({ items: 5 });
    const real = connect(lib);
    let emit: (e: Event) => void = () => {};
    const client: CoreClient = {
      call: real.call,
      subscribe: (h) => {
        emit = h;
        return () => {};
      },
    };
    const store = new LibraryStore(client, { debounceMs: 0, countInbox: false });
    await store.start();
    const a = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as ItemID;
    const seen: ItemChange[] = [];
    store.onItemsChanged((c) => seen.push(c));
    emit({
      event: "analysis.ready",
      at: "2026-12-01T00:00:00.000Z",
      itemIds: [a],
      truncated: false,
    });
    expect(seen).toEqual([
      { itemIds: [a], truncated: false, entities: ["item_text"], atOnce: false },
    ]);
    // A search by text may now match the picture; other views keep their rows.
    expect(affectsQuery({ text: "kiln" }, seen[0]?.entities ?? [])).toBe(true);
    expect(affectsQuery({}, seen[0]?.entities ?? [])).toBe(false);
    expect(store.mediaVersion(a)).toBe(0);
    store.dispose();
  });

  it("a renamed tag reaches the search that matched it and every record that names it", async () => {
    const lib = new MockLibrary({ items: 5 });
    const client = connect(lib);
    const id = (await client.call("items.query", {})).rows[0]?.[0] as ItemID;
    const { tag } = await client.call("tags.add", { name: "wayfinding", itemIds: [id] });
    const store = new LibraryStore(client, { debounceMs: 0, countInbox: false });
    await store.start();
    const search = new ItemQuery(client, { filter: { text: "wayfinding" }, sort: "newest" });
    const all = new ItemQuery(client, { filter: {}, sort: "newest" });
    expect((await loadAll(search)).map((r) => r[0])).toEqual([id]);
    // What the shell does with a change: refresh the rows it can touch, read again the records.
    const seen: ItemChange[] = [];
    store.onItemsChanged((c) => {
      seen.push(c);
      if (search.affectedBy(c.entities)) void search.refresh();
    });
    await client.call("tags.rename", { id: tag.id, name: "signage" });
    // The event names no item, so any record may hold the old name.
    expect(seen).toEqual([{ itemIds: [], truncated: true, entities: ["tag"], atOnce: true }]);
    await vi.waitFor(() => expect(search.rows()).toEqual([]));
    // A view with no words in it keeps its rows.
    expect(all.affectedBy(["tag"])).toBe(false);

    // Undone, the search finds it again.
    const last = (await client.call("history.list", { limit: 1 })).activities[0];
    await undo(client, { kind: "activity", id: last?.id as never });
    await vi.waitFor(() => expect(search.rows().map((r) => r[0])).toEqual([id]));
    store.dispose();
  });

  it("a new tag put on items names them: no other record is read again", async () => {
    const lib = new MockLibrary({ items: 5 });
    const client = connect(lib);
    const id = (await client.call("items.query", {})).rows[0]?.[0] as ItemID;
    const store = new LibraryStore(client, { debounceMs: 0, countInbox: false });
    await store.start();
    const seen: ItemChange[] = [];
    store.onItemsChanged((c) => seen.push(c));
    await client.call("tags.add", { name: "never seen before", itemIds: [id] });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.entities).toContain("tag");
    expect(seen[0]).toMatchObject({ itemIds: [id], truncated: false });
    store.dispose();
  });

  it("reports an error and recovers on retry", async () => {
    const lib = new MockLibrary({ items: 5 });
    lib.locked = true;
    const store = new LibraryStore(connect(lib));
    await store.start();
    expect(store.getSnapshot().status).toBe("error");
    lib.locked = false;
    await store.retry();
    expect(store.getSnapshot().status).toBe("ready");
    store.dispose();
  });

  it("a reconnect reads everything again and tells item listeners every item may have changed", async () => {
    const lib = new MockLibrary({ items: 5 });
    const real = connect(lib);
    let muted = false;
    // Muted, events are lost on the way, as they are while the core is out of reach.
    const client: CoreClient = {
      call: real.call,
      subscribe: (h) => real.subscribe((e) => muted || h(e)),
      onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    };
    const store = new LibraryStore(client, { debounceMs: 0 });
    await store.start();
    const id = (await real.call("items.query", {})).rows[0]?.[0] as ItemID;
    const was = store.mediaVersion(id);
    const changes: ItemChange[] = [];
    store.onItemsChanged((c) => changes.push(c));
    const before = store.getSnapshot().collections.length;
    muted = true;
    await connect(lib).call("collections.create", { name: "Made meanwhile" });
    await tick();
    expect(store.getSnapshot().collections.length).toBe(before);
    muted = false;
    lib.reconnect();
    await tick();
    await tick();
    expect(store.getSnapshot().collections.length).toBe(before + 1);
    expect(changes).toEqual([
      expect.objectContaining({ truncated: true, itemIds: [], media: true, atOnce: true }),
    ]);
    expect(store.mediaVersion(id)).toBeGreaterThan(was);
    store.dispose();
    lib.reconnect();
    expect(changes).toHaveLength(1);
  });

  it("a reconnect after a failed start loads again", async () => {
    const lib = new MockLibrary({ items: 5 });
    lib.locked = true;
    const store = new LibraryStore(connect(lib));
    await store.start();
    expect(store.getSnapshot().status).toBe("error");
    lib.locked = false;
    lib.reconnect();
    await tick();
    await tick();
    expect(store.getSnapshot().status).toBe("ready");
    store.dispose();
  });
});

describe("actions", () => {
  /** 120 notes, hidden in one action that takes three calls. */
  async function hiddenInThree() {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    const inputs = Array.from({ length: 120 }, (_, i) => ({
      kind: "note" as const,
      text: `n${i}`,
    }));
    const res = await client.call("items.add", { inputs });
    const ids = res.outcomes.flatMap((o) => (o.status === "added" ? [o.id] : []));
    const spy = vi.spyOn(client, "call");
    const original = LIMITS.ids;
    (LIMITS as { ids: number }).ids = 50;
    try {
      const done = await changeState(client, "hide", ids);
      return {
        client,
        ids,
        done,
        sent: (command: string) => spy.mock.calls.filter(([c]) => c === command),
        hidden: async () => (await client.call("library.info")).hiddenCount,
      };
    } finally {
      (LIMITS as { ids: number }).ids = original;
    }
  }

  it("splits large selections, which one call undoes and one does again", async () => {
    const { client, done, sent, hidden } = await hiddenInThree();
    expect(done.changed).toBe(120);
    expect(done.activityIds).toHaveLength(3);
    expect(sent("items.hide")).toHaveLength(3);
    const back = await undo(client, done.undo as UndoTarget);
    expect(await hidden()).toBe(0);
    const again = await undo(client, back as UndoTarget);
    expect(await hidden()).toBe(120);
    await undo(client, again as UndoTarget);
    expect(await hidden()).toBe(0);
    expect(sent("history.undo")).toHaveLength(3);
  });

  it("undoes nothing of an action when one part of it cannot be, and all of it once it can", async () => {
    const { client, ids, done, hidden } = await hiddenInThree();
    // One of the first call's, so the later two would be undone before it is reached.
    const since = await changeState(client, "unhide", [ids[0] as ItemID]);
    const before = await client.call("history.list", { limit: 500 });
    await expect(undo(client, done.undo as UndoTarget)).rejects.toMatchObject({
      code: "CONFLICT",
      error: { details: { reason: "changed_since" } },
    });
    expect(await hidden()).toBe(119);
    expect(await client.call("history.list", { limit: 500 })).toEqual(before);
    await undo(client, since.undo as UndoTarget);
    await undo(client, done.undo as UndoTarget);
    expect(await hidden()).toBe(0);
  });

  it("offers no undo for what changed nothing", async () => {
    const { client, ids } = await hiddenInThree();
    const nothing = await changeState(client, "hide", ids);
    expect(nothing).toEqual({ changed: 0, activityIds: [] });
  });

  it("removeTag takes a tag off items through tags.remove, and one undo puts it back", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    const res = await client.call("items.add", {
      inputs: [
        { kind: "note" as const, text: "a" },
        { kind: "note" as const, text: "b" },
      ],
    });
    const ids = res.outcomes.flatMap((o) => (o.status === "added" ? [o.id] : []));
    const added = await addTag(client, "poster", ids);
    const tagsOf = async () =>
      (await client.call("items.get", { ids })).items.map((i) => i?.tags.map((t) => t.name));
    const tag = (await client.call("items.get", { ids })).items[0]?.tags[0];
    if (!tag) throw new Error("no tag");
    expect(tag.name).toBe("poster");
    const spy = vi.spyOn(client, "call");
    const r = await removeTag(client, tag.id, [ids[0] as ItemID]);
    expect(spy.mock.calls.map(([c]) => c)).toEqual(["tags.remove"]);
    expect(r.changed).toBe(1);
    expect(r.activityIds).toHaveLength(1);
    expect(await tagsOf()).toEqual([[], ["poster"]]);
    await undo(client, r.undo as UndoTarget);
    expect(await tagsOf()).toEqual([["poster"], ["poster"]]);
    expect(added.changed).toBe(2);
  });
});

describe("addFiles", () => {
  const png = (name: string, seed: number) => {
    // A 1x1 PNG with a seeded colour byte, so each file is distinct content.
    const bytes = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
      ),
      (c) => c.charCodeAt(0),
    );
    bytes[bytes.length - 20] = seed;
    return new File([bytes], name, { type: "image/png" });
  };

  it("adds media, reports duplicates, and refuses what the core would refuse", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    const first = await addFiles(client, [png("a.png", 1), png("b.png", 2)]);
    expect(first.added).toHaveLength(2);
    expect(first.activityIds).toHaveLength(1);
    const again = await addFiles(client, [
      png("a-copy.png", 1),
      new File(["hi"], "notes.txt", { type: "text/plain" }),
      {
        name: "huge.png",
        type: "image/png",
        size: 30_000_000,
        arrayBuffer: async () => new ArrayBuffer(0),
      },
    ]);
    expect(again.added).toHaveLength(0);
    expect(again.duplicates).toEqual([
      { id: first.added[0], name: "a-copy.png", trashed: false, hidden: false },
    ]);
    expect(again.failed.map((f) => f.reason)).toEqual(["unsupported", "too_large"]);
  });

  it("reports a file that cannot be read and still adds the others", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    const gone = {
      name: "moved.png",
      type: "image/png",
      size: 10,
      arrayBuffer: async (): Promise<ArrayBuffer> => {
        throw new Error("NotReadableError");
      },
    };
    const r = await addFiles(client, [gone, png("ok.png", 9)]);
    expect(r.added).toHaveLength(1);
    expect(r.failed).toEqual([
      { name: "moved.png", reason: "unreadable", message: "NotReadableError" },
    ]);
  });

  it("sends in several calls when a batch would pass the input limit", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    const spy = vi.spyOn(client, "call");
    const files = Array.from({ length: 205 }, (_, i) => png(`f${i}.png`, i % 256));
    const r = await addFiles(client, files);
    expect(spy.mock.calls.filter(([c]) => c === "items.add")).toHaveLength(2);
    expect(r.added.length + r.duplicates.length).toBe(205);
    await undo(client, r.undo as UndoTarget);
    expect((await client.call("library.info")).itemCount).toBe(0);
  });
});

describe("addPaths", () => {
  const id = (n: number) => `itm_01JD3R5V8Q2W6Y9Z0A1B2C3D${String(n).padStart(2, "0")}` as ItemID;

  /** A core that adds every even input, reports odd ones as duplicates, and refuses "bad". */
  function fakeCore() {
    const sent: unknown[][] = [];
    let next = 0;
    const client: CoreClient = {
      subscribe: () => () => {},
      call: (async (command: string, params: { inputs: { path: string }[] }) => {
        expect(command).toBe("items.add");
        sent.push(params.inputs);
        return {
          activityId: null,
          outcomes: params.inputs.map((input, index) =>
            input.path.includes("bad")
              ? { index, status: "error", error: { code: "INVALID", message: "unreadable" } }
              : next++ % 2 === 0
                ? { index, status: "added", id: id(next) }
                : { index, status: "duplicate", id: id(next), trashed: true, hidden: false },
          ),
        };
      }) as CoreClient["call"],
    };
    return { client, sent };
  }

  it("sends file inputs by path, in calls of at most 200, but those the host says are none", async () => {
    const { client, sent } = fakeCore();
    const paths = Array.from({ length: 203 }, (_, i) => `/Users/x/Pictures/f${i}.JPG`);
    // A name says nothing here: the host has looked at the bytes.
    const others = ["/Users/x/Archive.png", "/Users/x/Folder"];
    const all = [...paths.slice(0, 202), "/Users/x/Catalog.pdf", ...others];
    const r = await addPaths(client, all, { unsupported: others });
    expect(sent.map((s) => s.length)).toEqual([200, 3]);
    expect(sent[0]?.[0]).toEqual({ kind: "file", path: "/Users/x/Pictures/f0.JPG" });
    expect(r.added).toHaveLength(102);
    expect(r.duplicates[0]).toMatchObject({ name: "f1.JPG", trashed: true });
    expect(r.failed).toEqual([
      { name: "Archive.png", reason: "unsupported" },
      { name: "Folder", reason: "unsupported" },
    ]);
    expect(sent[1]?.[2]).toEqual({ kind: "file", path: "/Users/x/Catalog.pdf" });
  });

  it("reports refused files and a failed call per file", async () => {
    const { client } = fakeCore();
    const r = await addPaths(client, ["/a/bad.png", "/a/ok.mov"]);
    expect(r.failed).toEqual([{ name: "bad.png", reason: "refused", message: "unreadable" }]);
    const failing: CoreClient = {
      subscribe: () => () => {},
      call: (async () => {
        throw new CoreError({ code: "LIBRARY_LOCKED", message: "locked" });
      }) as CoreClient["call"],
    };
    const down = await addPaths(failing, ["/a/one.png", "/a/two.gif"]);
    expect(down.failed.map((f) => [f.name, f.reason])).toEqual([
      ["one.png", "refused"],
      ["two.gif", "refused"],
    ]);
  });
});

describe("removing every description", () => {
  /** A core that has so many, takes a thousand at a time, and refuses the call numbered `breaks`. */
  function core(many: number, breaks = 0) {
    const batches: unknown[] = [];
    let left = many;
    const client = {
      call: async (_: string, __: unknown, options: { batchId?: string }) => {
        batches.push(options.batchId);
        if (batches.length === breaks) throw new Error("The library is busy");
        const removed = Math.min(left, 1000);
        left -= removed;
        return { removed, left, activityId: removed ? `act_${batches.length}` : null };
      },
    } as unknown as CoreClient;
    return { client, batches };
  }

  it("goes on until none is left, all in one batch that one Undo brings back", async () => {
    const { client, batches } = core(2300);
    const done = await removeDescriptions(client);
    expect(done.changed).toBe(2300);
    expect(done.activityIds).toEqual(["act_1", "act_2", "act_3"]);
    expect(new Set(batches).size).toBe(1);
    expect(done.undo).toEqual({ kind: "batch", id: batches[0] });
    expect(await removeDescriptions(core(0).client)).toEqual({ changed: 0, activityIds: [] });
  });

  it("says what is gone when it is refused on the way", async () => {
    const error = await removeDescriptions(core(2300, 2).client).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PartialChangeError);
    expect((error as PartialChangeError).done.changed).toBe(1000);
    await expect(removeDescriptions(core(2300, 1).client)).rejects.toThrow("The library is busy");
  });
});
