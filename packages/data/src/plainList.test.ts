import type { CollectionID, Item, ItemFilter, ItemID, TagID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import { LibraryStore } from "./index.ts";
import { chunk, LIMITS } from "./limits.ts";
import { belongs, follow, isPlain } from "./plainList.ts";
import { ItemQuery, rowOf, rowsOf, type ViewQuery } from "./query.ts";

const signal = new AbortController().signal;
const quiet = (ms = 12) => new Promise((r) => setTimeout(r, ms));

/** The same numbers for the same seed. */
function dice(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0;
    return (s >>> 8) % n;
  };
}

/** A library whose saves were added on many days, several at one moment, and a clock that stands. */
async function library(count: number) {
  const lib = new MockLibrary({ items: count });
  const core = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  const collection = (await core.call("collections.list")).collections[0]?.id as CollectionID;
  const tag = (await core.call("tags.list")).tags[0]?.id as TagID;
  const asked: Record<string, number> = {};
  const client: CoreClient = {
    ...core,
    call: ((command: string, ...rest: unknown[]) => {
      asked[command] = (asked[command] ?? 0) + 1;
      return (core.call as (...args: unknown[]) => Promise<unknown>)(command, ...rest);
    }) as CoreClient["call"],
  };
  const clock = { now: () => 0, after: () => () => {} };
  const store = new LibraryStore(core, { debounceMs: 0, clock });
  await store.start();
  const list = async (query: ViewQuery, pageSize = 7) => {
    const q = new ItemQuery(client, query, { pageSize, clock });
    let cursor: string | null = null;
    do cursor = (await q.page(cursor, signal)).nextCursor;
    while (cursor !== null);
    return q;
  };
  return {
    lib,
    core,
    store,
    collection,
    tag,
    list,
    asked: () => {
      const since = { ...asked };
      for (const key of Object.keys(asked)) delete asked[key];
      return since;
    },
    held: async (query: ViewQuery) => rowsOf(await core.call("items.query", query)),
  };
}

describe("which lists are plain", () => {
  it("is one whose every condition a record answers, by when its saves were added", () => {
    const ids = { collectionIds: ["col_x" as CollectionID], tagIds: ["tag_x" as TagID] };
    const day = "2026-01-01T00:00:00.000Z";
    const known = { scope: "trash", ...ids, untagged: true, kinds: ["gif"], addedAfter: day };
    expect(isPlain({ filter: { ...known, addedBefore: day } as ItemFilter, sort: "newest" })).toBe(
      true,
    );
    expect(isPlain({ filter: { text: undefined }, sort: "oldest" })).toBe(true);
    for (const sort of ["best_match", "by_color", "nearest_color", "most_viewed"] as const)
      expect(isPlain({ filter: {}, sort })).toBe(false);
    const others = [{ text: "ink" }, { color: 0 }, { batchId: "bat_x" }, { picture: false }];
    for (const filter of [...others, { new: 1 }])
      expect(isPlain({ filter: filter as unknown as ItemFilter, sort: "newest" })).toBe(false);
  });

  it("says of every save what the core says, for each condition", async () => {
    const t = await library(200);
    const roll = dice(7);
    const ids = async (scope: "all" | "trash") =>
      (await t.held({ filter: { scope }, sort: "newest" })).map((r) => r[0]);
    const all = [...(await ids("all")), ...(await ids("trash"))];
    const some = () => all.filter(() => roll(4) === 0);
    await t.core.call("items.hide", { ids: some() });
    await t.core.call("items.trash", { ids: some() });
    await t.core.call("collections.addItems", { id: t.collection, itemIds: some() });
    await t.core.call("tags.add", { name: "wall", itemIds: some() });
    const items = (await t.core.call("items.get", { ids: all })).items;
    const middle = items[100]?.addedAt as string;
    const filters: ItemFilter[] = [
      {},
      ...(["library", "unsorted", "hidden", "trash", "all"] as const).map((scope) => ({ scope })),
      { collectionIds: [t.collection] },
      { tagIds: [t.tag] },
      { collectionIds: [t.collection], tagIds: [t.tag] },
      { untagged: true },
      { untagged: true, scope: "unsorted" },
      { kinds: ["note", "video"] },
      { addedAfter: middle },
      { addedBefore: middle, scope: "all" },
    ];
    for (const filter of filters) {
      const held = new Set((await t.held({ filter, sort: "newest" })).map((r) => r[0]));
      const said = items.filter((item) => belongs(item, filter)).map((item) => item.id);
      expect({ filter, ids: new Set(said) }).toEqual({ filter, ids: held });
      expect(held.size).toBeGreaterThan(0);
      expect(held.size).toBeLessThan(200);
    }
    t.store.dispose();
  });
});

