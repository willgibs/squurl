import type { ActivityID, BatchID, CollectionID, ItemID, UndoTarget } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { afterEach, describe, expect, it, vi } from "vitest";
import { activityKind } from "./activity.ts";
import { type ActivityOptions, ActivityStore, READS_SHOWN_MS, undoRefusal } from "./index.ts";
import { REFRESH_RETRY_MOST_MS, REFRESH_RETRY_MS } from "./query.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));
const stores: ActivityStore[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.dispose();
});

/** The app's client on a mock library, with history.undo calls counted and holdable. */
function setup(pageSize?: number, options?: ActivityOptions, items = 4) {
  const lib = new MockLibrary({ items, seed: 3, agentAccess: true });
  const app = createCoreClient(inProcessTransport(lib.connect()), { validate: true });
  let hold: Promise<void> | null = null;
  let undos = 0;
  const client: CoreClient = {
    subscribe: app.subscribe,
    onReconnect: (h) => app.onReconnect?.(h) ?? (() => {}),
    call: (async (command: string, ...args: unknown[]) => {
      if (command === "history.undo") {
        undos++;
        if (hold) await hold;
      }
      return (app.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
    }) as CoreClient["call"],
  };
  const store = new ActivityStore(client, pageSize, options);
  stores.push(store);
  const agent = (name: string, kind: "agent" | "cli" | "extension" = "agent") =>
    createCoreClient(
      inProcessTransport(lib.connect({ kind, name, scopes: ["read", "add", "organize"] })),
    );
  /** Creates a collection as `who`, in `batchId` when given; returns its id and batch. */
  const create = async (who: CoreClient, name: string, batchId?: BatchID) => {
    const r = await who.call("collections.create", { name }, batchId ? { batchId } : {});
    const h = await app.call("history.list", { limit: 1 });
    return { id: r.collection.id as CollectionID, batchId: h.activities[0]?.batchId as BatchID };
  };
  let failRead = false;
  let fetches = 0;
  const inner = client.call;
  client.call = (async (command: string, ...args: unknown[]) => {
    if (command === "history.list") fetches++;
    if (failRead && command === "history.list") throw new Error("The service did not answer");
    return (inner as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
  }) as CoreClient["call"];
  return {
    failRead: (on: boolean) => {
      failRead = on;
    },
    lib,
    app,
    store,
    agent,
    create,
    undos: () => undos,
    /** How often the store asked for the history. */
    fetches: () => fetches,
    holdUndo: () => {
      let release = () => {};
      hold = new Promise<void>((r) => {
        release = () => {
          hold = null;
          r();
        };
      });
      return release;
    },
  };
}

/** The same with a clock that moves only when told to, firing what falls due. */
function setupReads(pageSize?: number) {
  let now = 0;
  let due: { at: number; fn: () => void }[] = [];
  let hold = false;
  const clock = {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => {
      const t = { at: now + ms, fn };
      due.push(t);
      return t;
    },
    clearTimeout: (t: unknown) => {
      due = due.filter((x) => x !== t);
    },
  };
  const s = setup(pageSize, { clock, holdReads: () => hold });
  return {
    ...s,
    hold: (on: boolean) => {
      hold = on;
    },
    timers: () => due.length,
    /** Moves the clock and lets what it fired be answered. */
    async pass(ms: number) {
      now += ms;
      const fired = due.filter((t) => t.at <= now);
      due = due.filter((t) => t.at > now);
      for (const t of fired) t.fn();
      await tick();
    },
    rows: () =>
      s.store
        .getSnapshot()
        .sessions.flatMap((x) =>
          x.changes.map((c) => [x.clientName, c.command, c.read?.calls ?? 0]),
        ),
  };
}

describe("ActivityStore", () => {
  it("groups an agent's changes into sessions by batch, newest first, and leaves out the app's own", async () => {
    const { store, agent, create, app } = setup();
    const claude = agent("Claude Desktop");
    const first = await create(claude, "Posters");
    await create(claude, "Type", first.batchId);
    await app.call("collections.create", { name: "Mine" });
    // The extension's saves are not an agent's: out, like the person's own.
    await agent("Chrome", "extension").call("items.add", { inputs: [{ kind: "note", text: "x" }] });
    expect((await app.call("history.list", {})).activities[0]?.command).toBe("items.add");
    const cli = agent("squurl", "cli");
    await create(cli, "Inbox");
    await store.start();
    const s = store.getSnapshot();
    expect(s.status).toBe("ready");
    expect(s.sessions.map((x) => [x.clientName, x.clientKind, x.changes.length])).toEqual([
      ["squurl", "cli", 1],
      ["Claude Desktop", "agent", 2],
    ]);
    expect(s.sessions[1]?.startedAt).toBe(s.sessions[1]?.changes[1]?.at);
    expect(s.apps.map((a) => a.name)).toEqual(["Claude Desktop", "squurl"]);
  });

  it("filters by app", async () => {
    const { store, agent, create } = setup();
    const claude = agent("Claude Desktop");
    await create(claude, "Posters");
    await create(agent("Cursor"), "Type");
    await store.start();
    const id = store.getSnapshot().apps[0]?.id ?? null;
    store.setFilter(id);
    expect(store.getSnapshot().sessions.map((x) => x.clientName)).toEqual(["Claude Desktop"]);
    store.setFilter(null);
    expect(store.getSnapshot().sessions).toHaveLength(2);
  });

  it("pages older activity with before, and a refresh keeps what was read", async () => {
    const { store, agent, create } = setup(2);
    const claude = agent("Claude Desktop");
    for (const n of ["A", "B", "C"]) await create(claude, n);
    await store.start();
    expect(store.getSnapshot().sessions).toHaveLength(2);
    expect(store.getSnapshot().hasMore).toBe(true);
    await store.loadMore();
    expect(store.getSnapshot().sessions).toHaveLength(3);
    expect(store.getSnapshot().hasMore).toBe(false);
    await store.refresh();
    expect(store.getSnapshot().sessions).toHaveLength(3);
  });

  it("shows an undo as pending until the core confirms it, then marks it undone by you", async () => {
    const { store, agent, create, holdUndo, undos } = setup();
    const claude = agent("Claude Desktop");
    const { batchId } = await create(claude, "Posters");
    await create(claude, "Type", batchId);
    await store.start();
    const release = holdUndo();
    const id = store.getSnapshot().sessions[0]?.changes[0]?.id;
    if (!id) throw new Error("no change");
    const a = store.undo({ kind: "activity", id });
    const b = store.undo({ kind: "activity", id });
    expect(b).toBe(a);
    // While it is on its way (a read meanwhile changes nothing): nothing is undone yet.
    await store.refresh();
    expect(store.getSnapshot().undoing.has(`activity:${id}`)).toBe(true);
    expect(store.getSnapshot().sessions[0]?.changes[0]?.undone).toBeUndefined();
    release();
    const back = await a;
    expect(undos()).toBe(1);
    // What takes the undo back, for the shell's undo log (undoing it redoes the change).
    const log = await store.client.call("history.list", { limit: 1 });
    expect(back).toEqual({ kind: "batch", id: log.activities[0]?.batchId });
    const s = store.getSnapshot();
    expect(s.undoing.size).toBe(0);
    expect(s.sessions).toHaveLength(1);
    expect(s.sessions[0]?.changes.map((c) => c.undone)).toEqual(["you", undefined]);
    await store.undo({ kind: "batch", id: batchId });
    expect(store.getSnapshot().sessions[0]?.changes.map((c) => c.undone)).toEqual(["you", "you"]);
    // The person's window undid them: no name, and the time it did.
    const undone = store.getSnapshot().sessions[0]?.changes[0];
    expect(undone?.undoneByName).toBeUndefined();
    expect(Number.isNaN(Date.parse(undone?.undoneAt ?? ""))).toBe(false);
  });

  it("an app's own undo is a row of its own, and marks what it undid as undone by the app", async () => {
    const { store, agent, create, app } = setup();
    const claude = agent("Claude Desktop");
    await create(claude, "Posters");
    const h = await app.call("history.list", { limit: 1 });
    const id = h.activities[0]?.id;
    if (!id) throw new Error("no change");
    await claude.call("history.undo", { target: { kind: "activity", id } });
    await store.start();
    const changes = store.getSnapshot().sessions.flatMap((s) => s.changes);
    expect(changes.map((c) => [c.command, c.undone])).toEqual([
      ["history.undo", undefined],
      ["collections.create", "app"],
    ]);
    // The undo row carries what it reversed; the change names who undid it, and when.
    expect(changes[0]?.undid).toEqual({
      command: "collections.create",
      summary: "Created collection Posters",
    });
    expect(changes[1]?.undoneByName).toBe("Claude Desktop");
    expect(changes[1]?.undoneAt).toBe(changes[0]?.at);
  });

  it("a refused undo leaves the old state and says why: changed since", async () => {
    const { store, agent, create, app } = setup();
    const made = await create(agent("Claude Desktop"), "Posters");
    await app.call("collections.update", { id: made.id, name: "Renamed" });
    await store.start();
    const before = store.getSnapshot().sessions;
    const err = await store.undo({ kind: "batch", id: made.batchId }).catch((e: unknown) => e);
    expect(undoRefusal(err)).toBe("Something else changed these items since.");
    expect(store.getSnapshot().sessions).toEqual(before);
    expect(store.getSnapshot().undoing.size).toBe(0);
  });

  it("a refused undo says why: something was added since", async () => {
    const { store, agent, create, app, lib } = setup();
    const made = await create(agent("Claude Desktop"), "Posters");
    const items = await app.call("items.query", {});
    const itemIds = items.rows.slice(0, 1).map((r) => r[0]);
    await agent("Cursor").call("collections.addItems", { id: made.id, itemIds });
    await store.start();
    const err = await store.undo({ kind: "batch", id: made.batchId }).catch((e: unknown) => e);
    expect(undoRefusal(err)).toBe("Something was added to these items since.");
    expect(undoRefusal(new Error("other"))).toBeNull();
    expect(lib.tables.activities.some((a) => a.undoneBy)).toBe(false);
  });

  it("reads again on a change, a pairing answered and a reconnect", async () => {
    const { store, agent, create, lib } = setup();
    await store.start();
    expect(store.getSnapshot().sessions).toHaveLength(0);
    await create(agent("Claude Desktop"), "Posters");
    await tick();
    await tick();
    expect(store.getSnapshot().sessions).toHaveLength(1);
    // The transport comes back: the history is read again (no event said anything changed).
    const calls = vi.spyOn(store.client, "call");
    lib.reconnect();
    await tick();
    await tick();
    expect(calls.mock.calls.map((c) => c[0])).toContain("history.list");
  });

  it("a history that cannot be read is an error, never an empty list; a read later recovers", async () => {
    const { store, agent, create, failRead } = setup();
    await create(agent("Claude Desktop"), "Posters");
    failRead(true);
    await store.start();
    expect(store.getSnapshot().status).toBe("error");
    expect(store.getSnapshot().sessions).toHaveLength(0);
    failRead(false);
    await store.refresh();
    expect(store.getSnapshot().status).toBe("ready");
    expect(store.getSnapshot().sessions).toHaveLength(1);
  });

  it("every change an agent can make is undoable from the feed (each change with Undo)", async () => {
    const { store, agent, app } = setup();
    const a = agent("Claude Desktop");
    const ids = (await app.call("items.query", {})).rows.map((r) => r[0]);
    const one = ids.slice(0, 1);
    const made = await a.call("collections.create", { name: "Posters" });
    await a.call("collections.create", { name: "Type" });
    const col = made.collection.id;
    await a.call("tags.add", { name: "wayfinding", itemIds: one });
    const tag = (await app.call("tags.list", {})).tags.find((t) => t.name === "wayfinding");
    if (!tag) throw new Error("no tag");
    const steps: [string, () => Promise<unknown>][] = [
      ["items.add", () => a.call("items.add", { inputs: [{ kind: "note", text: "x" }] })],
      ["items.update", () => a.call("items.update", { id: one[0] as never, title: "New" })],
      ["items.trash", () => a.call("items.trash", { ids: one })],
      ["items.restore", () => a.call("items.restore", { ids: one })],
      ["items.hide", () => a.call("items.hide", { ids: one })],
      ["items.unhide", () => a.call("items.unhide", { ids: one })],
      ["collections.update", () => a.call("collections.update", { id: col, name: "Pinned" })],
      ["collections.addItems", () => a.call("collections.addItems", { id: col, itemIds: one })],
      [
        "collections.removeItems",
        () => a.call("collections.removeItems", { id: col, itemIds: one }),
      ],
      [
        "collections.reorder",
        async () => {
          const top = (await app.call("collections.list", {})).collections.filter(
            (c) => !c.parentId,
          );
          return a.call("collections.reorder", { ids: top.map((c) => c.id).reverse() });
        },
      ],
      ["tags.remove", () => a.call("tags.remove", { id: tag.id, itemIds: one })],
      ["tags.rename", () => a.call("tags.rename", { id: tag.id, name: "signs" })],
      ["tags.update", () => a.call("tags.update", { id: tag.id, color: "#336699" })],
      ["tags.delete", () => a.call("tags.delete", { id: tag.id })],
      ["collections.delete", () => a.call("collections.delete", { id: col })],
    ];
    await store.start();
    const refused: string[] = [];
    for (const [command, run] of steps) {
      try {
        await run();
      } catch (e) {
        refused.push(`${command}: ${(e as Error).message}`); // an agent may not send it
        continue;
      }
      await store.refresh();
      const change = store.getSnapshot().sessions[0]?.changes[0];
      expect(change?.command).toBe(command);
      await store.undo({ kind: "activity", id: change?.id as never });
      expect(
        store
          .getSnapshot()
          .sessions.flatMap((x) => x.changes)
          .find((c) => c.id === change?.id)?.undone,
      ).toBe("you");
      // Taken back (the shell's Cmd+Z), so the next step starts from the change in force.
      const last = (await app.call("history.list", { limit: 1 })).activities[0];
      await app.call("history.undo", { target: { kind: "activity", id: last?.id as never } });
    }
    expect(refused).toEqual([]);
  });
});

describe("something happens while a person reads back", () => {
  /** `n` changes by an agent, a store that shows the first page, and what the core lists. */
  async function setupLong(n: number, pageSize?: number) {
    const t = setup(pageSize);
    const claude = t.agent("Claude Desktop");
    // An agent this quick would be refused: its rate is counted a second a call.
    let now = 0;
    t.lib.service.rateNow = () => {
      now += 1000;
      return now;
    };
    for (let i = 0; i < n; i++) await t.create(claude, `C${i}`);
    // The answers of one sort of read (the newest rows, or an older page) can come late.
    let late: "newest" | "older" | null = null;
    const inner = t.store.client.call as (c: string, ...a: unknown[]) => Promise<unknown>;
    t.store.client.call = (async (command: string, ...args: unknown[]) => {
      const answer = await inner(command, ...args);
      if (command === "history.list" && late) {
        const older = (args[0] as { before?: string } | undefined)?.before !== undefined;
        if (older === (late === "older")) for (let i = 0; i < 5; i++) await tick();
      }
      return answer;
    }) as CoreClient["call"];
    await t.store.start();
    const ids = () => t.store.getSnapshot().sessions.flatMap((s) => s.changes.map((c) => c.id));
    return {
      ...t,
      late: (which: typeof late) => {
        late = which;
      },
      change: (name: string) => t.create(claude, name),
      ids,
      /** The core's whole list, newest first, without the person's own acts (no rows here). */
      async listed() {
        const out: string[] = [];
        for (let before: string | undefined; ; ) {
          const r = await t.app.call("history.list", {
            limit: 500,
            ...(before ? { before: before as never } : {}),
          });
          out.push(...r.activities.filter((a) => a.clientKind !== "app").map((a) => a.id));
          before = r.activities.at(-1)?.id;
          if (!r.hasMore) return out;
        }
      },
      settled: () => vi.waitFor(() => expect(t.store.getSnapshot().loadingMore).toBe(false)),
    };
  }

  for (const late of ["older", "newest"] as const) {
    it(`no entry is skipped when a change comes as an older page is read (the ${late} rows last)`, async () => {
      const t = await setupLong(9, 3);
      const oldest = t.ids().at(-1);
      t.late(late);
      // The change's event asks for the newest rows; the person reaches the end of the list.
      await t.change("arrived");
      const more = t.store.loadMore();
      await more;
      await t.settled();
      await t.store.refresh();
      const listed = await t.listed();
      expect(t.ids()).toEqual(listed.slice(0, 7));
      expect(t.ids()).toContain(oldest);
      expect(t.store.getSnapshot().hasMore).toBe(true);
      // Read to the end, it is the core's list, whole.
      while (t.store.getSnapshot().hasMore) await t.store.loadMore();
      expect(t.ids()).toEqual(listed);
    });
  }

  it("the last entry shown stays when a new one arrives", async () => {
    const t = await setupLong(5, 3);
    const before = t.ids();
    await t.change("arrived");
    await t.store.refresh();
    expect(t.ids().slice(1)).toEqual(before);
    expect(t.store.getSnapshot().hasMore).toBe(true);
  });

  it("a list read back past 500 entries keeps them all, and shows what is undone far down", async () => {
    const t = await setupLong(620);
    while (t.ids().length < 600) await t.store.loadMore();
    const before = t.ids();
    await t.change("arrived");
    await t.store.refresh();
    expect(t.ids()).toHaveLength(601);
    expect(t.ids().slice(1)).toEqual(before);
    expect(t.ids()).toEqual((await t.listed()).slice(0, 601));
    // An old entry can change too: its undo shows on its own row.
    const old = before.at(-1);
    await t.store.undo({ kind: "activity", id: old as never });
    const row = t.store
      .getSnapshot()
      .sessions.flatMap((s) => s.changes)
      .find((c) => c.id === old);
    expect(row?.undone).toBe("you");
  });

  it("a change costs what is new, not what is shown, and an old entry still changes", async () => {
    const t = await setupLong(620);
    while (t.ids().length < 600) await t.store.loadMore();
    const read: number[] = [];
    const call = t.store.client.call as (c: string, ...a: unknown[]) => Promise<unknown>;
    t.store.client.call = (async (command: string, ...args: unknown[]) => {
      const r = await call(command, ...args);
      if (command === "history.list") read.push((r as { activities: unknown[] }).activities.length);
      return r;
    }) as CoreClient["call"];
    const rows = () => read.splice(0).reduce((a, b) => a + b, 0);
    /** Every entry shown, against the core's own list. */
    const inStep = async () => {
      const listed = await t.listed();
      expect(t.ids()).toEqual(listed.slice(0, t.ids().length));
      return t.store.getSnapshot().sessions.flatMap((s) => s.changes);
    };
    await t.change("arrived");
    await vi.waitFor(() => expect(t.ids()).toHaveLength(601));
    expect(rows()).toBeLessThan(50);
    await inStep();

    // Another client undoes an old change, then takes that back: no event names the old entry.
    const old = t.ids().at(-5);
    const undone = (id: string | undefined) =>
      t.app.call("history.undo", {
        target: { kind: "activity", id: id as never },
      });
    const first = await undone(old);
    await vi.waitFor(async () =>
      expect((await inStep()).find((c) => c.id === old)?.undone).toBe("you"),
    );
    await undone(first.activityIds[0]);
    await vi.waitFor(async () =>
      expect((await inStep()).find((c) => c.id === old)?.undone).toBeUndefined(),
    );
    // And the next change is cheap again.
    rows();
    await t.change("after that");
    await vi.waitFor(() => expect(t.ids()).toHaveLength(602));
    expect(rows()).toBeLessThan(50);
    await inStep();
  });

  it("what a failed read missed is in the next one", async () => {
    const t = await setupLong(150);
    const old = t.ids().at(-1);
    t.failRead(true);
    await t.app.call("history.undo", { target: { kind: "activity", id: old as never } });
    await tick();
    await tick();
    t.failRead(false);
    await t.change("arrived");
    await vi.waitFor(() => expect(t.ids()).toHaveLength(101));
    const row = t.store
      .getSnapshot()
      .sessions.flatMap((s) => s.changes)
      .find((c) => c.id === old);
    expect(row?.undone).toBe("you");
  });

  it("a change costs one read of the history", async () => {
    const t = await setupLong(150);
    expect(t.ids()).toHaveLength(100);
    const fetches = t.fetches();
    await t.change("arrived");
    await t.store.refresh();
    expect(t.ids()).toHaveLength(101);
    // One for the change's event, one for the refresh asked for here.
    expect(t.fetches() - fetches).toBe(2);
  });
});

describe("whose activity the feed lists", () => {
  it("by the kind an activity carries: agent and cli in, the app's own and the extension out", () => {
    const kind = activityKind([]);
    // The kind carried decides, whether or not clients.list still names the client.
    expect(kind({ clientId: "cli_gone" as never, clientKind: "agent" })).toBe("agent");
    expect(kind({ clientId: "cli_gone" as never, clientKind: "cli" })).toBe("cli");
    expect(kind({ clientId: "cli_app" as never, clientKind: "app" })).toBeUndefined();
    expect(kind({ clientId: "cli_ext" as never, clientKind: "extension" })).toBeUndefined();
  });

  it("without the field (written before 0.10.0): by the kind clients.list gives, out once removed", () => {
    const kind = activityKind([
      { id: "cli_1" as never, kind: "agent" },
      { id: "cli_2" as never, kind: "cli" },
      { id: "cli_3" as never, kind: "extension" },
    ]);
    expect(kind({ clientId: "cli_1" as never })).toBe("agent");
    expect(kind({ clientId: "cli_2" as never })).toBe("cli");
    expect(kind({ clientId: "cli_3" as never })).toBeUndefined();
    expect(kind({ clientId: "cli_gone" as never })).toBeUndefined();
    // A carried kind wins over the listed one.
    expect(kind({ clientId: "cli_1" as never, clientKind: "app" })).toBeUndefined();
  });

  it("a removed app's sessions stay under the name they carry, and its filter comes after the paired apps", async () => {
    const { store, agent, create, app } = setup();
    const gone = agent("Old helper");
    await create(gone, "Kept");
    await create(agent("Claude Desktop"), "Posters");
    const id = (await app.call("clients.list", {})).clients.find(
      (c) => c.name === "Old helper",
    )?.id;
    if (!id) throw new Error("no client");
    await app.call("clients.revoke", { id });
    await app.call("clients.remove", { id });
    expect((await app.call("clients.list", {})).clients.some((c) => c.id === id)).toBe(false);
    await store.start();
    const s = store.getSnapshot();
    expect(s.sessions.map((x) => [x.clientName, x.clientKind])).toEqual([
      ["Claude Desktop", "agent"],
      ["Old helper", "agent"],
    ]);
    expect(s.apps.map((a) => [a.name, a.kind])).toEqual([
      ["Claude Desktop", "agent"],
      ["Old helper", "agent"],
    ]);
    store.setFilter(id);
    expect(store.getSnapshot().sessions.map((x) => x.clientName)).toEqual(["Old helper"]);
    // Its session can still be undone.
    await store.undo({ kind: "batch", id: s.sessions[1]?.batchId as BatchID });
    expect(store.getSnapshot().sessions[0]?.changes.map((c) => c.undone)).toEqual(["you"]);
  });

  it("a read stays in its session, marked read; undoing the session undoes only its changes", async () => {
    const { store, agent, create, app } = setup();
    const claude = agent("Claude Desktop");
    const made = await create(claude, "Picks");
    await claude.call("items.query", {}, { batchId: made.batchId });
    await store.start();
    const [s] = store.getSnapshot().sessions;
    expect(s?.changes.map((c) => [c.command, c.read !== undefined])).toEqual([
      ["items.query", true],
      ["collections.create", false],
    ]);
    await store.undo({ kind: "batch", id: made.batchId });
    const after = store.getSnapshot().sessions[0]?.changes;
    expect(after?.map((c) => [c.command, c.undone])).toEqual([
      ["items.query", undefined],
      ["collections.create", "you"],
    ]);
    expect(
      (await app.call("collections.list", {})).collections.some((c) => c.name === "Picks"),
    ).toBe(false);
  });
});

describe("a history that cannot be read for a while", () => {
  it("is read again with nothing else happening, and shows what was missed", async () => {
    const { store, agent, create, rows, pass, failRead, fetches, timers } = setupReads();
    const claude = agent("Claude Desktop");
    await create(claude, "Posters");
    await store.start();
    failRead(true);
    await create(claude, "The last one");
    await tick();
    expect(rows()).toHaveLength(1);
    // Ever more rarely: after 1, 2, 4, 8 and 16 seconds, then every 30.
    const before = fetches();
    for (let i = 0; i < 61; i++) await pass(1000);
    expect(fetches() - before).toBe(6);
    failRead(false);
    await pass(REFRESH_RETRY_MOST_MS);
    expect(rows()).toHaveLength(2);
    expect(timers()).toBe(0);
  });

  it("an older page that fails is not asked for again and again by a page at its end", async () => {
    const { store, agent, create, rows, pass, failRead, fetches, timers } = setupReads(3);
    const claude = agent("Claude Desktop");
    for (let i = 0; i < 8; i++) await create(claude, `C${i}`);
    await store.start();
    // The Activity page with its end in view: each time it is drawn, it asks for the next page.
    let drawing = false;
    store.subscribe(() => {
      if (drawing) return;
      drawing = true;
      void tick().then(() => {
        drawing = false;
        void store.loadMore();
      });
    });
    failRead(true);
    const before = fetches();
    void store.loadMore();
    for (let i = 0; i < 50; i++) await tick();
    expect(fetches() - before).toBe(1);
    failRead(false);
    await pass(REFRESH_RETRY_MS);
    await vi.waitFor(() => expect(rows()).toHaveLength(8));
    expect(timers()).toBe(0);
  });
});

describe("an agent's reads, which no change announces", () => {
  it("a read and nothing else shows within the second", async () => {
    const { store, agent, rows, pass, fetches } = setupReads();
    const claude = agent("Claude Desktop");
    await store.start();
    expect(rows()).toEqual([]);
    await claude.call("items.query", { limit: 1 });
    await pass(READS_SHOWN_MS);
    expect(READS_SHOWN_MS).toBeLessThan(1000);
    expect(rows()).toEqual([["Claude Desktop", "items.query", 1]]);
    expect(fetches()).toBe(2);
  });

  it("a hundred reads in a row, one every 20 ms, cost a fetch per half second", async () => {
    const { store, agent, rows, pass, fetches, timers } = setupReads();
    const claude = agent("Claude Desktop");
    await store.start();
    for (let i = 0; i < 100; i++) {
      await claude.call("items.query", { limit: 1 });
      await pass(20);
    }
    await pass(READS_SHOWN_MS);
    expect(rows()).toEqual([["Claude Desktop", "items.query", 100]]);
    expect(fetches() - 1).toBeLessThanOrEqual(2000 / READS_SHOWN_MS + 1);
    expect(timers()).toBe(0);
  });

  it("a change is read once, at once, and takes the reads before it along", async () => {
    const { store, agent, create, rows, fetches, timers } = setupReads();
    const claude = agent("Claude Desktop");
    await store.start();
    await claude.call("items.query", { limit: 1 });
    await create(claude, "Posters");
    await tick();
    expect(rows().map((r) => r[1])).toEqual(["collections.create", "items.query"]);
    // Its own `agent.activity` asks for nothing more.
    expect(timers()).toBe(0);
    expect(fetches()).toBe(2);
  });

  it("a read that joins an older one is counted on its row, far under what came since", async () => {
    const { store, agent, create, rows, pass } = setupReads();
    const claude = agent("Claude Desktop");
    await store.start();
    await claude.call("items.query", { limit: 1 });
    const cursor = agent("Cursor");
    for (let i = 0; i < 40; i++) await create(cursor, `C${i}`);
    await vi.waitFor(() => expect(rows()).toHaveLength(41));
    expect(rows().at(-1)).toEqual(["Claude Desktop", "items.query", 1]);
    await claude.call("items.query", { limit: 1 });
    await pass(READS_SHOWN_MS);
    expect(rows()).toHaveLength(41);
    expect(rows().at(-1)).toEqual(["Claude Desktop", "items.query", 2]);
  });

  it("while the list is held still no read shows; a change does; then the reads follow", async () => {
    const { store, agent, create, rows, pass, hold, fetches } = setupReads();
    const claude = agent("Claude Desktop");
    await store.start();
    hold(true);
    await claude.call("items.query", { limit: 1 });
    for (let i = 0; i < 5; i++) await pass(READS_SHOWN_MS);
    expect(rows()).toEqual([]);
    expect(fetches()).toBe(1);
    await create(claude, "Posters");
    await tick();
    expect(rows()).toHaveLength(2);
    await claude.call("items.query", { limit: 1 });
    await pass(READS_SHOWN_MS);
    expect(rows()).toHaveLength(2);
    hold(false);
    await pass(READS_SHOWN_MS);
    expect(rows()).toHaveLength(3);
  });

  it("a command-line tool that stays connected shows its read within the second", async () => {
    const { lib, store, rows, pass } = setupReads();
    await store.start();
    const session = lib.connect({ kind: "cli", name: "squurl", scopes: ["read"] });
    await createCoreClient(inProcessTransport(session)).call("items.query", { limit: 1 });
    await pass(READS_SHOWN_MS);
    expect(rows()).toEqual([["squurl", "items.query", 1]]);
    session.close();
  });

  it("a store that is done asks for nothing", async () => {
    const { store, agent, fetches, timers, pass } = setupReads();
    const claude = agent("Claude Desktop");
    await store.start();
    await claude.call("items.query", { limit: 1 });
    store.dispose();
    expect(timers()).toBe(0);
    await pass(READS_SHOWN_MS);
    expect(fetches()).toBe(1);
  });
});

describe("the core's order and times", () => {
  it("a merged read keeps its place while its time moves on: the store never sorts again", async () => {
    const a = (id: string, at: string, read?: boolean) => ({
      id,
      batchId: "bat_1",
      clientId: "cli_1",
      clientName: "Claude Desktop",
      clientKind: "agent",
      command: read ? "items.query" : "tags.add",
      summary: read ? "Searched the library" : "Tagged 2 items with type",
      at,
      ...(read ? { read: { calls: 3, items: 12 } } : {}),
    });
    // Listed by id, newest first; the read (a2) was merged into later, so its time is the newest.
    const activities = [
      a("act_3", "2026-11-13T21:45:00Z"),
      a("act_2", "2026-11-13T21:50:00Z", true),
      a("act_1", "2026-11-13T21:40:00Z"),
    ];
    const client = {
      subscribe: () => () => {},
      onReconnect: () => () => {},
      call: async (command: string) =>
        command === "history.list" ? { activities, hasMore: false } : { clients: [] },
    } as unknown as CoreClient;
    const store = new ActivityStore(client);
    stores.push(store);
    await store.start();
    const [s] = store.getSnapshot().sessions;
    expect(s?.changes.map((c) => [c.id, c.at])).toEqual([
      ["act_3", "2026-11-13T21:45:00Z"],
      ["act_2", "2026-11-13T21:50:00Z"],
      ["act_1", "2026-11-13T21:40:00Z"],
    ]);
  });
});

describe("who undid what, and twins (board R13-2 A)", () => {
  const change = (id: string, extra: object = {}) => ({
    id,
    batchId: "bat_1",
    clientId: "cli_1",
    clientName: "Claude Code",
    clientKind: "agent",
    command: "items.trash",
    summary: "Moved 2 items to the Trash",
    at: "2026-11-13T21:40:00Z",
    ...extra,
  });
  async function read(activities: object[], clients: object[] = []) {
    const client = {
      subscribe: () => () => {},
      onReconnect: () => () => {},
      call: async (command: string) =>
        command === "history.list" ? { activities, hasMore: false } : { clients },
    } as unknown as CoreClient;
    const store = new ActivityStore(client);
    stores.push(store);
    await store.start();
    return store.getSnapshot().sessions;
  }
  const UNDONE = { undoneBy: "act_9", undoneAt: "2026-11-13T21:50:00Z" };

  it("an undone change says who undid it and when, by the stamp the core kept", async () => {
    const [s] = await read([
      change("act_4", { ...UNDONE, undoneByClient: { clientId: "cli_0", clientKind: "app" } }),
      change("act_3", {
        ...UNDONE,
        undoneByClient: { clientId: "cli_2", clientName: "Cursor", clientKind: "agent" },
      }),
      // A stamp with no name or kind: another client, named as the page names one without.
      change("act_2", { ...UNDONE, undoneByClient: { clientId: "cli_3" } }),
      // Written before contract 0.16.0: no stamp and no time; the undoer is not in the page.
      change("act_1", { undoneBy: "act_9" }),
      // A time without a stamp: the built words, and no time with them.
      change("act_0", UNDONE),
    ]);
    expect(
      s?.changes.map((c) => [c.id, c.undone, c.undoneByName ?? null, c.undoneAt ?? null]),
    ).toEqual([
      ["act_4", "you", null, "2026-11-13T21:50:00Z"],
      ["act_3", "app", "Cursor", "2026-11-13T21:50:00Z"],
      ["act_2", "app", "", "2026-11-13T21:50:00Z"],
      ["act_1", "you", null, null],
      ["act_0", "you", null, null],
    ]);
  });

  it("an app's undo carries what it reversed; one written before 0.16.0 carries nothing", async () => {
    const [s] = await read([
      change("act_3", {
        command: "history.undo",
        summary: "Undid 1 activity.",
        undoes: "act_1",
        undoesCommand: "items.trash",
        undoesSummary: "Moved 2 items to the Trash",
      }),
      change("act_2", { command: "history.undo", summary: "Undid 1 activity." }),
      change("act_1"),
    ]);
    expect(s?.changes.map((c) => c.undid ?? null)).toEqual([
      { command: "items.trash", summary: "Moved 2 items to the Trash" },
      {},
      null,
    ]);
  });

  it("a session's header carries its app's pairing time only while its name is shared", async () => {
    const app = (id: string, nameShared?: boolean) => ({
      id,
      name: "Claude Code",
      kind: "agent",
      state: "active",
      createdAt: `2026-11-1${id.slice(-1)}T09:00:00Z`,
      ...(nameShared === undefined ? {} : { nameShared }),
    });
    const sessions = await read(
      [
        change("act_3", { batchId: "bat_3", clientId: "cli_3" }),
        change("act_2", { batchId: "bat_2", clientId: "cli_2" }),
        change("act_1", { batchId: "bat_1", clientId: "cli_1" }),
      ],
      [app("cli_1", true), app("cli_2", true), app("cli_3")],
    );
    expect(sessions.map((s) => [s.batchId, s.pairedAt ?? null])).toEqual([
      ["bat_3", null],
      ["bat_2", "2026-11-12T09:00:00Z"],
      ["bat_1", "2026-11-11T09:00:00Z"],
    ]);
  });
});

describe("pictures an app described", () => {
  const shown = (store: ActivityStore) =>
    store.getSnapshot().sessions.map((s) => s.changes.map((c) => c.summary));

  /** The app looks at a sheet and describes what is on it, over and over; answers what it described. */
  async function run(who: CoreClient, batchId: BatchID, sheets: number, on: number) {
    const { rows } = await who.call(
      "items.query",
      { filter: { description: "wanted" }, limit: sheets * on },
      { batchId },
    );
    const ids = rows.map((r) => r[0]);
    expect(ids).toHaveLength(sheets * on);
    for (let i = 0; i < sheets; i++) {
      const part = ids.slice(i * on, (i + 1) * on);
      await who.call("items.sheet", { ids: part }, { batchId });
      const descriptions = part.map((id) => ({ id, words: "A lamp" }));
      await who.call("descriptions.write", { descriptions }, { batchId });
    }
    return ids;
  }

  it("are one line however many sheets it took, and one Undo takes back no more", async () => {
    const { app, store, agent, create } = setup(undefined, undefined, 40);
    const claude = agent("Claude Desktop");
    const { batchId } = await create(claude, "Posters");
    const ids = await run(claude, batchId, 3, 4);
    await store.start();
    expect(shown(store)[0]).toEqual([
      "Described 12 pictures",
      "Looked at 12 items on 3 contact sheets",
      "Searched the library",
      "Created collection Posters",
    ]);
    const line = () => store.getSnapshot().sessions[0]?.changes[0];
    expect(line()?.run).toHaveLength(3);
    const described = async () =>
      (await app.call("items.query", { filter: { description: "written" } })).total;
    // The person's own words on one of them stand in no undo's way, and stay.
    await app.call("descriptions.write", {
      descriptions: [{ id: ids[0] as ItemID, words: "Mine" }],
    });
    const back = await store.undo({ kind: "activity", id: line()?.id as ActivityID });
    expect(line()?.undone).toBe("you");
    expect(await described()).toBe(1);
    expect((await app.call("collections.list", {})).collections.map((c) => c.name)).toContain(
      "Posters",
    );
    await app.call("history.undo", { target: back as UndoTarget });
    await vi.waitFor(() => expect(line()?.undone).toBeUndefined());
    expect(await described()).toBe(12);
  });

  it("say so when it took descriptions away, and how many of each", async () => {
    const { app, store, agent, create } = setup(undefined, undefined, 40);
    const writer = agent("Writer");
    const ids = await run(writer, (await create(writer, "Posters")).batchId, 1, 8);
    const other = agent("Other");
    const { batchId } = await create(other, "Prints");
    const take = (from: number, to: number, words: string | null) =>
      other.call(
        "descriptions.write",
        { replace: true, descriptions: ids.slice(from, to).map((id) => ({ id, words })) },
        { batchId },
      );
    await take(0, 3, null);
    await take(3, 6, null);
    await store.start();
    expect(shown(store)[0]?.[0]).toBe("Removed the description of 6 pictures");
    await take(6, 8, "A door");
    await vi.waitFor(() =>
      expect(shown(store)[0]?.[0]).toBe("Described 2 pictures, and removed the description of 6"),
    );
    const id = store.getSnapshot().sessions[0]?.changes[0]?.id as ActivityID;
    await store.undo({ kind: "activity", id });
    const { items } = await app.call("items.get", { ids });
    expect(items.map((i) => i.description?.words)).toEqual(ids.map(() => "A lamp"));
  });

  it("go back but for the part that names a picture deleted forever since", async () => {
    const { app, store, agent, create } = setup(undefined, undefined, 40);
    const claude = agent("Claude Desktop");
    const ids = await run(claude, (await create(claude, "Posters")).batchId, 3, 4);
    // On the second of the three sheets.
    const gone = [ids[5] as ItemID];
    await app.call("items.trash", { ids: gone });
    await app.call("items.deleteForever", { ids: gone });
    await store.start();
    const line = () => store.getSnapshot().sessions[0]?.changes[0];
    expect(line()?.run).toHaveLength(3);
    await store.undo({ kind: "activity", id: line()?.id as ActivityID });
    const { total } = await app.call("items.query", { filter: { description: "written" } });
    expect(total).toBe(3);
    // Nothing is left of it that can be undone.
    expect(line()).toMatchObject({ undone: "you" });
  });

  it("are counted to the first of them, however far down it is", async () => {
    const { store, agent, create } = setup(10, undefined, 80);
    const claude = agent("Claude Desktop");
    await run(claude, (await create(claude, "Posters")).batchId, 30, 1);
    await store.start();
    expect(shown(store)[0]?.[0]).toBe("Described 30 pictures");
  });
});

describe("folders that were brought in", () => {
  /** However busy the machine is: what is waited for always comes. */
  const SOON = { timeout: 10_000 };
  /** `who` brings `n` files in; answers the batch once all of them are there. */
  async function bringIn(lib: MockLibrary, who: CoreClient, n: number): Promise<BatchID> {
    const files = Array.from({ length: n }, (_, i) => ({ path: `Trip ${n}/${i}.jpg` }));
    const root = lib.give(files);
    const { move } = await who.call("moves.look", { paths: [`${root}/Trip ${n}`] });
    const now = async () =>
      (await who.call("moves.list", {})).moves.find((m) => m.id === move.id)?.state;
    await vi.waitFor(async () => expect(await now()).toBe("ready"), SOON);
    await who.call("moves.start", { id: move.id });
    await vi.waitFor(async () => expect(await now()).toBe("ended"), SOON);
    return move.batchId;
  }
  const shown = (store: ActivityStore) =>
    store.getSnapshot().sessions.map((s) => [s.clientKind, ...s.changes.map((c) => c.summary)]);

  it("are one change, whoever brought them, that is undone whole", async () => {
    const { lib, app, store, agent, create } = setup();
    await create(agent("Claude Desktop"), "Posters");
    await bringIn(lib, agent("squurl", "cli"), 250);
    const mine = await bringIn(lib, app, 1240);
    await store.start();
    expect(shown(store)).toEqual([
      ["app", "Brought in 1,240 items"],
      ["cli", "Brought in 250 items"],
      ["agent", "Created collection Posters"],
    ]);
    // The person is no app to filter by.
    expect(store.getSnapshot().apps.map((a) => a.name)).toEqual(["Claude Desktop", "squurl"]);
    const change = store.getSnapshot().sessions[0]?.changes[0];
    expect(change?.whole?.parts).toHaveLength(13);
    expect(change?.whole?.batchId).toBe(mine);
    await store.undo({ kind: "batch", id: mine });
    const after = store.getSnapshot().sessions;
    expect(after).toHaveLength(3);
    expect(after[0]?.changes).toMatchObject([{ undone: "you", summary: "Brought in 1,240 items" }]);
  });

  it("have the number of all of it on the first page, however few of its parts that holds", async () => {
    const { lib, store, agent, create, app } = setup(2);
    const claude = agent("Claude Desktop");
    await create(claude, "Before");
    await bringIn(lib, agent("squurl", "cli"), 530);
    await store.start();
    expect(shown(store)[0]).toEqual(["cli", "Brought in 530 items"]);
    while (store.getSnapshot().hasMore) await store.loadMore();
    expect(shown(store).slice(1)).toEqual([["agent", "Created collection Before"]]);
    // And one that comes in while the list is open.
    await bringIn(lib, app, 330);
    await vi.waitFor(() => expect(shown(store)[0]).toEqual(["app", "Brought in 330 items"]), SOON);
    expect(shown(store)).toHaveLength(3);
  });

  it("are one change as well where a tool took them back", async () => {
    const { lib, store, agent } = setup(2);
    const cli = agent("squurl", "cli");
    const batch = await bringIn(lib, cli, 340);
    await store.start();
    await cli.call("history.undo", { target: { kind: "batch", id: batch } });
    await vi.waitFor(
      () =>
        expect(shown(store)).toEqual([
          ["cli", "Undid: Brought in 340 items"],
          ["cli", "Brought in 340 items"],
        ]),
      SOON,
    );
    expect(store.getSnapshot().sessions[1]?.changes[0]).toMatchObject({
      undone: "app",
      undoneByName: "squurl",
    });
  });

  it("say when only a part of it is undone", async () => {
    const { lib, app, store } = setup();
    const batch = await bringIn(lib, app, 150);
    const { activities } = await app.call("history.list", { batchId: batch });
    expect(activities).toHaveLength(2);
    await app.call("history.undo", {
      target: { kind: "activity", id: activities[0]?.id as ActivityID },
    });
    await store.start();
    const change = store.getSnapshot().sessions[0]?.changes[0];
    expect(change).toMatchObject({ summary: "Brought in 150 items", partlyUndone: true });
    expect(change?.undone).toBeUndefined();
    await store.undo({ kind: "batch", id: batch });
    expect(store.getSnapshot().sessions[0]?.changes[0]).toMatchObject({ undone: "you" });
  });
});
