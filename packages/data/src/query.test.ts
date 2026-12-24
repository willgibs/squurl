// The live query where two things meet: a refresh and a failure, a removal and a first load.
import type { ItemID, ItemsQueryResult } from "@squurl/api/types";
import {
  type CoreClient,
  CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import {
  ItemQuery,
  REFRESH_RETRY_MOST_MS,
  REFRESH_RETRY_MS,
  rowsOf,
  type ViewRow,
} from "./query.ts";

const signal = new AbortController().signal;
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A clock that moves only when told to, firing what falls due. */
function handClock() {
  let now = 0;
  let due: { at: number; fn: () => void }[] = [];
  return {
    clock: {
      now: () => now,
      after(ms: number, fn: () => void) {
        const t = { at: now + ms, fn };
        due.push(t);
        return () => {
          due = due.filter((x) => x !== t);
        };
      },
    },
    timers: () => due.length,
    /** Moves the clock and lets what it fired be answered. */
    async pass(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = due.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        now = next.at;
        due = due.filter((t) => t !== next);
        next.fn();
        await tick();
      }
      now = end;
    },
  };
}

/** A library whose `items.query` answers can be refused or held back. */
function setup(items: number, pageSize?: number) {
  const lib = new MockLibrary({ items });
  const real = createCoreClient(inProcessTransport(lib.connect()));
  const time = handClock();
  let failsFrom = Number.POSITIVE_INFINITY;
  let gate: Promise<void> | null = null;
  let reads = 0;
  const client: CoreClient = {
    subscribe: real.subscribe,
    call: (async (command: string, ...args: unknown[]) => {
      if (command === "items.query") {
        const refused = ++reads > failsFrom;
        if (gate) await gate;
        if (refused) throw new CoreError({ code: "INTERNAL", message: "boom" });
      }
      return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
    }) as CoreClient["call"],
  };
  const q = new ItemQuery(
    client,
    { filter: {}, sort: "newest" },
    { clock: time.clock, ...(pageSize ? { pageSize } : {}) },
  );
  return {
    ...time,
    lib,
    q,
    real,
    reads: () => reads,
    /** Refuses every read from here, or from the one after the next `answered`. */
    failing: (on: boolean, answered = 0) => {
      failsFrom = on ? reads + answered : Number.POSITIVE_INFINITY;
    },
    /** Holds every read from here until the returned function is called. */
    hold() {
      let release = () => {};
      gate = new Promise<void>((r) => {
        release = () => {
          gate = null;
          r();
        };
      });
      return release;
    },
    async add(text: string): Promise<ItemID> {
      const r = await real.call("items.add", { inputs: [{ kind: "note", text }] });
      const o = r.outcomes[0];
      if (o?.status !== "added") throw new Error("not added");
      return o.id;
    },
    /** What the core holds now, newest first. */
    held: async () => (await real.call("items.query", {})).rows.map((r) => r[0]),
    shown: () => q.rows().map((r) => r[0]),
  };
}

/** A grid: lays out each page as it comes, then takes whole new row lists. */
function grid(q: ItemQuery) {
  let rows: readonly ViewRow[] = [];
  let total = 0;
  let loading = false;
  let told = 0;
  q.subscribe(() => {
    told++;
    // Still laying out the first load, a grid takes the latest rows once that has ended.
    if (!loading) take();
  });
  const take = () => {
    rows = q.rows();
    total = q.total;
  };
  return {
    ids: () => rows.map((r) => r[0]),
    total: () => total,
    async load(between?: (page: number) => void) {
      loading = true;
      rows = [];
      let cursor: string | null = null;
      let page = 0;
      const before = told;
      do {
        const p = await q.page(cursor, signal);
        rows = [...rows, ...p.rows];
        total = p.total;
        cursor = p.nextCursor;
        between?.(++page);
      } while (cursor !== null);
      loading = false;
      if (told > before) take();
    },
  };
}