describe("the places of saves that come", () => {
  const at = (n: number, minute: number): Item =>
    ({
      id: `itm_${String(n).padStart(6, "0")}` as ItemID,
      addedAt: new Date(minute * 60_000).toISOString(),
      collectionIds: [],
      tags: [],
      kind: "image",
      width: 1,
      height: 1,
    }) as unknown as Item;

  // Seven to a minute, so many are told apart by their ids alone.
  const many = Array.from({ length: 100_000 }, (_, n) => at(n, Math.floor(n / 7)));

  async function placed(sort: "newest" | "oldest", coming: number[], pages = 50) {
    const all = sort === "newest" ? [...many].reverse() : many;
    const out = new Set(coming.map((n) => many[n]?.id));
    const rows = all.filter((item) => !out.has(item.id)).map(rowOf);
    const known = new Map(many.map((item) => [item.id, item]));
    let calls = 0;
    let records = 0;
    const named = coming.map((n) => (many[n] as Item).id);
    const found = await follow({ filter: {}, sort }, rows, named, pages, async (some) => {
      calls += Math.ceil(some.length / LIMITS.getIds);
      records += some.length;
      return new Map(some.map((id) => [id, known.get(id) as Item]));
    });
    if (found) {
      const next = rows.map((row) => row[0]);
      for (const { item, at } of [...found.come].reverse()) next.splice(at, 0, item.id);
      expect(next).toEqual(all.map((item) => item.id));
    }
    return { found, calls, records };
  }

  it("costs one call for the newest, and a few for one in the middle of 100,000", async () => {
    expect(await placed("newest", [99_999, 99_998, 99_997])).toMatchObject({
      calls: 1,
      records: 4,
    });
    expect(await placed("oldest", [99_999])).toMatchObject({ calls: 1, records: 2 });
    for (const sort of ["newest", "oldest"] as const) {
      const { calls, records } = await placed(sort, [34_567]);
      expect(calls).toBeLessThanOrEqual(4);
      expect(records).toBeLessThan(200);
    }
    // Forty-eight, all over the list, the first and the last among them.
    const roll = dice(3);
    const spread = [0, 99_999, ...Array.from({ length: 46 }, () => roll(100_000))];
    const { calls, records } = await placed("newest", [...new Set(spread)]);
    expect(calls).toBeLessThan(20);
    expect(records).toBeLessThan(2_000);
  });

  it("reads the pages where they are few, where many places are sought, or a row is gone", async () => {
    expect((await placed("newest", [500], 3)).found).toBeNull();
    const everywhere = Array.from({ length: 300 }, (_, i) => i * 331);
    expect((await placed("newest", everywhere)).found).toBeNull();
    const [a, b, c] = [at(1, 1), at(2, 2), at(3, 3)];
    const answer = await follow(
      { filter: {}, sort: "newest" },
      [c, a].map(rowOf),
      [b.id],
      50,
      async () => new Map([[b.id, b]]),
    );
    expect(answer).toBeNull();
  });
});

