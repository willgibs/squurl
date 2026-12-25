import type { BatchID, CollectionID, ItemFilter, ItemID, ItemSort, TagID } from "@squurl/api/types";
import {
  type CoreClient,
  createCoreClient,
  inProcessTransport,
  newBatchId,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import { CALM_MOST_MS, CALM_MS } from "./calm.ts";
import { LibraryStore } from "./index.ts";
import { ItemQuery, rowsOf } from "./query.ts";

// An agent works through a library one save at a time while its window is open: what shows follows,
// without every edit costing a read of everything.

const signal = new AbortController().signal;
/** Longer than the mock takes to answer every page, and the store to start its reads. */
const quiet = () => new Promise((r) => setTimeout(r, 12));
/** Rows to a page, small so that a read of every page is many calls. */
const PAGE = 7;

/** A clock that moves only when told. */
function handClock() {
  let now = 0;
  const due: { at: number; fn: () => void }[] = [];
  return {
    now: () => now,
    after: (ms: number, fn: () => void) => {
      const entry = { at: now + ms, fn };
      due.push(entry);
      return () => {
        const i = due.indexOf(entry);
        if (i >= 0) due.splice(i, 1);
      };
    },
    /** Time passes, and what fell due meanwhile runs late, as timers do in a window out of sight. */
    pass: (ms: number) => {
      now += ms;
      for (const d of due.filter((x) => x.at <= now)) {
        const i = due.indexOf(d);
        if (i < 0) continue;
        due.splice(i, 1);
        d.fn();
      }
    },
  };
}

/** A window over a small library: its lists, and a grid for each query; and an agent beside it. */
async function openWith(queries: { filter: ItemFilter; sort: ItemSort }[]) {
  const lib = new MockLibrary({ items: 60, agentAccess: true });
  const person = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  const agent = createCoreClient(inProcessTransport(lib.connect({ kind: "agent" })));
  const clock = handClock();
  const asked: Record<string, number> = {};
  const counted = (of: string): CoreClient => ({
    subscribe: person.subscribe,
    onReconnect: (fn) => person.onReconnect?.(fn) ?? (() => {}),
    call: ((command: string, ...rest: unknown[]) => {
      const key = command === "items.query" ? of : command;
      asked[key] = (asked[key] ?? 0) + 1;
      return (person.call as (...args: unknown[]) => Promise<unknown>)(command, ...rest);
    }) as CoreClient["call"],
  });
  const store = new LibraryStore(counted("inbox"), { debounceMs: 0, clock });
  await store.start();
  const grids: ItemQuery[] = [];
  for (const query of queries) {
    const q = new ItemQuery(counted("pages"), query, { pageSize: PAGE, clock });
    let cursor: string | null = null;
    do cursor = (await q.page(cursor, signal)).nextCursor;
    while (cursor !== null);
    store.onItemsChanged((change) => q.changed(change));
    grids.push(q);
  }
  await quiet();
  const reads = () => {
    const since = { ...asked };
    for (const key of Object.keys(asked)) delete asked[key];
    return since;
  };
  reads();
  const grid = grids[0] as ItemQuery;
  return {
    lib,
    person,
    agent,
    store,
    grid,
    grids,
    clock,
    reads,
    /** Every page of the grid, in calls. */
    whole: () => Math.max(1, Math.ceil(grid.total / PAGE)),
    wait: async (ms: number) => {
      clock.pass(ms);
      await quiet();
    },
    /** What the core has now, to compare what shows with. */
    held: async (q: ItemQuery) => rowsOf(await person.call("items.query", q.query)),
    lists: async () => ({
      collections: (await person.call("collections.list")).collections,
      items: (await person.call("library.info")).itemCount,
      inbox: (await person.call("items.query", { filter: { scope: "unsorted" }, limit: 1 })).total,
      tags: (await person.call("tags.list")).tags.map((t) => t.name).sort(),
    }),
    shown: () => {
      const s = store.getSnapshot();
      return {
        collections: s.collections,
        items: s.info?.itemCount,
        inbox: s.inboxCount,
        tags: s.tags.map((t) => t.name).sort(),
      };
    },
    close: () => {
      store.dispose();
      for (const q of grids) q.dispose();
    },
  };
}

const id = (q: ItemQuery, i: number) => q.rows()[i]?.[0] as ItemID;

// A plain list reads the saves that changed; one that goes by more than their records say, its pages.
describe.each([
  ["a plain list", "newest", "items.get"],
  ["a list of the core's own order", "most_viewed", "pages"],
] as const)("a run of edits by an agent, over %s", (_, sort, read) => {
  const open = () => openWith([{ filter: {}, sort }]);
  /** What one read of the grid costs, in calls. */
  const once = (t: Awaited<ReturnType<typeof open>>) => (read === "pages" ? t.whole() : 1);

  it("shows the first at once, keeps a calm pace, and ends on what is there", async () => {
    const t = await open();
    const add = (i: number) =>
      t.agent.call("items.add", { inputs: [{ kind: "note", text: `Found ${i}` }] });
    await add(0);
    await quiet();
    expect(t.reads()).toMatchObject({ [read]: once(t), "library.info": 1, inbox: 1 });
    expect(t.grid.rows()).toEqual(await t.held(t.grid));
    expect(t.shown()).toEqual(await t.lists());
    t.reads();

    // Ten a second for four seconds.
    let behind = 0;
    let most = 0;
    for (let i = 1; i <= 40; i++) {
      await add(i);
      await t.wait(100);
      behind = t.grid.total === (await t.held(t.grid)).length ? 0 : behind + 100;
      most = Math.max(most, behind);
    }
    const during = t.reads();
    expect(during[read]).toBeLessThanOrEqual(5 * once(t));
    if (read !== "pages") expect(during.pages).toBeUndefined();
    for (const list of ["library.info", "collections.list", "inbox"]) {
      expect(during[list]).toBeGreaterThan(2);
    }
    // What shows is never further behind than the pace.
    expect(most).toBeLessThanOrEqual(CALM_MS);

    // It ended between two reads: the last one still comes, and nothing after it.
    await t.wait(CALM_MS);
    expect(t.grid.rows()).toEqual(await t.held(t.grid));
    expect(t.shown()).toEqual(await t.lists());
    t.reads();
    await t.wait(10 * CALM_MOST_MS);
    expect(t.reads()).toEqual({});
    t.close();
  });

  it("the person's own edit in the middle of it waits for nothing, nor does their undo of it", async () => {
    const t = await open();
    const batchId = newBatchId() as BatchID;
    const gone = [id(t.grid, 3), id(t.grid, 20), id(t.grid, 40)];
    for (const one of gone) {
      await t.agent.call("items.trash", { ids: [one] }, { batchId });
      await quiet();
    }
    // The first showed at once; the other two wait.
    expect(t.grid.rows().filter((r) => gone.includes(r[0]))).toHaveLength(2);
    t.reads();
    await t.person.call("items.add", { inputs: [{ kind: "note", text: "Mine" }] });
    await quiet();
    expect(t.reads()[read]).toBe(once(t));
    expect(t.grid.rows()).toEqual(await t.held(t.grid));

    await t.agent.call("items.trash", { ids: [id(t.grid, 5)] }, { batchId });
    await quiet();
    await t.person.call("history.undo", { target: { kind: "batch", id: batchId } });
    await quiet();
    expect(t.grid.rows().filter((r) => gone.includes(r[0]))).toHaveLength(3);
    expect(t.grid.rows()).toEqual(await t.held(t.grid));
    expect(t.shown()).toEqual(await t.lists());
    // That answered for the agent's too: nothing is left to read.
    t.reads();
    await t.wait(10 * CALM_MOST_MS);
    expect(t.reads()).toEqual({});
    t.close();
  });

  it("a window out of sight, whose timers are held back, catches up with one read", async () => {
    const t = await open();
    for (let i = 0; i < 6; i++) {
      await t.agent.call("items.trash", { ids: [id(t.grid, 10)] });
      await quiet();
    }
    t.reads();
    await t.wait(3_600_000);
    expect(t.reads()[read]).toBe(once(t));
    expect(t.grid.rows()).toEqual(await t.held(t.grid));
    expect(t.shown()).toEqual(await t.lists());
    t.close();
  });

  it("a core that was away is read again at once, whatever was waiting", async () => {
    const t = await open();
    for (const i of [1, 2, 3]) {
      await t.agent.call("items.trash", { ids: [id(t.grid, i)] });
      await quiet();
    }
    t.reads();
    t.lib.reconnect();
    await quiet();
    expect(t.reads()).toMatchObject({ pages: t.whole(), inbox: 1, "collections.list": 1 });
    expect(t.grid.rows()).toEqual(await t.held(t.grid));
    expect(t.shown()).toEqual(await t.lists());
    t.reads();
    await t.wait(10 * CALM_MOST_MS);
    expect(t.reads()).toEqual({});
    t.close();
  });

  it("a read that fails at its end is made again", async () => {
    const t = await open();
    await t.agent.call("items.trash", { ids: [id(t.grid, 1)] });
    await quiet();
    await t.agent.call("items.trash", { ids: [id(t.grid, 1)] });
    const call = t.grid.client.call;
    let isLost = true;
    (t.grid as { client: CoreClient }).client = {
      ...t.grid.client,
      call: ((...args: Parameters<typeof call>) =>
        isLost ? Promise.reject(new Error("lost")) : call(...args)) as typeof call,
    };
    await t.wait(CALM_MS);
    expect(t.grid.total).not.toBe((await t.held(t.grid)).length);
    isLost = false;
    await t.wait(CALM_MOST_MS);
    expect(t.grid.rows()).toEqual(await t.held(t.grid));
    t.close();
  });
});

/** The same numbers for the same seed. */
function dice(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1_103_515_245) + 12_345) >>> 0;
    return (s >>> 8) % n;
  };
}

