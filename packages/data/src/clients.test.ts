import type { ClientID, Scope } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentWatch,
  boardsOf,
  ClientsStore,
  isAgentClient,
  levelOf,
  scopesFor,
  setupText,
  WORKING_MS,
} from "./index.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * The app's client on a mock library, with calls counted and, per command, held until released
 * or made to fail.
 */
function setup(options: { agentAccess?: boolean } = {}) {
  const lib = new MockLibrary({ items: 0, seed: 1, agentAccess: options.agentAccess ?? true });
  const real = createCoreClient(inProcessTransport(lib.connect()), { validate: true });
  const counts = new Map<string, number>();
  const failing = new Set<string>();
  const held = new Map<string, (() => void)[]>();
  let holding = new Set<string>();
  const client: CoreClient = {
    subscribe: real.subscribe,
    onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    call: (async (command: string, ...args: unknown[]) => {
      counts.set(command, (counts.get(command) ?? 0) + 1);
      if (holding.has(command)) {
        await new Promise<void>((resolve) => {
          const list = held.get(command) ?? [];
          list.push(resolve);
          held.set(command, list);
        });
      }
      if (failing.has(command)) throw new Error(`${command} refused`);
      return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
    }) as CoreClient["call"],
  };
  const store = new ClientsStore(client, { workingMs: 50 });
  /** An agent app paired at the given level, connected or not. */
  const pair = (name: string, scopes: Scope[] = ["read"]) =>
    lib.connect({ kind: "agent", name, scopes });
  return {
    lib,
    real,
    store,
    pair,
    calls: (c: string) => counts.get(c) ?? 0,
    fail: (c: string, on = true) => (on ? failing.add(c) : failing.delete(c)),
    hold: (...commands: string[]) => {
      holding = new Set(commands);
    },
    release: (c: string) => {
      for (const r of held.get(c) ?? []) r();
      held.delete(c);
    },
  };
}

let disposers: (() => void)[] = [];
afterEach(() => {
  for (const d of disposers) d();
  disposers = [];
});
function started(t: ReturnType<typeof setup>) {
  disposers.push(() => t.store.dispose());
  return t.store.start();
}

