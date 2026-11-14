import type { ClientID } from "@squurl/api/types";
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientsStore, isAgentClient, levelOf } from "./index.ts";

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
  const pair = (name: string, scopes: ("read" | "add" | "organize")[] = ["read"]) =>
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

  it("turns access on optimistically and keeps it on once the service agrees", async () => {
    const t = setup({ agentAccess: false });
    await started(t);
    t.hold("clients.setAccess");
    const p = t.store.setAgentAccess(true);
    expect(t.store.getSnapshot().agentAccess).toBe(true);
    t.release("clients.setAccess");
    await p;
    await tick();
    expect(t.store.getSnapshot().agentAccess).toBe(true);
    expect((await t.real.call("clients.list", {})).agentAccess).toBe(true);
  });

  it("rolls the switch back and rethrows when the service refuses", async () => {
    const t = setup({ agentAccess: false });
    await started(t);
    t.fail("clients.setAccess");
    const p = t.store.setAgentAccess(true);
    expect(t.store.getSnapshot().agentAccess).toBe(true);
    await expect(p).rejects.toThrow("clients.setAccess refused");
    expect(t.store.getSnapshot().agentAccess).toBe(false);
  });

  it("a read that lands while a change is on its way does not undo it", async () => {
    const t = setup({ agentAccess: false });
    await started(t);
    t.hold("clients.list", "clients.setAccess");
    const stale = t.store.refresh(); // reads "off"
    const change = t.store.setAgentAccess(true);
    t.hold();
    t.release("clients.list");
    await stale;
    expect(t.store.getSnapshot().agentAccess).toBe(true);
    t.release("clients.setAccess");
    await change;
    await tick();
    expect(t.store.getSnapshot().agentAccess).toBe(true);
  });

  it("changes a level optimistically, and rolls back on error", async () => {
    const t = setup();
    t.pair("Claude Desktop", ["read"]);
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    await t.store.setLevel(id, "organize");
    expect(t.store.getSnapshot().clients[0]?.scopes).toEqual(["read", "add", "organize"]);
    t.fail("clients.update");
    const p = t.store.setLevel(id, "add");
    expect(levelOf(t.store.getSnapshot().clients[0]?.scopes ?? [])).toBe("add");
    await expect(p).rejects.toThrow();
    expect(levelOf(t.store.getSnapshot().clients[0]?.scopes ?? [])).toBe("organize");
    const list = await t.real.call("clients.list", {});
    expect(list.clients[0]?.scopes).toEqual(["read", "add", "organize"]);
  });

  it("revokes optimistically, and rolls back on error", async () => {
    const t = setup();
    t.pair("Cursor");
    await started(t);
    const id = t.store.getSnapshot().clients[0]?.id as ClientID;
    expect(t.store.getSnapshot().clients[0]?.sessions).toBe(1);
    t.fail("clients.revoke");
    const failed = t.store.revoke(id);
    expect(t.store.getSnapshot().clients[0]?.state).toBe("revoked");
    await expect(failed).rejects.toThrow();
    expect(t.store.getSnapshot().clients[0]?.state).toBe("active");
    t.fail("clients.revoke", false);
    await t.store.revoke(id);
    await tick();
    const c = t.store.getSnapshot().clients[0];
    expect(c?.state).toBe("revoked");
    expect(c?.sessions).toBe(0);
  });

  it("pauses and resumes every agent", async () => {
    const t = setup();
    await started(t);
    await t.store.setAgentsPaused(true);
    expect(t.store.getSnapshot().agentsPaused).toBe(true);
    expect((await t.real.call("clients.list", {})).agentsPaused).toBe(true);
    t.fail("clients.setAccess");
    await expect(t.store.setAgentsPaused(false)).rejects.toThrow();
    expect(t.store.getSnapshot().agentsPaused).toBe(true);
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

  it("answers a waiting request from the list, optimistically", async () => {
    const t = setup();
    t.lib.connect({ kind: "agent", name: "Cursor", state: "pending" });
    await started(t);
    const req = t.store.getSnapshot().pending[0];
    expect(req?.name).toBe("Cursor");
    t.fail("clients.answerPairing");
    const failed = t.store.answer(req?.requestId ?? "", { allow: true, level: "add" });
    expect(t.store.getSnapshot().pending).toEqual([]);
    await expect(failed).rejects.toThrow();
    expect(t.store.getSnapshot().pending).toHaveLength(1);
    t.fail("clients.answerPairing", false);
    await t.store.answer(req?.requestId ?? "", { allow: true, level: "add" });
    const s = t.store.getSnapshot();
    expect(s.pending).toEqual([]);
    expect(s.clients.map((c) => [c.name, c.scopes])).toEqual([["Cursor", ["read", "add"]]]);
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
});