describe("two clients at once", () => {
  it.each([1, 2, 3, 4, 5, 6])("every view ends on what the core has (series %i)", async (seed) => {
    const first = new MockLibrary({ items: 60 });
    const look = createCoreClient(inProcessTransport(first.connect({ kind: "app" })));
    const collection = (await look.call("collections.list")).collections[0]?.id as CollectionID;
    const tag = (await look.call("tags.list")).tags[0]?.id as TagID;
    const t = await openWith([
      { filter: {}, sort: "newest" },
      { filter: {}, sort: "oldest" },
      { filter: {}, sort: "most_viewed" },
      { filter: { scope: "unsorted" }, sort: "newest" },
      { filter: { scope: "trash" }, sort: "newest" },
      { filter: { scope: "hidden" }, sort: "newest" },
      { filter: { collectionIds: [collection] }, sort: "newest" },
      { filter: { tagIds: [tag] }, sort: "newest" },
      { filter: { untagged: true }, sort: "newest" },
      { filter: { kinds: ["note"] }, sort: "newest" },
      { filter: { text: "wall" }, sort: "newest" },
    ]);
    const roll = dice(seed);
    const ids = (await t.person.call("items.query", {})).rows.map((r) => r[0]);
    const some = () => Array.from({ length: 1 + roll(3) }, () => ids[roll(ids.length)] as ItemID);
    for (let step = 0; step < 60; step++) {
      const by = roll(3) === 0 ? t.person : t.agent;
      const itemIds = [...new Set(some())];
      const doing: (() => Promise<unknown>)[] = [
        () => by.call("items.update", { id: itemIds[0] as ItemID, title: `A wall ${step}` }),
        () => by.call("items.update", { id: itemIds[0] as ItemID, title: `A door ${step}` }),
        () => by.call("items.trash", { ids: itemIds }),
        () => by.call("items.restore", { ids: itemIds }),
        () => t.person.call("items.hide", { ids: itemIds }),
        () => t.person.call("items.unhide", { ids: itemIds }),
        () => by.call("tags.add", { name: "wall", itemIds }),
        () => by.call("tags.remove", { id: tag, itemIds }),
        () => by.call("collections.addItems", { id: collection, itemIds }),
        () => by.call("collections.removeItems", { id: collection, itemIds }),
        async () => {
          const add = { inputs: [{ kind: "note" as const, text: `On the wall ${step}` }] };
          const [made] = (await by.call("items.add", add)).outcomes;
          if (made && "id" in made && made.id) ids.push(made.id);
        },
        async () => {
          // The newest there is to take back: an undo is one itself, so this is redo as well.
          const { activities } = await t.person.call("history.list", { limit: 5 });
          const last = activities[roll(activities.length)];
          if (last)
            await t.person.call("history.undo", { target: { kind: "activity", id: last.id } });
        },
      ];
      // What cannot be done now (an undo of what changed since) is refused, and changes nothing.
      await doing[roll(doing.length)]?.().catch(() => {});
      if (roll(2) === 0) t.clock.pass(roll(700));
      if (roll(3) === 0) await quiet();
    }
    // The last of it is calm: two paces, the second for what came during the first's read.
    for (let i = 0; i < 2; i++) await t.wait(CALM_MOST_MS);
    for (const q of t.grids) {
      expect({ query: q.query, rows: q.rows(), total: q.total }).toEqual({
        query: q.query,
        rows: await t.held(q),
        total: (await t.held(q)).length,
      });
    }
    expect(t.shown()).toEqual(await t.lists());
    t.close();
  });
});
