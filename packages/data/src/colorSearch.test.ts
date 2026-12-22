import type { AddInput, ItemFilter } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import { affectsQuery, ItemCount, ItemQuery, LibraryStore } from "./index.ts";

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
    if (q.affectedBy(c.entities)) void q.refresh();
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

  it("is touched by a reading whatever the color, black (0) too; a plain view is not", () => {
    expect(affectsQuery(filter, ["item_text"])).toBe(true);
    expect(affectsQuery({ color: 0 }, ["item_text"])).toBe(true);
    expect(affectsQuery({}, ["item_text"])).toBe(false);
    expect(affectsQuery({ kinds: ["image"] }, ["item_text"])).toBe(false);
  });
});
