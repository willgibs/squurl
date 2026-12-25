import type { BatchID, CollectionID, Event, ItemID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import { type AgentClock, AgentWatch, CollectionMarks, WORKING_MS } from "./index.ts";

/** A clock that moves only when told to, firing what falls due. */
function manualClock(): AgentClock & { advance(ms: number): void } {
  let t = 1_000_000;
  let n = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout: (fn, ms) => {
      timers.set(++n, { at: t + ms, fn });
      return n;
    },
    clearTimeout: (h) => void timers.delete(h as number),
    advance(ms) {
      t += ms;
      for (const [id, x] of [...timers].sort((a, b) => a[1].at - b[1].at)) {
        if (x.at > t) continue;
        timers.delete(id);
        x.fn();
      }
    },
  };
}

async function setup() {
  const lib = new MockLibrary({ items: 30, seed: 1, agentAccess: true });
  const own = createCoreClient(inProcessTransport(lib.connect()));
  const clock = manualClock();
  const watch = new AgentWatch(own, { clock });
  watch.start();
  const marks = new CollectionMarks(own, watch);
  marks.start();
  const agent = (name: string): CoreClient =>
    createCoreClient(
      inProcessTransport(lib.connect({ kind: "agent", name, scopes: ["read", "add", "organize"] })),
    );
  const items = (await own.call("items.query", {})).rows.map((r) => r[0]) as ItemID[];
  const made = await own.call("collections.create", { name: "Picks" });
  const picks = made.collection.id as CollectionID;
  const mark = () => marks.getSnapshot().marks.get(picks);
  return { lib, own, clock, watch, marks, agent, items, picks, mark };
}