describe("a refresh that fails", () => {
  it("does not swallow the one asked for meanwhile", async () => {
    const t = setup(2);
    const g = grid(t.q);
    await g.load();
    const release = t.hold();
    t.failing(true);
    const refreshed = t.q.refresh();
    t.failing(false);
    // A save arrives while the read that will fail is out.
    const id = await t.add("arrived meanwhile");
    void t.q.refresh();
    release();
    await refreshed;
    await t.pass(REFRESH_RETRY_MS);
    expect(g.ids()).toContain(id);
    expect(g.ids()).toEqual(await t.held());
    expect(g.total()).toBe(3);
  });

  it("is tried again with nothing else asking, and never rejects", async () => {
    const t = setup(2);
    const g = grid(t.q);
    await g.load();
    const id = await t.add("one");
    t.failing(true);
    await t.q.refresh();
    expect(g.ids()).not.toContain(id);
    t.failing(false);
    await t.pass(REFRESH_RETRY_MS);
    expect(g.ids()).toContain(id);
    // Nothing is left to do.
    expect(t.timers()).toBe(0);
  });

  it("after the first load rejects nothing, and the rows still arrive", async () => {
    const t = setup(6, 2);
    const g = grid(t.q);
    // A change is heard while pages come in; the refresh it asks for starts as the load ends, and
    // fails. (Vitest fails a run that leaves a rejection unhandled.)
    await g.load((page) => {
      if (page === 1) void t.q.refresh();
      if (page === 2) t.failing(true, 1);
    });
    const id = await t.add("not heard of again");
    await tick();
    t.failing(false);
    await t.pass(REFRESH_RETRY_MS);
    expect(g.ids()).toContain(id);
    expect(g.ids()).toEqual(await t.held());
  });

  it("a core that keeps failing is asked ever more rarely, and at most once a second", async () => {
    const t = setup(2);
    const g = grid(t.q);
    await g.load();
    t.failing(true);
    const before = t.reads();
    await t.q.refresh();
    // With nothing else happening: after 1, 2, 4, 8 and 16 seconds, then every 30.
    await t.pass(31_000);
    expect(t.reads() - before).toBe(6);
    await t.pass(10 * REFRESH_RETRY_MOST_MS);
    expect(t.reads() - before).toBe(16);
    expect(t.timers()).toBe(1);
    // Ten seconds of changes, one every 50 ms.
    const busy = t.reads();
    for (let i = 0; i < 200; i++) {
      void t.q.refresh();
      await t.pass(50);
    }
    expect(t.reads() - busy).toBeLessThanOrEqual(11);
    // It answers again: the next change is shown within a second, not at the end of a long wait.
    const id = await t.add("at last");
    t.failing(false);
    void t.q.refresh();
    await t.pass(REFRESH_RETRY_MS);
    expect(g.ids()).toContain(id);
    expect(t.timers()).toBe(0);
  });

  it("is not tried again once the view is gone", async () => {
    const t = setup(2);
    await grid(t.q).load();
    t.failing(true);
    await t.q.refresh();
    const reads = t.reads();
    t.q.dispose();
    await t.pass(REFRESH_RETRY_MOST_MS);
    expect(t.timers()).toBe(0);
    expect(t.reads()).toBe(reads);
  });
});

describe("a removal and the first load", () => {
  it("one the core refuses gives its row back", async () => {
    const t = setup(6, 2);
    const g = grid(t.q);
    const all = await t.held();
    const id = all[3] as ItemID;
    let token = 0;
    await g.load((page) => {
      // Taken out before its page comes, refused before the last one does.
      if (page === 1) token = t.q.removeOptimistic([id]);
      if (page === 2) t.q.rollback(token);
    });
    expect(g.ids()).toEqual(all);
    expect(g.total()).toBe(6);
  });

  it("one made after its page came leaves the grid when the load ends", async () => {
    const t = setup(6, 2);
    const g = grid(t.q);
    const all = await t.held();
    const id = all[0] as ItemID;
    await g.load((page) => {
      if (page === 2) t.q.removeOptimistic([id]);
    });
    expect(g.ids()).toEqual(all.slice(1));
    expect(g.total()).toBe(5);
  });

  it("the total is right when the grid starts over just after a removal", async () => {
    const t = setup(6);
    const g = grid(t.q);
    await g.load();
    const [a, b] = await t.held();
    const gone = [a, b] as ItemID[];
    const token = t.q.removeOptimistic(gone);
    await t.real.call("items.trash", { ids: gone });
    // The core has let them go; the grid starts over before the refresh that would say so.
    t.q.commit(token);
    const page = await t.q.page(null, signal);
    expect(page.rows).toHaveLength(4);
    expect(page.total).toBe(4);
  });

  it("the total leaves out a removal still on its way, in whichever page its row comes", async () => {
    const t = setup(6, 2);
    const g = grid(t.q);
    const all = await t.held();
    t.q.removeOptimistic([all[5] as ItemID]);
    await g.load();
    expect(g.ids()).toEqual(all.slice(0, 5));
    expect(g.total()).toBe(5);
  });
});

