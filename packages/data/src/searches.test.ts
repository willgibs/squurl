import type { ItemID, KeptSearch, TagID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import {
  type Asked,
  askedBy,
  asksTheSame,
  type Catalog,
  type Condition,
  changeSearch,
  conditionsFilter,
  conditionsToKeep,
  deleteSearch,
  give,
  given,
  goneFrom,
  keepSearch,
  LibraryStore,
  PartialChangeError,
  searchName,
  searchQuery,
  undo,
} from "./index.ts";

const core = () =>
  createCoreClient(inProcessTransport(new MockLibrary({ items: 30 }).connect({ kind: "app" })));
const first = async (client: CoreClient) =>
  (await client.call("items.query", { limit: 1 })).rows[0]?.[0] as ItemID;

/** One of each condition that is kept. */
async function everything(client: CoreClient): Promise<Condition[]> {
  const id = await first(client);
  const { tag } = await client.call("tags.add", { name: "packaging", itemIds: [id] });
  const { collection } = await client.call("collections.create", { name: "Studio" });
  return [
    { type: "like", id },
    { type: "tag", id: tag.id },
    { type: "collection", id: collection.id },
    { type: "kinds", kinds: ["video", "image"] },
    { type: "added", range: "thisYear" },
    { type: "color", color: 0x128c84, word: "teal" },
    { type: "untagged" },
  ];
}

describe("a search that is kept", () => {
  it("comes back as the chips it was made of, and the core's filter is the window's", async () => {
    const client = core();
    const conditions = await everything(client);
    const { search } = await keepSearch(client, "All of it", { words: " shell ", conditions });
    const back = askedBy(search);
    expect(back).toEqual({ words: "shell", conditions, sort: undefined });
    expect(search.filter).toEqual({
      ...conditionsFilter(back.conditions, { now: new Date(Date.UTC(2026, 10, 13, 9)) }),
      text: "shell",
    });
    const chosen: Condition[] = [{ type: "added", from: "2019-03-09", to: "2019-03-27" }];
    const dated = await keepSearch(client, "Then", { words: "", conditions: chosen });
    expect(dated.search.conditions).toEqual([
      { type: "dates", from: "2019-03-09", to: "2019-03-27" },
    ]);
    expect(askedBy(dated.search).conditions).toEqual(chosen);
  });

  it("is not made of a session of an app", () => {
    const batch = { type: "batch", batchId: "bat_1", clientName: "Claude", items: 2, at: 1 };
    expect(conditionsToKeep([{ type: "untagged" }, batch as Condition])).toBeNull();
  });

  it("is changed, undone and deleted", async () => {
    const client = core();
    const { search } = await keepSearch(client, "Lamps", { words: "lamp", conditions: [] });
    const asks: Asked = {
      words: "",
      conditions: [{ type: "color", color: 0x128c84, word: "teal" }],
      sort: "newest",
    };
    const changed = await changeSearch(client, search.id, { asks });
    expect(askedBy(changed.search)).toEqual(asks);
    expect((await changeSearch(client, search.id, { asks })).undo).toBeUndefined();
    await undo(client, changed.undo as NonNullable<typeof changed.undo>);
    const { searches } = await client.call("searches.list", {});
    expect(searches.map((s) => s.words)).toEqual(["lamp"]);
    await deleteSearch(client, search.id);
    expect((await client.call("searches.list", {})).searches).toEqual([]);
  });
});

describe("two searches", () => {
  const poster = { type: "tag", id: "tag_1" as TagID } as const;
  const red = { type: "color", color: 0xd32f2f, word: "red" } as const;
  const ask = (words: string, ...conditions: Condition[]): Asked => ({ words, conditions });
  it("are the same whatever order their chips were chosen in", () => {
    expect(asksTheSame(ask("a ", poster, red), ask("a", red, poster))).toBe(true);
    expect(
      asksTheSame(
        ask("", { type: "kinds", kinds: ["image", "gif"] }),
        ask("", { type: "kinds", kinds: ["gif", "image"] }),
      ),
    ).toBe(true);
  });
  it("differ by a word, a chip and an order chosen for one", () => {
    expect(asksTheSame(ask("a", poster), ask("b", poster))).toBe(false);
    expect(asksTheSame(ask("a", poster), ask("a", poster, red))).toBe(false);
    expect(asksTheSame(ask("a"), { ...ask("a"), sort: "newest" })).toBe(false);
  });
});

describe("what a drop gives", () => {
  const kept = (over: Partial<KeptSearch>) =>
    ({ conditions: [], ...over }) as unknown as KeptSearch;
  const poster = { type: "tag", id: "tag_1", name: "poster" };
  const print = { type: "collection", id: "col_1", name: "Print" };
  it("is the tags and collections of a search made of nothing else", () => {
    expect(given(kept({ conditions: [poster, print] as KeptSearch["conditions"] }))).toEqual({
      tags: [{ id: "tag_1", name: "poster" }],
      collections: ["col_1"],
    });
  });
  it("is nothing where a hand cannot give all of it", () => {
    const more = [
      { words: "lamp" },
      { conditions: [poster, { type: "color", color: 1 }] },
      { conditions: [poster, { type: "added", range: "today" }] },
      { conditions: [{ ...poster, gone: true }] },
      { conditions: [poster], newer: true },
    ];
    for (const over of more) expect(given(kept(over as never)), JSON.stringify(over)).toBeNull();
  });
});

describe("the library's store", () => {
  it("follows the kept searches, and the names of what they ask for", async () => {
    const client = core();
    const store = new LibraryStore(client, { debounceMs: 0 });
    await store.start();
    const [tag] = (await everything(client)).filter((c) => c.type === "tag");
    if (tag?.type !== "tag") throw new Error("no tag");
    await keepSearch(client, "Boxes", { words: "", conditions: [tag] });
    const settled = () => new Promise((r) => setTimeout(r, 40));
    await settled();
    expect(store.getSnapshot().searches.map((s) => s.name)).toEqual(["Boxes"]);
    await client.call("tags.rename", { id: tag.id, name: "boxes" });
    await settled();
    expect(store.getSnapshot().searches[0]?.conditions).toEqual([
      { type: "tag", id: tag.id, name: "boxes" },
    ]);
    await client.call("tags.delete", { id: tag.id });
    await settled();
    const [gone] = store.getSnapshot().searches;
    expect(gone && [...goneFrom(gone)]).toEqual([[tag.id, "packaging"]]);
    store.dispose();
  });
});

describe("the name a search is proposed", () => {
  const catalog: Catalog = {
    tags: [
      { id: "tag_1" as TagID, name: "packaging" },
      { id: "tag_2" as TagID, name: "tea" },
    ],
    collections: [
      { id: "col_1" as never, name: "Spaces" },
      { id: "col_2" as never, name: "Print" },
    ],
    kinds: [],
  };
  const clock = { now: new Date("2026-12-25T12:00:00Z"), timeZone: "UTC", locale: "en-US" };
  const name = (words: string, ...conditions: Condition[]) =>
    searchName({ words, conditions }, catalog, clock, "Shell chair");
  const tag = (n: 1 | 2) => ({ type: "tag", id: `tag_${n}` as TagID }) as const;
  const inside = (n: 1 | 2) => ({ type: "collection", id: `col_${n}` as never }) as const;
  const teal = { type: "color", color: 0x128c84, word: "teal" } as const;

  it("says what it asks for as a person would", () => {
    expect(name("night")).toBe("Night");
    expect(name("", teal, tag(1), { type: "added", range: "thisYear" })).toBe(
      "Teal packaging, this year",
    );
    expect(name("night", inside(1))).toBe("Night in Spaces");
    expect(name("", inside(1), inside(2))).toBe("In Spaces and Print");
    expect(name("", { type: "like", id: "itm_1" as ItemID })).toBe("Like Shell chair");
    expect(name("", { type: "untagged" }, { type: "kinds", kinds: ["url"] })).toBe(
      "Untagged links",
    );
    expect(name("", { type: "kinds", kinds: ["image", "gif"] })).toBe("Images and GIFs");
    expect(name("", tag(1), tag(2))).toBe("Packaging, tea");
    expect(name("", { type: "added", from: "2026-03-09" })).toBe("Since Mar 9");
    expect(name("box", { type: "added", from: "2026-03-09" })).toBe("Box, since Mar 9");
    // Picked, a color is said by the word nearest to it; typed as digits, by those.
    expect(name("", { type: "color", color: 0x123456 })).toBe("Navy");
    expect(name("box", { type: "color", color: 0x123456 })).toBe("Navy box");
    expect(name("", { type: "color", color: 0x123456, word: "123456" })).toBe("Color 123456");
  });
  it("does not say a word twice, and is never empty or too long", () => {
    expect(name("Teal", teal)).toBe("Teal");
    const three = { type: "kinds", kinds: ["image", "gif", "video"] } as const;
    expect(name("", { ...three, kinds: [...three.kinds] })).toBe("Images, GIFs and videos");
    expect(name("lamp", { ...three, kinds: [...three.kinds] })).toBe("Lamp");
    expect(name("", { type: "tag", id: "tag_9" as TagID })).toBe("Search");
    const long = name("a word and another ".repeat(9));
    expect(Array.from(long).length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("the query of a kept search", () => {
  const kept = (over: Partial<KeptSearch>) =>
    ({ id: "sch_1", name: "A", conditions: [], filter: {}, ...over }) as KeptSearch;

  it("reckons its days now, not when the list was read", () => {
    const search = kept({
      conditions: [{ type: "added", range: "today" }],
      filter: { addedAfter: "2026-03-09T00:00:00.000Z" },
    });
    const at = (day: number) =>
      searchQuery(search, { now: new Date(Date.UTC(2026, 2, day, 12)), timeZone: "UTC" }).filter;
    expect(at(10).addedAfter).toBe("2026-03-09T23:59:59.999Z");
    expect(at(11).addedAfter).toBe("2026-03-10T23:59:59.999Z");
  });

  it("brings the order that was kept, else the search's own, else none", () => {
    const clock = { now: new Date() };
    const color = { type: "color", color: 0x128c84 } as const;
    expect(searchQuery(kept({ words: "lamp", conditions: [color] }), clock).sort).toBe(
      "nearest_color",
    );
    expect(searchQuery(kept({ words: "lamp" }), clock).sort).toBe("best_match");
    expect(searchQuery(kept({ words: "lamp", sort: "oldest" }), clock).sort).toBe("oldest");
    expect(searchQuery(kept({ conditions: [{ type: "untagged" }] }), clock).sort).toBeUndefined();
    const like = { type: "like", id: "itm_1" as ItemID } as const;
    expect(searchQuery(kept({ conditions: [like, color] }), clock)).toEqual({
      filter: { color: 0x128c84 },
      like: "itm_1",
    });
  });

  it("finds nothing where a condition is of a later version", () => {
    const filter = { addedBefore: "1970-01-01T00:00:00.000Z" };
    expect(searchQuery(kept({ words: "lamp", newer: true, filter }), { now: new Date() })).toEqual({
      filter,
      sort: "best_match",
    });
  });
});

describe("what a drop on a kept search gives", () => {
  it("is every tag and collection, as one action with one undo", async () => {
    const client = core();
    const ids = (await client.call("items.query", { limit: 3 })).rows.map((r) => r[0]);
    const { tag } = await client.call("tags.add", { name: "poster", itemIds: [ids[0] as ItemID] });
    const { collection } = await client.call("collections.create", { name: "Wall" });
    const asks: Condition[] = [
      { type: "tag", id: tag.id },
      { type: "collection", id: collection.id },
    ];
    const { search } = await keepSearch(client, "Posters", { words: "", conditions: asks });
    const found = async () =>
      (await client.call("items.query", { filter: search.filter })).rows.map((r) => r[0]);
    expect(await found()).toEqual([]);
    const to = given(search);
    if (!to) throw new Error("it asks for nothing else");
    const did = await give(client, to, ids);
    expect(did.changed).toBe(3);
    expect(new Set(await found())).toEqual(new Set(ids));
    expect((await give(client, to, ids)).undo).toBeUndefined();
    if (did.undo) await undo(client, did.undo);
    expect(await found()).toEqual([]);
    // The tag it had before is still there.
    const [one] = (await client.call("items.get", { ids: [ids[0] as ItemID] })).items;
    expect(one?.tags.map((t) => t.name)).toContain("poster");
  });

  it("that fails half way carries the undo of the part that was done", async () => {
    const real = core();
    const ids = [await first(real)];
    const { collection } = await real.call("collections.create", { name: "Wall" });
    const client = {
      ...real,
      call: ((command: string, ...rest: unknown[]) =>
        command === "tags.add"
          ? Promise.reject(new Error("busy"))
          : (real.call as (c: string, ...r: unknown[]) => unknown)(
              command,
              ...rest,
            )) as CoreClient["call"],
    };
    const to = { tags: [{ id: "tag_1" as TagID, name: "poster" }], collections: [collection.id] };
    const error = await give(client, to, ids).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PartialChangeError);
    expect((error as PartialChangeError).message).toBe("busy");
    expect((error as PartialChangeError).done.undo).toBeDefined();
    // Nothing was done: the reason alone.
    await expect(give(client, { ...to, collections: [] }, ids)).rejects.not.toBeInstanceOf(
      PartialChangeError,
    );
  });
});