describe("CollectionMarks", () => {
  it("is Ember while the app works, neutral after, and gone once opened", async () => {
    const { clock, marks, agent, items, picks, mark } = await setup();
    const claude = agent("Claude Desktop");
    await claude.call("collections.addItems", { id: picks, itemIds: items.slice(0, 3) });
    expect(mark()).toEqual({ working: true, clientName: "Claude Desktop" });
    clock.advance(WORKING_MS);
    expect(mark()).toEqual({ working: false, clientName: "Claude Desktop" });
    marks.open(picks);
    expect(mark()).toBeUndefined();
    // Opened, it tells what was added.
    expect(marks.lineFor(picks)).toMatchObject({ clientName: "Claude Desktop", items: 3 });
    // Left, the line goes and no dot comes back.
    marks.open(null);
    expect(marks.lineFor(picks)).toBeNull();
    expect(mark()).toBeUndefined();
  });

  it("keeps nothing for a new window (after a restart)", async () => {
    const { own, watch, agent, items, picks } = await setup();
    await agent("Claude Desktop").call("collections.addItems", {
      id: picks,
      itemIds: items.slice(0, 2),
    });
    const fresh = new CollectionMarks(own, watch);
    fresh.start();
    expect(fresh.getSnapshot().marks.size).toBe(0);
    expect(fresh.lineFor(picks)).toBeNull();
  });

  it("is as if it had listened when it is given what came before it", async () => {
    const { own, clock, marks, agent, items, picks } = await setup();
    const before: Event[] = [];
    own.subscribe((e) => before.push(e));
    const claude = agent("Claude Desktop");
    await claude.call("collections.addItems", { id: picks, itemIds: items.slice(0, 3) });
    const late = () => {
      const watch = new AgentWatch(own, { clock });
      const made = new CollectionMarks(own, watch);
      watch.start(before);
      made.start(before);
      return { watch, made };
    };
    const working = late();
    expect(working.watch.getSnapshot().working.map((w) => w.name)).toEqual(["Claude Desktop"]);
    expect(working.made.getSnapshot()).toEqual(marks.getSnapshot());
    expect(working.made.lineFor(picks)).toEqual(marks.lineFor(picks));
    // An app that has left by then leaves a neutral dot.
    const [change] = before.filter((e) => e.event === "agent.activity");
    if (change?.event !== "agent.activity") throw new Error("the change was not told");
    before.push({
      event: "client.presence",
      clientId: change.clientId,
      connected: false,
    } as Event);
    const gone = late();
    expect(gone.watch.getSnapshot().working).toEqual([]);
    expect(gone.made.getSnapshot().marks.get(picks)?.working).toBe(false);
  });

  it("sums one session's additions and names the newest session only", async () => {
    const { clock, marks, agent, items, picks } = await setup();
    const claude = agent("Claude Desktop");
    const first = await claude.call("collections.addItems", {
      id: picks,
      itemIds: items.slice(0, 4),
    });
    expect(first.activityId).toBeTruthy();
    clock.advance(60_000);
    // A new session: two calls in one batch.
    const a = await claude.call("collections.addItems", { id: picks, itemIds: items.slice(4, 9) });
    const batchId = (await claude.call("history.list", {})).activities.find(
      (x) => x.id === a.activityId,
    )?.batchId as BatchID;
    const b = await claude.call(
      "collections.addItems",
      { id: picks, itemIds: items.slice(9, 16) },
      { batchId },
    );
    // Items already there count for nothing.
    await claude.call(
      "collections.addItems",
      { id: picks, itemIds: items.slice(0, 2) },
      { batchId },
    );
    marks.open(picks);
    const line = marks.lineFor(picks);
    expect(line?.items).toBe(12);
    expect(line?.activityIds).toEqual([a.activityId, b.activityId]);
    // The session the events named is what "Show Only These" filters by.
    expect(line?.batchId).toBe(batchId);
  });

  it("has no batch to filter by when the events named none", () => {
    let send: (e: Event) => void = () => {};
    const client = {
      subscribe: (fn: (e: Event) => void) => {
        send = fn;
        return () => {};
      },
    } as unknown as CoreClient;
    const watch = new AgentWatch(client, { clock: manualClock() });
    const marks = new CollectionMarks(client, watch);
    marks.start();
    const id = "c1" as CollectionID;
    const activity = (over: object): Event =>
      ({
        event: "agent.activity",
        clientId: "k1",
        clientName: "Claude Desktop",
        clientKind: "agent",
        command: "collections.addItems",
        activityId: "a1",
        touched: { items: 2, collectionIds: [id], tagIds: [] },
        at: "2026-12-08T00:00:00Z",
        ...over,
      }) as unknown as Event;
    send(activity({}));
    marks.open(id);
    expect(marks.lineFor(id)?.items).toBe(2);
    expect(marks.lineFor(id)).not.toHaveProperty("batchId");
    send(activity({ activityId: "a2", batchId: "b1" }));
    expect(marks.lineFor(id)?.batchId).toBe("b1");
  });

  it("names the app whose addition is newest when several changed it", async () => {
    const { marks, agent, items, picks, mark } = await setup();
    await agent("Claude Desktop").call("collections.addItems", {
      id: picks,
      itemIds: items.slice(0, 3),
    });
    await agent("Cursor").call("collections.addItems", { id: picks, itemIds: items.slice(3, 5) });
    expect(mark()?.working).toBe(true);
    marks.open(picks);
    expect(marks.lineFor(picks)).toMatchObject({ clientName: "Cursor", items: 2 });
  });

  it("gives a dot and no line for a change that added nothing", async () => {
    const { clock, marks, agent, picks, mark } = await setup();
    await agent("Claude Desktop").call("collections.update", {
      id: picks,
      name: "Best picks",
    });
    clock.advance(WORKING_MS);
    expect(mark()).toEqual({ working: false, clientName: "Claude Desktop" });
    marks.open(picks);
    expect(marks.lineFor(picks)).toBeNull();
  });

  it("is Ember whichever of the two hears an event first", async () => {
    const lib = new MockLibrary({ items: 30, seed: 1, agentAccess: true });
    const own = createCoreClient(inProcessTransport(lib.connect()));
    const clock = manualClock();
    const watch = new AgentWatch(own, { clock });
    const marks = new CollectionMarks(own, watch);
    marks.start();
    watch.start();
    const claude = createCoreClient(
      inProcessTransport(
        lib.connect({ kind: "agent", name: "Claude Desktop", scopes: ["organize"] }),
      ),
    );
    const made = await claude.call("collections.create", { name: "Picks" });
    const id = made.collection.id as CollectionID;
    expect(marks.getSnapshot().marks.get(id)).toEqual({
      working: true,
      clientName: "Claude Desktop",
    });
    clock.advance(WORKING_MS);
    expect(marks.getSnapshot().marks.get(id)?.working).toBe(false);
  });

  it("marks nothing for a read or for the window's own change", async () => {
    const { own, marks, agent, items, picks } = await setup();
    await agent("Claude Desktop").call("items.query", { filter: { collectionIds: [picks] } });
    await own.call("collections.addItems", { id: picks, itemIds: items.slice(0, 3) });
    expect(marks.getSnapshot().marks.size).toBe(0);
  });

  it("takes only an agent's or the command line's change, never a read or another kind", () => {
    let send: (e: Event) => void = () => {};
    const subscribe = (fn: (e: Event) => void) => {
      send = fn;
      return () => {};
    };
    const client = { subscribe } as unknown as CoreClient;
    const clock = manualClock();
    const watch = new AgentWatch(client, { clock });
    const marks = new CollectionMarks(client, watch);
    marks.start();
    const id = "c1" as CollectionID;
    const activity = (over: object): Event =>
      ({
        event: "agent.activity",
        clientId: "k1",
        clientName: "Claude Desktop",
        clientKind: "agent",
        command: "collections.addItems",
        activityId: "a1",
        touched: { items: 2, collectionIds: [id], tagIds: [] },
        at: "2026-12-08T00:00:00Z",
        ...over,
      }) as unknown as Event;
    // A read the library records: an activity, but nothing touched.
    send(activity({ command: "items.query", touched: undefined }));
    send(activity({ clientKind: "app", activityId: "a2" }));
    send(activity({ activityId: "a3", touched: { items: 2, collectionIds: [], tagIds: [] } }));
    expect(marks.getSnapshot().marks.size).toBe(0);
    send(activity({ clientKind: "cli", activityId: "a4" }));
    expect(marks.getSnapshot().marks.get(id)?.clientName).toBe("Claude Desktop");
  });

  it("marks a collection the app created, and counts an items.add into it", async () => {
    const { clock, marks, agent } = await setup();
    const claude = agent("Claude Desktop");
    const made = await claude.call("collections.create", { name: "Brutalist type" });
    const id = made.collection.id as CollectionID;
    expect(marks.getSnapshot().marks.get(id)?.working).toBe(true);
    await claude.call("items.add", {
      inputs: [{ kind: "note", text: "one" }],
      collectionId: id,
    });
    clock.advance(WORKING_MS);
    expect(marks.getSnapshot().marks.get(id)?.working).toBe(false);
    marks.open(id);
    expect(marks.lineFor(id)?.items).toBe(1);
  });
});