describe("an item that moves in the order between two pages", () => {
  it("stands once in the first load and once in a read of every page", async () => {
    const lib = new MockLibrary({
      library: {
        collections: [],
        items: ["car", "car", "cars", "cars", "cars"].map((title, i) => ({
          title,
          age: i * 1000,
          width: 100,
          height: 100,
        })),
      },
    });
    const core = createCoreClient(inProcessTransport(lib.connect()));
    const q = new ItemQuery(core, { filter: { text: "car" }, sort: "best_match" }, { pageSize: 2 });
    const { signal } = new AbortController();
    const rename = (id: ItemID | undefined, title: string) =>
      core.call("items.update", { id: id as ItemID, title });
    const first = await q.page(null, signal);
    await rename(first.rows[0]?.[0], "cars");
    const second = await q.page(first.nextCursor, signal);
    const last = await q.page(second.nextCursor, signal);
    const ids = [first, second, last].flatMap((p) => p.rows.map((r) => r[0]));
    expect(last.nextCursor).toBeNull();
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);

    // The next read of every page, with a change after its first one.
    const said: number[] = [];
    q.subscribe((rows) => said.push(rows.length - new Set(rows.map((r) => r[0])).size));
    const call = core.call.bind(core);
    let pages = 0;
    core.call = (async (command: string, ...rest: unknown[]) => {
      const answer = await (call as (...a: unknown[]) => Promise<unknown>)(command, ...rest);
      if (command === "items.query" && ++pages === 1) {
        const [top] = (answer as { rows: ViewRow[] }).rows;
        await call("items.update", { id: top?.[0] as ItemID, title: "cars" });
      }
      return answer;
    }) as typeof core.call;
    await q.refresh();
    expect(pages).toBeGreaterThan(2);
    expect(said).toEqual([0]);
    await q.refresh();
    const { rows } = await call("items.query", { filter: { text: "car" }, sort: "best_match" });
    expect(q.rows().map((r) => r[0])).toEqual(rows.map((r) => r[0]));
  });
});

describe("how much text a note holds", () => {
  const answer = (textAmounts?: number[]) =>
    ({
      total: 2,
      rows: [
        ["itm_a", 40, 30, 1],
        ["itm_b", 0, 0, null],
      ],
      cursor: null,
      ...(textAmounts ? { textAmounts } : {}),
    }) as unknown as ItemsQueryResult;

  it("joins a note's row from beside the rows, and leaves every other row as it came", () => {
    const res = answer([0, 1020]);
    expect(rowsOf(res)).toEqual([
      ["itm_a", 40, 30, 1],
      ["itm_b", 0, 0, null, 1020],
    ]);
    expect(rowsOf(res)[0]).toBe(res.rows[0]);
    // An answer with no note is handed on as it is; so is one whose list is not the rows'.
    const none = answer();
    expect(rowsOf(none)).toBe(none.rows);
    const short = answer([1020]);
    expect(rowsOf(short)).toBe(short.rows);
  });

  it("reaches the grid on every page, and again when the note is edited", async () => {
    const lib = new MockLibrary({ items: 0 });
    const client = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
    const { outcomes } = await client.call("items.add", {
      inputs: [
        { kind: "note", text: "Kerning" },
        { kind: "url", url: "https://example.org/grids" },
        { kind: "note", text: "Red\nBlack" },
      ],
    });
    const q = new ItemQuery(client, { filter: {}, sort: "oldest" }, { pageSize: 1 });
    const amounts = () => q.rows().map((r) => r[4]);
    for (let cursor: string | null | undefined; cursor !== null; ) {
      cursor = (await q.page(cursor ?? null, new AbortController().signal)).nextCursor;
    }
    expect(amounts()).toEqual([4, undefined, 1005]);
    const told: (readonly ViewRow[])[] = [];
    q.subscribe((rows) => told.push(rows));
    const first = outcomes[0];
    if (first?.status !== "added") throw new Error("not added");
    await client.call("items.update", { id: first.id, note: "Kerning\nTracking\nLeading" });
    await q.refresh();
    expect(told).toHaveLength(1);
    expect(amounts()).toEqual([2013, undefined, 1005]);
    q.dispose();
  });
});