describe("ClientsStore", () => {
  it("starts from the service: access off by default, no apps", async () => {
    const t = setup({ agentAccess: false });
    expect(t.store.getSnapshot().status).toBe("loading");
    await started(t);
    const s = t.store.getSnapshot();
    expect(s.status).toBe("ready");
    expect(s.agentAccess).toBe(false);
    expect(s.agentsPaused).toBe(false);
    expect(s.clients).toEqual([]);
  });

  it("shows turning access on as pending until the service answers, slow or not", async () => {
    const t = setup({ agentAccess: false });
    await started(t);
    t.hold("clients.setAccess");
    const p = t.store.setAgentAccess(true);
    let s = t.store.getSnapshot();
    expect(s.agentAccess).toBe(false);
    expect(s.changing.agentAccess).toBe(true);
    // A second press while the first is on its way sends nothing more.
    void t.store.setAgentAccess(true);
    expect(t.calls("clients.setAccess")).toBe(1);
    await tick();
    expect(t.store.getSnapshot().agentAccess).toBe(false);
    t.release("clients.setAccess");
    await p;
    s = t.store.getSnapshot();
    expect(s.agentAccess).toBe(true);
    expect(s.changing.agentAccess).toBeUndefined();
    expect((await t.real.call("clients.list", {})).agentAccess).toBe(true);
  });

  it("never shows agents off before the service turns them off", async () => {
    const t = setup();
    await started(t);
    t.hold("clients.setAccess");
    const p = t.store.setAgentAccess(false);
    expect(t.store.getSnapshot().agentAccess).toBe(true);
    expect(t.store.getSnapshot().changing.agentAccess).toBe(false);
    t.release("clients.setAccess");
    await p;
    expect(t.store.getSnapshot().agentAccess).toBe(false);
  });

  it("keeps the old state and rethrows when the service refuses", async () => {
    const t = setup();
    await started(t);
    t.fail("clients.setAccess");
    const p = t.store.setAgentAccess(false);
    expect(t.store.getSnapshot().agentAccess).toBe(true);
    await expect(p).rejects.toThrow("clients.setAccess refused");
    const s = t.store.getSnapshot();
    expect(s.agentAccess).toBe(true);
    expect(s.changing.agentAccess).toBeUndefined();
  });

  it("a read that started before a change never overwrites its answer", async () => {
    const t = setup({ agentAccess: false });
    await started(t);
    t.hold("clients.list", "clients.setAccess");
    const stale = t.store.refresh(); // reads "off"
    const change = t.store.setAgentAccess(true);
    t.hold();
    t.release("clients.setAccess");
    await change;
    expect(t.store.getSnapshot().agentAccess).toBe(true);
    t.release("clients.list");
    await stale;
    await tick();
    expect(t.store.getSnapshot().agentAccess).toBe(true);
  });

  it("changes a level only once the service agrees, up or down", async () => {
    const t = setup();
    t.pair("Claude Desktop", ["read"]);
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    t.hold("clients.update");
    const up = t.store.setLevel(id, "organize");
    expect(t.store.getSnapshot().clients[0]?.scopes).toEqual(["read"]);
    expect(t.store.getSnapshot().changing.clients.get(id)).toEqual({
      kind: "level",
      level: "organize",
    });
    t.hold();
    t.release("clients.update");
    await up;
    expect(t.store.getSnapshot().clients[0]?.scopes).toEqual(["read", "add", "organize", "canvas"]);
    expect(t.store.getSnapshot().changing.clients.has(id)).toBe(false);
    t.fail("clients.update");
    const down = t.store.setLevel(id, "read");
    expect(levelOf(t.store.getSnapshot().clients[0]?.scopes ?? [])).toBe("organize");
    await expect(down).rejects.toThrow();
    expect(levelOf(t.store.getSnapshot().clients[0]?.scopes ?? [])).toBe("organize");
    const list = await t.real.call("clients.list", {});
    expect(list.clients[0]?.scopes).toEqual(["read", "add", "organize", "canvas"]);
  });

  it("gives boards to an app paired before them only when its level is picked again", async () => {
    for (const level of ["read", "add", "organize"] as const) {
      const t = setup();
      const before = t.pair("Claude Desktop", scopesFor(level));
      for (const row of t.lib.service.records.values()) row.consent = 1;
      await started(t);
      const id = t.store.getSnapshot().clients[0]?.id as ClientID;
      const boards = () => t.store.getSnapshot().clients.map(boardsOf)[0];
      const call = (command: string) => before.handle({ v: 1, id: "r", command, params: {} });
      const refused = {
        error: { code: "SCOPE_DENIED", details: { reason: "boards_not_allowed" } },
      };
      expect(boards()).toBe("none");
      expect(await call("boards.list")).toMatchObject(refused);
      expect(await call("boards.create")).toMatchObject(refused);
      expect(await call("tags.list")).toMatchObject({ status: "ok" });
      // Nothing else that is done to it widens what it may do.
      await t.store.rename(id, "Mine");
      await t.store.setPaused(id, true);
      await t.store.setPaused(id, false);
      expect(boards()).toBe("none");
      expect(await call("boards.list")).toMatchObject(refused);
      await t.store.setLevel(id, level);
      expect(boards()).toBe(level === "organize" ? "change" : "read");
      expect(await call("boards.list")).toMatchObject({ status: "ok" });
      expect(await call("boards.create")).toMatchObject(
        level === "organize"
          ? { status: "ok" }
          : { error: { code: "SCOPE_DENIED", details: { scope: "canvas" } } },
      );
    }
  });

  it("gives no boards to an app whose level is lowered or raised to Add", async () => {
    const levels = [
      ["organize", "read"],
      ["organize", "add"],
      ["add", "read"],
      ["read", "add"],
    ] as const;
    for (const [from, to] of levels) {
      const t = setup();
      const old = t.pair(
        "Claude Desktop",
        scopesFor(from).filter((s) => s !== "canvas"),
      );
      for (const row of t.lib.service.records.values()) row.consent = 1;
      await started(t);
      const id = t.store.getSnapshot().clients[0]?.id as ClientID;
      const boards = () => t.store.getSnapshot().clients.map(boardsOf)[0];
      const list = () => old.handle({ v: 1, id: "r", command: "boards.list", params: {} });
      await t.store.setLevel(id, to);
      expect(boards(), `${from} to ${to}`).toBe("none");
      expect(await list()).toMatchObject({ error: { code: "SCOPE_DENIED" } });
      await t.store.setAgentAccess(false);
      await t.store.setAgentAccess(true);
      expect(boards()).toBe("none");
      expect(await list()).toMatchObject({ error: { details: { reason: "boards_not_allowed" } } });
      await t.store.setLevel(id, "organize");
      expect(boards()).toBe("change");
      // What was agreed stays when the level goes down again: Read sees boards.
      await t.store.setLevel(id, "read");
      expect(boards()).toBe("read");
      expect(await list()).toMatchObject({ status: "ok" });
    }
  });

  it("renames an app only once the service agrees, once for a double press (board R13-2 A)", async () => {
    const t = setup();
    t.lib.connect({ kind: "agent", name: "Claude Code", label: "claude-code" });
    t.lib.connect({ kind: "agent", name: "Claude Code", label: "claude-code-2" });
    await started(t);
    const shared = () => t.store.getSnapshot().clients.map((c) => [c.name, c.nameShared ?? false]);
    expect(shared()).toEqual([
      ["Claude Code", true],
      ["Claude Code", true],
    ]);
    const id = t.store.getSnapshot().clients[1]?.id as ClientID;
    t.hold("clients.update");
    const a = t.store.rename(id, "Claude Code (garden site)");
    const b = t.store.rename(id, "Claude Code (garden site)");
    expect(b).toBe(a);
    expect(t.store.getSnapshot().clients[1]?.name).toBe("Claude Code");
    expect(t.store.getSnapshot().changing.clients.get(id)).toEqual({
      kind: "rename",
      name: "Claude Code (garden site)",
    });
    t.hold();
    t.release("clients.update");
    await a;
    expect(t.calls("clients.update")).toBe(1);
    await t.store.refresh();
    expect(shared()).toEqual([
      ["Claude Code", false],
      ["Claude Code (garden site)", false],
    ]);
    // A refusal keeps the name and rethrows, for the page's notice.
    t.fail("clients.update");
    await expect(t.store.rename(id, "Other")).rejects.toThrow();
    expect(t.store.getSnapshot().clients[1]?.name).toBe("Claude Code (garden site)");
  });

  it("revokes only once the service agrees, and keeps the app on error", async () => {
    const t = setup();
    t.pair("Cursor");
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    expect(t.store.getSnapshot().clients[0]?.sessions).toBe(1);
    t.fail("clients.revoke");
    const failed = t.store.revoke(id);
    expect(t.store.getSnapshot().clients[0]?.state).toBe("active");
    expect(t.store.getSnapshot().changing.clients.get(id)).toEqual({ kind: "revoke" });
    await expect(failed).rejects.toThrow();
    expect(t.store.getSnapshot().clients[0]?.state).toBe("active");
    expect(t.store.getSnapshot().changing.clients.has(id)).toBe(false);
    t.fail("clients.revoke", false);
    t.hold("clients.revoke");
    const slow = t.store.revoke(id);
    await tick();
    expect(t.store.getSnapshot().clients[0]?.state).toBe("active");
    t.hold();
    t.release("clients.revoke");
    await slow;
    const c = t.store.getSnapshot().clients[0];
    expect(c?.state).toBe("revoked");
    expect(c?.sessions).toBe(0);
  });

  it("pauses one app only once the service agrees, and keeps it on a refusal", async () => {
    const t = setup();
    t.pair("Cursor");
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    t.hold("clients.setPaused");
    const p = t.store.setPaused(id, true);
    expect(t.store.getSnapshot().clients[0]?.paused).toBe(false);
    expect(t.store.getSnapshot().changing.clients.get(id)).toEqual({ kind: "pause", paused: true });
    // A second change to the same app while one is on its way sends nothing.
    void t.store.setPaused(id, true);
    expect(t.calls("clients.setPaused")).toBe(1);
    t.hold();
    t.release("clients.setPaused");
    await p;
    expect(t.store.getSnapshot().clients[0]?.paused).toBe(true);
    expect(t.store.getSnapshot().changing.clients.has(id)).toBe(false);
    // Resume all lifts only the global pause: the app stays paused on its own.
    await t.store.setAgentsPaused(true);
    await t.store.setAgentsPaused(false);
    expect((await t.real.call("clients.list", {})).clients[0]?.paused).toBe(true);
    t.fail("clients.setPaused");
    await expect(t.store.setPaused(id, false)).rejects.toThrow();
    expect(t.store.getSnapshot().clients[0]?.paused).toBe(true);
    expect(t.store.getSnapshot().changing.clients.has(id)).toBe(false);
  });

  it("refuses to pause a revoked app (CONFLICT revoked) and changes nothing", async () => {
    const t = setup();
    t.pair("Kestrel");
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    await t.store.revoke(id);
    await expect(t.store.setPaused(id, true)).rejects.toMatchObject({
      code: "CONFLICT",
      error: { details: { reason: "revoked" } },
    });
    expect(t.store.getSnapshot().clients[0]?.paused).toBe(false);
  });

  it("removes a revoked app only once the service agrees", async () => {
    const t = setup();
    t.pair("Kestrel");
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    await t.store.revoke(id);
    t.fail("clients.remove");
    await expect(t.store.remove(id)).rejects.toThrow();
    expect(t.store.getSnapshot().clients).toHaveLength(1);
    t.fail("clients.remove", false);
    t.hold("clients.remove");
    const r = t.store.remove(id);
    expect(t.store.getSnapshot().clients).toHaveLength(1);
    expect(t.store.getSnapshot().changing.clients.get(id)).toEqual({ kind: "remove" });
    t.hold();
    t.release("clients.remove");
    await r;
    expect(t.store.getSnapshot().clients).toHaveLength(0);
    expect(t.store.getSnapshot().changing.clients.has(id)).toBe(false);
    expect((await t.real.call("clients.list", {})).clients).toHaveLength(0);
  });

  it("refuses to remove an active app (CONFLICT not_revoked) and keeps it", async () => {
    const t = setup();
    t.pair("Cursor");
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    await expect(t.store.remove(id)).rejects.toMatchObject({
      code: "CONFLICT",
      error: { details: { reason: "not_revoked" } },
    });
    expect(t.store.getSnapshot().clients[0]?.state).toBe("active");
  });

  it("resets an unreadable registry only once the service agrees: agents off, nothing listed", async () => {
    const t = setup();
    t.pair("Cursor");
    t.lib.service.registryUnavailable = true;
    await started(t);
    expect(t.store.getSnapshot().registryUnavailable).toBe(true);
    // Every other change is refused while the list cannot be read.
    const id = t.lib.service.records.keys().next().value as ClientID;
    await expect(t.store.setPaused(id, true)).rejects.toMatchObject({
      code: "CONFLICT",
      error: { details: { reason: "registry_unavailable" } },
    });
    t.fail("clients.resetRegistry");
    await expect(t.store.resetRegistry()).rejects.toThrow();
    expect(t.store.getSnapshot().registryUnavailable).toBe(true);
    expect(t.store.getSnapshot().changing.resetRegistry).toBeUndefined();
    t.fail("clients.resetRegistry", false);
    t.hold("clients.resetRegistry");
    const r = t.store.resetRegistry();
    expect(t.store.getSnapshot().changing.resetRegistry).toBe(true);
    expect(t.store.getSnapshot().registryUnavailable).toBe(true);
    t.hold();
    t.release("clients.resetRegistry");
    await r;
    const s = t.store.getSnapshot();
    expect(s.registryUnavailable).toBe(false);
    expect(s.agentAccess).toBe(false);
    expect(s.agentsPaused).toBe(false);
    expect(s.clients).toHaveLength(0);
    expect(s.changing.resetRegistry).toBeUndefined();
  });

  it("pauses and resumes every agent once the service agrees", async () => {
    const t = setup();
    await started(t);
    t.hold("clients.setAccess");
    const p = t.store.setAgentsPaused(true);
    expect(t.store.getSnapshot().agentsPaused).toBe(false);
    expect(t.store.getSnapshot().changing.agentsPaused).toBe(true);
    t.hold();
    t.release("clients.setAccess");
    await p;
    expect(t.store.getSnapshot().agentsPaused).toBe(true);
    expect((await t.real.call("clients.list", {})).agentsPaused).toBe(true);
    t.fail("clients.setAccess");
    await expect(t.store.setAgentsPaused(false)).rejects.toThrow();
    expect(t.store.getSnapshot().agentsPaused).toBe(true);
  });

  it("is right again after a missed event: the next read is the truth", async () => {
    const t = setup();
    await started(t);
    // Changed behind the store's back, with no event (another window, or an event lost).
    t.lib.service.agentsPaused = true;
    t.pair("Cursor");
    t.lib.service.agentAccess = false;
    await t.store.refresh();
    const s = t.store.getSnapshot();
    expect(s.agentAccess).toBe(false);
    expect(s.agentsPaused).toBe(true);
    expect(s.clients.map((c) => c.name)).toEqual(["Cursor"]);
  });

  it("follows client.presence: sessions at once, then a fresh read", async () => {
    const t = setup();
    const a = t.pair("Claude Desktop");
    await started(t);
    expect(t.store.getSnapshot().clients[0]?.sessions).toBe(1);
    const reads = t.calls("clients.list");
    t.hold("clients.list");
    a.close();
    await tick();
    // Patched from the event while the read it started is still on its way.
    expect(t.calls("clients.list")).toBe(reads + 1);
    expect(t.store.getSnapshot().clients[0]?.sessions).toBe(0);
    t.hold();
    t.release("clients.list");
    await tick();
    // A new app pairing shows up through the read that its presence starts.
    t.pair("Cursor");
    await tick();
    await tick();
    expect(t.store.getSnapshot().clients.map((c) => c.name)).toEqual(["Claude Desktop", "Cursor"]);
  });

  it("never polls: no reads without a reason", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      await started(t);
      const reads = t.calls("clients.list");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(t.calls("clients.list")).toBe(reads);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads again at once when a pairing request comes or goes, and on a reconnect", async () => {
    const t = setup();
    await started(t);
    const asking = t.lib.connect({ kind: "agent", name: "Cursor", state: "pending" });
    await tick();
    await tick();
    expect(t.store.getSnapshot().pending.map((r) => r.name)).toEqual(["Cursor"]);
    // Answered elsewhere (the pairing panel): the new app shows here without a timer.
    const reads = t.calls("clients.list");
    await t.real.call("clients.answerPairing", {
      requestId: (t.store.getSnapshot().pending[0] as { requestId: string }).requestId as never,
      allow: true,
      scopes: ["read"],
    });
    await tick();
    await tick();
    // The resolved event, and the new app's presence: each a hint to read.
    expect(t.calls("clients.list")).toBeGreaterThan(reads);
    expect(t.store.getSnapshot().pending).toEqual([]);
    expect(t.store.getSnapshot().clients.map((c) => c.name)).toEqual(["Cursor"]);
    asking.close();
    await tick();
    // A reconnect reads again: whatever was missed meanwhile is healed.
    const before = t.calls("clients.list");
    t.lib.reconnect();
    await tick();
    expect(t.calls("clients.list")).toBe(before + 1);
    t.store.dispose();
    t.lib.reconnect();
    await tick();
    expect(t.calls("clients.list")).toBe(before + 1);
  });

  it("reads the new optional fields as false when the service leaves them out", async () => {
    const lib = new MockLibrary({ items: 0, seed: 1, agentAccess: true });
    lib.connect({ kind: "agent", name: "Claude Code", scopes: ["read"] });
    lib.connect({ kind: "agent", name: "Cursor", state: "pending" });
    const real = createCoreClient(inProcessTransport(lib.connect()));
    const client: CoreClient = {
      subscribe: real.subscribe,
      call: (async (command: string, ...args: unknown[]) => {
        const r = await (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
          command,
          ...args,
        );
        if (command !== "clients.list") return r;
        const list = r as { clients: { paused?: boolean }[] };
        // An older service: no paused, nameInUse or registryUnavailable at all.
        for (const c of list.clients) delete c.paused;
        return list;
      }) as CoreClient["call"],
    };
    const store = new ClientsStore(client);
    await store.start();
    const s = store.getSnapshot();
    expect(s.registryUnavailable).toBe(false);
    expect(s.clients.map((c) => c.paused)).toEqual([false]);
    expect(s.pending.map((r) => r.nameInUse)).toEqual([false]);
    // Present, they are carried as sent.
    lib.service.registryUnavailable = true;
    await store.refresh();
    expect(store.getSnapshot().registryUnavailable).toBe(true);
    store.dispose();
  });

  it("marks a client working on agent.activity, for a short while", async () => {
    const t = setup();
    const agent = createCoreClient(inProcessTransport(t.pair("Claude Desktop", ["read", "add"])));
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    await agent.call("items.add", { inputs: [{ kind: "note", text: "hello" }] });
    await tick();
    expect(t.store.getSnapshot().working.has(id)).toBe(true);
    await new Promise((r) => setTimeout(r, 80));
    expect(t.store.getSnapshot().working.has(id)).toBe(false);
  });

  it("uses the one figure of working, five seconds, by default", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const store = new ClientsStore(t.real, {});
      disposers.push(() => store.dispose());
      const agent = createCoreClient(inProcessTransport(t.pair("Claude Desktop", ["read"])));
      await started({ ...t, store });
      const id = store.getSnapshot().clients[0]?.id as ClientID;
      await agent.call("tags.list", {});
      await vi.advanceTimersByTimeAsync(WORKING_MS - 1);
      expect(store.getSnapshot().working.has(id)).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(store.getSnapshot().working.has(id)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says what the agent watch says: the same events, the same answer, ended by disconnect and pause", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const store = new ClientsStore(t.real, {});
      const watch = new AgentWatch(t.real);
      disposers.push(
        () => store.dispose(),
        () => watch.dispose(),
      );
      watch.start();
      const conn = t.pair("Claude Desktop", ["read"]);
      const agent = createCoreClient(inProcessTransport(conn));
      await started({ ...t, store });
      const id = store.getSnapshot().clients[0]?.id as ClientID;
      const both = () => [
        store.getSnapshot().working.has(id),
        watch.getSnapshot().working.some((w) => w.clientId === id),
      ];
      expect(both()).toEqual([false, false]);
      await agent.call("tags.list", {});
      await vi.advanceTimersByTimeAsync(4000);
      expect(both()).toEqual([true, true]);
      // A second command restarts both.
      await agent.call("tags.list", {});
      await vi.advanceTimersByTimeAsync(WORKING_MS - 1);
      expect(both()).toEqual([true, true]);
      await vi.advanceTimersByTimeAsync(1);
      expect(both()).toEqual([false, false]);
      // Agents paused: both end at once (the toolbar stops its watch when the store says paused).
      await agent.call("tags.list", {});
      await vi.advanceTimersByTimeAsync(0);
      expect(both()).toEqual([true, true]);
      await store.setAgentsPaused(true);
      if (store.getSnapshot().agentsPaused) watch.stopAll();
      expect(both()).toEqual([false, false]);
      await store.setAgentsPaused(false);
      // A disconnect: both end at once.
      await agent.call("tags.list", {});
      await vi.advanceTimersByTimeAsync(0);
      expect(both()).toEqual([true, true]);
      conn.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(both()).toEqual([false, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists waiting requests but cannot answer them (only the pairing panel can)", async () => {
    const t = setup();
    t.lib.connect({ kind: "agent", name: "Cursor", state: "pending" });
    await started(t);
    expect(t.store.getSnapshot().pending.map((r) => r.name)).toEqual(["Cursor"]);
    expect("answer" in t.store).toBe(false);
  });

  it("keeps the last good list when a read fails, and reports a first failure", async () => {
    const t = setup();
    t.fail("clients.list");
    await started(t);
    expect(t.store.getSnapshot().status).toBe("error");
    t.fail("clients.list", false);
    await t.store.refresh();
    expect(t.store.getSnapshot().status).toBe("ready");
    t.fail("clients.list");
    await t.store.refresh();
    expect(t.store.getSnapshot().status).toBe("ready");
  });

  it("tells agents from capture sources", () => {
    expect(isAgentClient({ kind: "agent" })).toBe(true);
    expect(isAgentClient({ kind: "cli" })).toBe(true);
    expect(isAgentClient({ kind: "extension" })).toBe(false);
    expect(levelOf(["read", "add", "organize", "canvas"])).toBe("organize");
    expect(levelOf([])).toBe("read");
  });

  it("a change by one store is read by every other of the same core, until it is disposed", async () => {
    const { store, real } = setup({ agentAccess: false });
    const other = new ClientsStore(store.client);
    const gone = new ClientsStore(store.client);
    const apart = new ClientsStore(real);
    await Promise.all([store, other, gone, apart].map((s) => s.start()));
    gone.dispose();
    await store.setAgentAccess(true);
    await vi.waitFor(() => expect(other.getSnapshot().agentAccess).toBe(true));
    expect(gone.getSnapshot().agentAccess).toBe(false);
    expect(apart.getSnapshot().agentAccess).toBe(false);
    for (const s of [store, other, apart]) s.dispose();
  });
});

describe("setupText", () => {
  const lib = () => new MockLibrary({ items: 0, seed: 1, agentAccess: true });
  for (const app of ["claude_desktop", "claude_code", "cursor", "vscode"] as const) {
    it(`gives the core's text for ${app} unchanged`, async () => {
      const client = createCoreClient(inProcessTransport(lib().connect()), { validate: true });
      const direct = await client.call("clients.setupText", { setup: app });
      expect(await setupText(client, app)).toEqual({
        text: direct.text,
        helperPath: direct.helperPath,
      });
    });
  }

  it("refuses an answer for another app than the one asked", async () => {
    const client = {
      call: async () => ({ setup: "cursor", text: "x", helperPath: "/h" }),
    } as unknown as CoreClient;
    await expect(setupText(client, "claude_code")).rejects.toThrow(
      "The answer was for another app.",
    );
  });

  it("passes a refusal on", async () => {
    const client = {
      call: async () => {
        throw new Error("helper missing");
      },
    } as unknown as CoreClient;
    await expect(setupText(client, "vscode")).rejects.toThrow("helper missing");
  });
});
