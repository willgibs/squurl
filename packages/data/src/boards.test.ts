import { BOARD_PREVIEW_MAX } from "@squurl/api/limits";
import type { Board, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import { BOARD_COVER_MOST, BOARDS_GAP_MS, BoardsStore, ItemRecords } from "./index.ts";
import type { Clock } from "./reading.ts";

/** The app's client and another one of the same library, with the clock in the test's hands. */
async function setup() {
  const lib = new MockLibrary({ items: 40, seed: 1, agentAccess: true });
  const connection = lib.connect({ kind: "app" });
  const real = createCoreClient(inProcessTransport(connection));
  const other = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  const items = (await other.call("items.query", {})).rows.map((r) => r[0]);
  const make = async (name: string, from: number, count: number) =>
    (await other.call("boards.create", { name, itemIds: items.slice(from, from + count) })).board;
  const asked: { command: string; input: unknown }[] = [];
  let before: ((command: string) => Promise<void> | void) | null = null;
  const client: CoreClient = {
    ...real,
    subscribe: (h) => real.subscribe(h),
    onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    call: (async (command: string, input: unknown) => {
      asked.push({ command, input });
      await before?.(command);
      return (real.call as (c: string, i: unknown) => Promise<unknown>)(command, input);
    }) as CoreClient["call"],
  };
  let now = 10_000;
  const timers: { at: number; fn: () => void }[] = [];
  const clock: Clock = {
    now: () => now,
    after(ms, fn) {
      const t = { at: now + ms, fn };
      timers.push(t);
      return () => void timers.splice(timers.indexOf(t), timers.includes(t) ? 1 : 0);
    },
  };
  const settled = () => new Promise((r) => setTimeout(r, 5));
  const pass = async (ms: number) => {
    now += ms;
    for (const t of timers.splice(0)) (t.at <= now ? t.fn : () => timers.push(t))();
    await settled();
  };
  const store = new BoardsStore(client, clock);
  const names = () => store.getSnapshot().boards.map((b) => b.name);
  const reads = () => asked.filter((a) => a.command === "boards.list").length;
  const hold = (fn: typeof before) => {
    before = fn;
  };
  return { lib, client, other, items, make, asked, store, names, reads, pass, settled, hold };
}

it("puts as many things on a cover as the core does", () => {
  expect(BOARD_COVER_MOST).toBe(BOARD_PREVIEW_MAX);
});

describe("the list of boards", () => {
  it("has each board with its cover's things, the last changed first, and those in the Trash apart", async () => {
    const { store, other, make, names } = await setup();
    await make("One", 0, 3);
    const two = await make("Two", 3, 5);
    await make("Three", 8, 1);
    await other.call("boards.trash", { ids: [two.id] });
    expect(store.getSnapshot().status).toBe("loading");
    await store.start();
    expect(names()).toEqual(["Three", "One"]);
    expect(store.getSnapshot().trashed.map((b) => b.name)).toEqual(["Two"]);
    const one = store.getSnapshot().boards[1] as Board;
    expect(one.preview).toHaveLength(3);
    for (const n of one.preview ?? [])
      expect(store.getSnapshot().items.has(n.item?.itemId as ItemID)).toBe(true);
  });

  it("follows a change by another client at once, and reads the cover again soon after", async () => {
    const { store, other, make, items, names, reads, pass, settled } = await setup();
    const one = await make("One", 0, 3);
    await make("Two", 3, 2);
    await store.start();
    const before = reads();
    await other.call("boards.update", { id: one.id, name: "Renamed" });
    await other.call("boards.addItems", { id: one.id, itemIds: items.slice(10, 14) });
    await settled();
    expect(names()).toEqual(["Renamed", "Two"]);
    expect(store.getSnapshot().boards[0]).toMatchObject({ nodeCount: 7 });
    expect(reads()).toBe(before);
    await pass(BOARDS_GAP_MS);
    // One reading (the boards, and those in the Trash) for everything that came.
    expect(reads()).toBe(before + 2);
    expect(store.getSnapshot().boards[0]?.preview).toHaveLength(7);
  });

  it("lets a board made elsewhere come with its cover, not before it", async () => {
    const { store, make, names, pass, settled } = await setup();
    await store.start();
    await make("Made by an agent", 0, 4);
    await settled();
    expect(names()).toEqual([]);
    await pass(BOARDS_GAP_MS);
    expect(names()).toEqual(["Made by an agent"]);
    expect(store.getSnapshot().boards[0]?.preview).toHaveLength(4);
  });

  it("shows a board made here at once, with the cover its maker's answer has", async () => {
    const { store, client, items, names } = await setup();
    await store.start();
    const made = await client.call("boards.create", { itemIds: items.slice(0, 4) });
    store.made(made.board, made.nodes, made.items);
    expect(names()).toEqual(["Untitled"]);
    expect(store.getSnapshot().boards[0]?.preview).toHaveLength(4);
    expect(store.getSnapshot().items.size).toBe(4);
  });

  it("reads nothing while it is out of sight, and once when it shows again", async () => {
    const { store, other, make, items, reads, pass } = await setup();
    const one = await make("One", 0, 3);
    await store.start();
    const release = store.hold();
    const before = reads();
    for (const x of [100, 200, 300]) {
      const { nodes } = await other.call("boards.get", { id: one.id });
      const id = nodes[0]?.id as (typeof nodes)[number]["id"];
      await other.call("boards.applyOps", { id: one.id, ops: [{ op: "set", id, set: { x } }] });
      await pass(BOARDS_GAP_MS);
    }
    await other.call("boards.addItems", { id: one.id, itemIds: items.slice(20, 21) });
    await pass(BOARDS_GAP_MS);
    expect(reads()).toBe(before);
    release();
    release();
    await pass(0);
    expect(reads()).toBe(before + 2);
    expect(store.getSnapshot().boards[0]?.preview).toHaveLength(4);
  });

  it("shows a change before the core has answered, and takes it back when it is refused", async () => {
    const { store, make, names } = await setup();
    const one = await make("One", 0, 3);
    await store.start();
    let answer: (ok: boolean) => void = () => {};
    const run = () =>
      new Promise<void>((resolve, reject) => {
        answer = (ok) => (ok ? resolve() : reject(new Error("no")));
      });
    const refused = store.change(one.id, (b) => ({ ...b, name: "Typed" }), run);
    expect(names()).toEqual(["Typed"]);
    answer(false);
    await expect(refused).rejects.toThrow("no");
    expect(names()).toEqual(["One"]);
  });

  it("moves a board to the Trash and back, and drops one that is gone, even if a reading is late", async () => {
    const { store, other, make, names, pass, settled, hold } = await setup();
    const one = await make("One", 0, 3);
    await make("Two", 3, 3);
    await store.start();
    await other.call("boards.trash", { ids: [one.id] });
    await settled();
    expect(names()).toEqual(["Two"]);
    expect(store.getSnapshot().trashed.map((b) => b.id)).toEqual([one.id]);
    // The list was read just before the deletion, and answers after it.
    let release: () => void = () => {};
    hold((c) => (c === "boards.list" ? new Promise<void>((r) => (release = r)) : undefined));
    void store.load();
    hold(null);
    await other.call("boards.deleteForever", { ids: [one.id] });
    await settled();
    expect(store.getSnapshot().trashed).toEqual([]);
    release();
    await pass(0);
    expect(store.getSnapshot().trashed).toEqual([]);
  });

  it("says so when it cannot be read, keeps what it had, and reads again when asked", async () => {
    const { lib, store, make, names } = await setup();
    lib.locked = true;
    await store.start();
    expect(store.getSnapshot().status).toBe("error");
    lib.locked = false;
    await make("One", 0, 1);
    await store.load();
    expect(store.getSnapshot()).toMatchObject({ status: "ready", error: null });
    expect(names()).toEqual(["One"]);
    lib.locked = true;
    await store.load();
    expect(names()).toEqual(["One"]);
  });
});

describe("items' records by id", () => {
  it("asks once for everything wanted in one turn, and never twice", async () => {
    const { client, items, asked } = await setup();
    const records = new ItemRecords(client);
    const heard: number[] = [];
    records.subscribe((ids) => heard.push(ids.size));
    const [a, b, c] = items as [ItemID, ItemID, ItemID];
    await Promise.all([records.want([a, b]), records.want([b, c])]);
    await records.want([a, c]);
    expect(asked.filter((x) => x.command === "items.get")).toHaveLength(1);
    expect(heard).toEqual([3]);
    expect(records.get(a)?.id).toBe(a);
  });

  it("reads a wanted one again when it changes, and forgets one that is gone", async () => {
    const { client, other, items } = await setup();
    let changed: (c: { itemIds: readonly ItemID[]; truncated: boolean }) => void = () => {};
    const records = new ItemRecords(client, {
      onItemsChanged: (fn) => {
        changed = fn as typeof changed;
        return () => {};
      },
    });
    const [a, b] = items as [ItemID, ItemID];
    await records.want([a, b]);
    const again = new Promise((r) => records.subscribe(r));
    await other.call("items.trash", { ids: [a] });
    changed({ itemIds: [a], truncated: false });
    await again;
    expect(records.get(a)?.trashedAt).toBeDefined();
    const gone = new Promise((r) => records.subscribe(r));
    await other.call("items.deleteForever", { ids: [a] });
    changed({ itemIds: [a], truncated: false });
    await gone;
    expect(records.get(a)).toBeUndefined();
    expect(records.get(b)).toBeDefined();
  });

  it("keeps what was asked for last when an earlier answer comes after it", async () => {
    const { client, other, items } = await setup();
    const [a] = items as [ItemID];
    let changed: (c: { itemIds: readonly ItemID[]; truncated: boolean }) => void = () => {};
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    let reads = 0;
    const call: typeof client.call = async (...args) => {
      const isFirst = args[0] === "items.get" && ++reads === 1;
      const answer = await client.call(...args);
      if (isFirst) await held;
      return answer;
    };
    const records = new ItemRecords(Object.assign(Object.create(client), { call }), {
      onItemsChanged: (fn) => {
        changed = fn as typeof changed;
        return () => {};
      },
    });
    const first = records.want([a]);
    await vi.waitFor(() => expect(reads).toBe(1));
    await other.call("items.trash", { ids: [a] });
    const second = new Promise((r) => records.subscribe(r));
    changed({ itemIds: [a], truncated: false });
    await second;
    expect(records.get(a)?.trashedAt).toBeDefined();
    release();
    await first;
    expect(records.get(a)?.trashedAt).toBeDefined();
  });
});
