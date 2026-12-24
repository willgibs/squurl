import type { AddInput, ItemFilter, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import { CALM_MS } from "./calm.ts";
import { affectsQuery, ItemCount, ItemQuery, LibraryStore } from "./index.ts";
import { filesDecide } from "./query.ts";

// A picture is found by its colors once it has been read, some time after its save. What is open
// by then, the grid's rows and the palette's count, has to notice.

const signal = new AbortController().signal;
/** Made for the mock's tests: it reads 33CCE5 in it. */
const PICTURE: AddInput = {
  kind: "data",
  mime: "image/png",
  base64:
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJElEQVR42mOQszkBRx8uycERLnGGQaiBGEXI4oNRw2g8DAoNAMGTgRCtQlhfAAAAAElFTkSuQmCC",
};
const filter: ItemFilter = { color: 0x33cce5 };

/** A library with the picture in it, not read; `query` is kept as the shell and the palette do. */
async function unread(query: (client: CoreClient) => ItemQuery) {
  const lib = new MockLibrary({ items: 0, analysis: "manual" });
  const client = createCoreClient(inProcessTransport(lib.connect()));
  await client.call("items.add", { inputs: [PICTURE] });
  const store = new LibraryStore(client, { debounceMs: 0, countInbox: false });
  await store.start();
  const q = query(client);
  const heard: number[] = [];
  store.onItemsChanged((c) => {
    q.changed(c);
  });
  q.subscribe((_, total) => heard.push(total));
  await q.page(null, signal);
  return { lib, client, store, q, heard };
}

describe("a search by color, as its picture is read", () => {
  it("gains the picture's row", async () => {
    const { lib, store, q } = await unread(
      (client) => new ItemQuery(client, { filter, sort: "nearest_color" }),
    );
    expect(q.rows()).toEqual([]);
    const ids = lib.finishAnalysis();
    await vi.waitFor(() => expect(q.rows().map((r) => r[0])).toEqual(ids));
    store.dispose();
  });

  it("has its count follow the reading and a later change, one row asked for at a time", async () => {
    const { lib, client, store, q, heard } = await unread(
      (client) => new ItemCount(client, { filter, sort: "newest" }),
    );
    expect(q.total).toBe(0);
    const call = vi.spyOn(client, "call");
    const ids = lib.finishAnalysis();
    await vi.waitFor(() => expect(heard).toEqual([1]));
    await client.call("items.trash", { ids });
    await vi.waitFor(() => expect(heard).toEqual([1, 0]));
    const asked = call.mock.calls.filter(([command]) => command === "items.query");
    expect(asked.map(([, params]) => params)).toEqual([
      { filter, limit: 1 },
      { filter, limit: 1 },
    ]);
    store.dispose();
  });

  it("during an import is read at most once a second, and ends with every match, nearest first", async () => {
    let now = 0;
    let due: { at: number; fn: () => void }[] = [];
    const clock = {
      now: () => now,
      after: (ms: number, fn: () => void) => {
        const t = { at: now + ms, fn };
        due.push(t);
        return () => {
          due = due.filter((x) => x !== t);
        };
      },
    };
    const pass = async (ms: number) => {
      now += ms;
      const fired = due.filter((t) => t.at <= now);
      due = due.filter((t) => t.at > now);
      for (const t of fired) t.fn();
      await new Promise((r) => setTimeout(r, 10));
    };
    const query = { filter, sort: "nearest_color" as const };
    const { lib, client, store, q } = await unread((c) => new ItemQuery(c, query, { clock }));
    const reads = vi.spyOn(client, "call");
    const pages = () => reads.mock.calls.filter(([command]) => command === "items.query").length;
    // Twenty pictures, four a second, each read a moment after it is in: the feed, media.ready and
    // analysis.ready each time. What an add brings is read at once, what is read from it calmly.
    const bytes = Buffer.from((PICTURE as { base64: string }).base64, "base64");
    for (let i = 0; i < 20; i++) {
      const base64 = Buffer.concat([bytes, Buffer.from([i])]).toString("base64");
      await client.call("items.add", { inputs: [{ ...PICTURE, base64 } as AddInput] });
      await pass(0);
      const before = pages();
      lib.finishAnalysis();
      await pass(250);
      expect(pages() - before).toBeLessThanOrEqual(1);
    }
    const added = pages();
    await pass(CALM_MS);
    expect(pages() - added).toBeLessThanOrEqual(1);
    const { rows } = await client.call("items.query", query);
    expect(rows).toHaveLength(21);
    expect(q.rows()).toEqual(rows);
    // Then only readings: twenty in five seconds are read six times, and the last of them shows.
    await pass(CALM_MS);
    const start = pages();
    for (let i = 0; i < 20; i++) {
      lib.mediaReady([rows[i % rows.length]?.[0] as ItemID], ["thumbnail"]);
      await pass(250);
    }
    expect(pages() - start).toBeLessThanOrEqual(6);
    await pass(CALM_MS);
    expect(q.rows()).toEqual((await client.call("items.query", query)).rows);
    store.dispose();
  });

  it("is touched by a reading whatever the color, black (0) too; a plain view is not", () => {
    expect(affectsQuery(filter, ["item_text"])).toBe(true);
    expect(affectsQuery({ color: 0 }, ["item_text"])).toBe(true);
    expect(affectsQuery({}, ["item_text"])).toBe(false);
    expect(affectsQuery({ kinds: ["image"] }, ["item_text"])).toBe(false);
  });

  it("is decided by files, as are kinds and pictures; what is the person's doing is not", () => {
    const media = ["item_media", "item_color"] as const;
    for (const f of [filter, { color: 0 }, { kinds: ["video"] }, { picture: false }] as const)
      expect(filesDecide(f as ItemFilter, media)).toBe(true);
    const own: ItemFilter = { scope: "unsorted", untagged: true, text: "swiss", kinds: [] };
    expect(filesDecide(own, media)).toBe(false);
    // Words are read from a picture after its file is in: with `analysis.ready` alone.
    expect(filesDecide(own, ["item_text"])).toBe(true);
    expect(filesDecide({ kinds: ["image"] }, ["item_text"])).toBe(false);
    expect(filesDecide(filter, ["item"])).toBe(false);
  });
});
