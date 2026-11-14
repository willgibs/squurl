import { LAYOUT_PAGE_DEFAULT, MAX_IDS, MAX_REQUEST_BYTES } from "@squurl/api";
import type { ItemID, LayoutRow } from "@squurl/api/types";
import {
  type CoreClient,
  CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, test, vi } from "vitest";
import {
  addFiles,
  affectsQuery,
  changeState,
  ItemQuery,
  LIMITS,
  LibraryStore,
  queryKey,
  undo,
  withOptimisticRemoval,
} from "./index.ts";

const signal = new AbortController().signal;

function connect(lib: MockLibrary, kind: "app" | "agent" = "app"): CoreClient {
  return createCoreClient(inProcessTransport(lib.connect({ kind })));
}

/** Loads a query the way the grid does: every page, in order. */
async function loadAll(q: ItemQuery): Promise<LayoutRow[]> {
  const rows: LayoutRow[] = [];
  let cursor: string | null = null;
  do {
    const page = await q.page(cursor, signal);
    rows.push(...page.rows);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return rows;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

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
    const lib = new MockLibrary({ items: 20 });
    const app = connect(lib);
    const agent = connect(lib, "agent");
    const q = new ItemQuery(app, { filter: {}, sort: "newest" });
    const before = await loadAll(q);
    const seen: (readonly LayoutRow[])[] = [];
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

describe("affectsQuery", () => {
  it("refreshes only for entities the filter depends on", () => {
    expect(affectsQuery({}, ["item"])).toBe(true);
    expect(affectsQuery({}, ["item_tag"])).toBe(false);
    expect(affectsQuery({ tagId: "tag_x" as never }, ["item_tag"])).toBe(true);
    expect(affectsQuery({}, ["collection_item"])).toBe(false);
    expect(affectsQuery({ scope: "unsorted" }, ["collection_item"])).toBe(true);
    expect(affectsQuery({}, ["tag", "collection"])).toBe(false);
  });
});

describe("LibraryStore", () => {
  it("loads lists and follows changes from any client", async () => {
    const lib = new MockLibrary({ items: 50 });
    const store = new LibraryStore(connect(lib), { debounceMs: 0 });
    await store.start();
    const s = store.getSnapshot();
    expect(s.status).toBe("ready");
    expect(s.collections.length).toBeGreaterThan(0);
    expect(s.mosaics.size).toBe(s.collections.length);
    await vi.waitFor(() => expect(store.getSnapshot().inboxCount).not.toBeNull());

    const changes: boolean[] = [];
    store.onItemsChanged((c) => changes.push(c.own));
    const agent = connect(lib, "agent");
    await agent.call("collections.create", { name: "From an agent" });
    await vi.waitFor(() =>
      expect(store.getSnapshot().collections.some((c) => c.name === "From an agent")).toBe(true),
    );
    await agent.call("items.add", { inputs: [{ kind: "note", text: "x" }] });
    await vi.waitFor(() => expect(changes).toEqual([false]));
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
});

describe("actions", () => {
  it("splits large selections and undoes every part", async () => {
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
      const r = await changeState(client, "hide", ids);
      expect(r.changed).toBe(120);
      expect(r.activityIds).toHaveLength(3);
      expect(spy.mock.calls.filter(([c]) => c === "items.hide")).toHaveLength(3);
      await undo(client, r.activityIds);
      expect((await client.call("library.info")).hiddenCount).toBe(0);
    } finally {
      (LIMITS as { ids: number }).ids = original;
    }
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

  it("sends in several calls when a batch would pass the input limit", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = connect(lib);
    const spy = vi.spyOn(client, "call");
    const files = Array.from({ length: 205 }, (_, i) => png(`f${i}.png`, i % 256));
    const r = await addFiles(client, files);
    expect(spy.mock.calls.filter(([c]) => c === "items.add")).toHaveLength(2);
    expect(r.added.length + r.duplicates.length).toBe(205);
  });
});