describe("a plain list that follows changes", () => {
  it("reads the saves a change names, and no page", async () => {
    const t = await library(200);
    const q = await t.list({ filter: {}, sort: "newest" });
    t.store.onItemsChanged((change) => q.changed(change));
    const said: (number | "all")[] = [];
    q.subscribe((_rows, _total, only) => said.push(only ? only.length : "all"));
    const ids = q.rows().map((r) => r[0]);
    const held = async () => {
      await quiet();
      expect(q.rows()).toEqual(await t.held(q.query));
      expect(q.total).toBe(q.rows().length);
      return t.asked();
    };
    t.asked();
    await t.core.call("items.update", { id: ids[90] as ItemID, title: "Lantern" });
    expect(await held()).toEqual({ "items.get": 1 });
    expect(said).toEqual([]);
    await t.core.call("items.trash", { ids: ids.slice(40, 88) });
    expect(await held()).toEqual({ "items.get": 1 });
    await t.core.call("items.add", { inputs: [{ kind: "note", text: "New" }] });
    expect(await held()).toEqual({ "items.get": 1 });
    expect(said).toEqual(["all", "all"]);
    // Back to the middle: how far from there is looked for.
    await t.core.call("items.restore", { ids: [ids[60] as ItemID] });
    expect((await held())["items.query"]).toBeUndefined();
    t.store.dispose();
  });

  it("the person's own Trash: the cards go at once, and one that did not go comes back", async () => {
    const t = await library(200);
    const q = await t.list({ filter: {}, sort: "newest" });
    const said: (number | "all")[] = [];
    q.subscribe((_rows, _total, only) => said.push(only ? only.length : "all"));
    const { total } = q;
    const [a, b] = [q.rows()[30]?.[0] as ItemID, q.rows()[50]?.[0] as ItemID];
    t.asked();
    const token = q.removeOptimistic([a, b]);
    expect([q.total, said]).toEqual([total - 2, ["all"]]);
    // The core put one there, and somebody took the other out again before the answer was read.
    await t.core.call("items.trash", { ids: [a] });
    q.commit(token);
    await quiet();
    expect(t.asked()).toEqual({ "items.get": 1 });
    expect(q.rows()).toEqual(await t.held(q.query));
    expect([q.total, said]).toEqual([total - 1, ["all", "all"]]);
    // What had gone already is nothing new to draw.
    const again = q.removeOptimistic([b]);
    await t.core.call("items.trash", { ids: [b] });
    q.commit(again);
    await quiet();
    expect(said).toEqual(["all", "all", "all"]);
    expect(q.rows()).toEqual(await t.held(q.query));
    t.store.dispose();
  });

  it("heals: a row judged wrong is right after the next read of every page, which moves no other", async () => {
    const t = await library(200);
    const q = await t.list({ filter: {}, sort: "newest" });
    const right = q.rows();
    const wrong = right[20]?.[0] as ItemID;
    // Its record says it is in the Trash.
    const call = q.client.call;
    (q as { client: CoreClient }).client = {
      ...q.client,
      call: (async (...args: Parameters<typeof call>) => {
        const answer = await call(...args);
        if (args[0] !== "items.get") return answer;
        const { items } = answer as { items: Item[] };
        return {
          ...answer,
          items: items.map((item) =>
            item.id === wrong ? { ...item, trashedAt: item.addedAt } : item,
          ),
        };
      }) as typeof call,
    };
    q.changed({ itemIds: [wrong], truncated: false, entities: ["item"], atOnce: true });
    await quiet();
    expect(q.rows()).toHaveLength(right.length - 1);
    // Whatever starts it: here a change that does not name what it touched.
    q.changed({ itemIds: [], truncated: true, entities: ["item"], atOnce: true });
    await quiet(40);
    expect(q.rows()).toEqual(right);
    t.store.dispose();
  });

  // One series is always the same, and one is new each time: its number is in the test's name.
  const fresh = Number(process.env.SQUURL_SEED) || (Date.now() % 1_000_000) + 1;
  it.each([1, fresh])(
    "ends as a fresh read after each of 300 changes (series %i)",
    async (seed) => {
      const t = await library(120);
      const roll = dice(seed);
      const { collection, tag } = t;
      const queries: ViewQuery[] = (["newest", "oldest"] as const).flatMap((sort) => [
        { filter: {}, sort },
        { filter: { scope: "unsorted" }, sort },
        { filter: { scope: "hidden" }, sort },
        { filter: { scope: "trash" }, sort },
        { filter: { scope: "all", kinds: ["note"] }, sort },
        { filter: { collectionIds: [collection] }, sort },
        { filter: { tagIds: [tag] }, sort },
        { filter: { untagged: true }, sort },
      ]);
      const lists: ItemQuery[] = [];
      for (const query of queries) lists.push(await t.list(query, 2));
      t.store.onItemsChanged((change) => {
        for (const q of lists) q.changed(change);
      });
      const ids = (await t.held({ filter: { scope: "all" }, sort: "newest" })).map((r) => r[0]);
      for (let step = 0; step < 300; step++) {
        const count = roll(12) === 0 ? 60 : 1 + roll(3);
        const some = Array.from({ length: count }, () => ids[roll(ids.length)] as ItemID);
        const itemIds = [...new Set(some)];
        const { call } = t.core;
        const doing: (() => Promise<unknown>)[] = [
          () => call("items.update", { id: itemIds[0] as ItemID, title: `Wall ${step}` }),
          () => call("items.trash", { ids: itemIds }),
          () => call("items.restore", { ids: itemIds }),
          () => call("items.hide", { ids: itemIds }),
          () => call("items.unhide", { ids: itemIds }),
          () => call("tags.add", { name: `tag ${roll(3)}`, itemIds }),
          () => call("tags.remove", { id: tag, itemIds }),
          () => call("collections.addItems", { id: collection, itemIds }),
          () => call("collections.removeItems", { id: collection, itemIds }),
          async () => {
            const inputs = Array.from({ length: count }, (_, i) => ({
              kind: "note" as const,
              text: `Note ${step}.${i}`,
            }));
            for (const part of chunk(inputs, LIMITS.addInputs))
              for (const made of (await call("items.add", { inputs: part })).outcomes)
                if ("id" in made && made.id) ids.push(made.id);
          },
          async () => {
            const { activities } = await call("history.list", { limit: 5 });
            const last = activities[roll(activities.length)];
            if (last) await call("history.undo", { target: { kind: "activity", id: last.id } });
          },
        ];
        // What cannot be done now (an undo of what changed since) is refused, and changes nothing.
        await doing[roll(doing.length)]?.().catch(() => {});
        // Some changes come while the one before is still being read.
        if (roll(3) === 0) continue;
        await quiet(4);
        for (let waited = 0; waited < 400; waited += 4) {
          const settled = await Promise.all(
            lists.map(
              async (q) => JSON.stringify(q.rows()) === JSON.stringify(await t.held(q.query)),
            ),
          );
          if (settled.every(Boolean)) break;
          await quiet(4);
        }
        for (const q of lists) {
          const said = { step, query: q.query, rows: q.rows(), total: q.total };
          const rows = await t.held(q.query);
          expect(said).toEqual({ step, query: q.query, rows, total: rows.length });
        }
      }
      expect(t.asked()["items.get"]).toBeGreaterThan(300);
      for (const q of lists) q.dispose();
      t.store.dispose();
    },
    60_000,
  );
});