describe("a core that is replaced while the grid loads", () => {
  it("knows no cursor from before: the load ends with every row, once each", async () => {
    const t = setup(23, 5);
    const g = grid(t.q);
    await g.load((page) => {
      if (page === 2) t.lib.restartFeed();
    });
    expect(g.ids()).toEqual(await t.held());
    expect(g.total()).toBe(23);
    // The two pages, the dead cursor, and every page again.
    expect(t.reads()).toBe(2 + 1 + 5);
    expect(t.q.complete).toBe(true);
  });

  it("gives the grid every row again when the ones it has are others now", async () => {
    const t = setup(23, 5);
    const g = grid(t.q);
    let added: ItemID | undefined;
    const load = g.load((page) => {
      if (page !== 2) return;
      void t.add("new").then((id) => {
        added = id;
      });
      t.lib.restartFeed();
    });
    await load;
    expect(g.ids()).toEqual(await t.held());
    expect(g.ids()[0]).toBe(added);
    expect(g.total()).toBe(24);
  });

  it("is waited for: the same cursor is good for another try", async () => {
    const t = setup(12, 5);
    const first = await t.q.page(null, signal);
    t.lib.restartFeed();
    t.failing(true, 1);
    await expect(t.q.page(first.nextCursor, signal)).rejects.toThrow("boom");
    t.failing(false);
    const rest = await t.q.page(first.nextCursor, signal);
    expect([...first.rows, ...rest.rows].map((r) => r[0])).toEqual(await t.held());
    expect(rest.nextCursor).toBeNull();
  });
});

describe("a search whose words no item has together", () => {
  const library = () =>
    new MockLibrary({
      library: {
        collections: [],
        items: ["Oak chair", "Glass lamp"].map((title, i) => ({
          ...{ title, age: i, width: 10, height: 10 },
          palette: [{ color: 0x7d7f7a, share: 1000 }],
        })),
      },
    });

  it("lists what comes closest and says so before the rows, until one has them all", async () => {
    const client = createCoreClient(inProcessTransport(library().connect()));
    const q = new ItemQuery(client, { filter: { text: "oak lamp shelf" }, sort: "best_match" });
    const said: [string[] | undefined, number][] = [];
    q.subscribeClosest(() => said.push([q.closest?.missing, q.rows().length]));
    const page = await q.page(null, signal);
    expect(page.total).toBe(2);
    expect(said).toEqual([[["shelf"], 0]]);
    const [id] = page.rows[0] as ViewRow;
    await client.call("items.update", { id, title: "Oak lamp on a shelf" });
    await q.refresh();
    expect(q.closest).toBeNull();
    expect(q.rows().map((row) => row[0])).toEqual([id]);
    expect(said).toHaveLength(2);
  });

  it("does not take a typed form that names nothing for words", async () => {
    const client = createCoreClient(inProcessTransport(library().connect()));
    const filter = { text: "color:oak" };
    const q = new ItemQuery(client, { filter, sort: "best_match" });
    expect((await q.page(null, signal)).total).toBe(0);
    expect(q.closest).toBeNull();
  });
});
