import type { BatchID, ClientID, Event } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import { AGENT_ROWS, AGENT_WORKING_MS, type AgentClock, AgentWatch } from "./index.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A clock that moves only when told to, firing what falls due. */
function manualClock(): AgentClock & { advance(ms: number): void; pending(): number } {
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
    pending: () => timers.size,
  };
}

function setup() {
  const lib = new MockLibrary({ items: 3, seed: 1, agentAccess: true });
  const app = createCoreClient(inProcessTransport(lib.connect()));
  const clock = manualClock();
  const watch = new AgentWatch(app, { clock });
  watch.start();
  const agent = (name: string) => {
    const conn = lib.connect({ kind: "agent", name, scopes: ["read", "add", "organize"] });
    return { conn, client: createCoreClient(inProcessTransport(conn)) as CoreClient };
  };
  return { lib, app, clock, watch, agent };
}

/** A client that only replays the events a test sends. */
function eventsOnly() {
  let send: (e: Event) => void = () => {};
  const client = {
    subscribe: (fn: (e: Event) => void) => {
      send = fn;
      return () => {};
    },
  } as unknown as CoreClient;
  const clock = manualClock();
  const watch = new AgentWatch(client, { clock });
  watch.start();
  let n = 0;
  const act = (command: string, batch?: string, clientId = "cli_a") =>
    send({
      event: "agent.activity",
      at: new Date(0).toISOString(),
      clientId: clientId as ClientID,
      clientName: "Claude Desktop",
      clientKind: "agent",
      command,
      ...(batch
        ? { activityId: `act_${++n}` as never, batchId: batch as BatchID }
        : ({} as Record<string, never>)),
    } as Event);
  return { watch, clock, act, send: (e: Event) => send(e) };
}

describe("AgentWatch", () => {
  it("counts an app as working until two seconds after its last command", async () => {
    const { watch, clock, agent } = setup();
    const claude = agent("Claude Desktop");
    expect(watch.getSnapshot().working).toEqual([]);
    await claude.client.call("tags.list", {});
    await tick();
    expect(watch.getSnapshot().working).toMatchObject([
      { name: "Claude Desktop", command: "tags.list" },
    ]);
    clock.advance(AGENT_WORKING_MS - 1);
    expect(watch.getSnapshot().working).toHaveLength(1);
    // Another command keeps it working: two seconds from this one.
    await claude.client.call("items.query", {});
    await tick();
    clock.advance(AGENT_WORKING_MS - 1);
    expect(watch.getSnapshot().working).toMatchObject([{ command: "items.query" }]);
    clock.advance(1);
    expect(watch.getSnapshot().working).toEqual([]);
    expect(clock.pending()).toBe(0);
  });

  it("stops at once when the app disconnects, and every app when agents are paused", async () => {
    const { watch, agent } = setup();
    const a = agent("Claude Desktop");
    const b = agent("Cursor");
    await a.client.call("tags.list", {});
    await b.client.call("tags.list", {});
    await tick();
    expect(watch.getSnapshot().working.map((w) => w.name)).toEqual(["Claude Desktop", "Cursor"]);
    a.conn.close();
    await tick();
    expect(watch.getSnapshot().working.map((w) => w.name)).toEqual(["Cursor"]);
    watch.stopAll();
    expect(watch.getSnapshot().working).toEqual([]);
  });

  it("makes one row per batch, newest first, five at most", () => {
    const { watch, act } = eventsOnly();
    act("collections.create", "b1");
    act("tags.add", "b2");
    act("collections.addItems", "b1");
    const rows = watch.getSnapshot().rows;
    expect(rows.map((r) => [r.batchId, r.command, r.activityId])).toEqual([
      ["b1", "collections.addItems", "act_3"],
      ["b2", "tags.add", "act_2"],
    ]);
    for (const b of ["b3", "b4", "b5", "b6"]) act("items.trash", b);
    expect(watch.getSnapshot().rows.map((r) => r.batchId)).toEqual(["b6", "b5", "b4", "b3", "b1"]);
    expect(watch.getSnapshot().rows).toHaveLength(AGENT_ROWS);
  });

  it("a read makes the app work but adds no row unless the core put it in words", () => {
    const { watch, act, send } = eventsOnly();
    act("items.query");
    expect(watch.getSnapshot().working).toHaveLength(1);
    expect(watch.getSnapshot().rows).toEqual([]);
    send({
      event: "agent.activity",
      at: new Date(0).toISOString(),
      clientId: "cli_a" as ClientID,
      clientName: "Cursor",
      clientKind: "agent",
      command: "items.query",
      summary: "Searched",
    });
    expect(watch.getSnapshot().rows).toMatchObject([
      { command: "items.query", summary: "Searched" },
    ]);
    expect(watch.getSnapshot().rows[0]?.activityId).toBeUndefined();
  });

  it("takes rows and batches from the mock core's own events", async () => {
    const { watch, agent } = setup();
    const claude = agent("Claude Desktop");
    const made = await claude.client.call("collections.create", { name: "Picks" });
    await claude.client.call("items.query", {});
    await tick();
    const rows = watch.getSnapshot().rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ command: "collections.create", clientName: "Claude Desktop" });
    expect(rows[0]?.activityId).toBeTruthy();
    expect(made.collection.name).toBe("Picks");
  });
});
