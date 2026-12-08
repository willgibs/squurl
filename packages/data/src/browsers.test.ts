import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MOCK_BROWSERS_EACH_STATE, MockLibrary } from "@squurl/core-mock";
import { afterEach, describe, expect, it } from "vitest";
import { BrowsersStore } from "./index.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));

/** The app's client on a mock library, with calls counted and, per command, held or refused. */
function setup() {
  const lib = new MockLibrary({ items: 0, seed: 1 });
  lib.service.browsers = MOCK_BROWSERS_EACH_STATE.map((b) => ({ ...b }));
  const real = createCoreClient(inProcessTransport(lib.connect()), { validate: true });
  const counts = new Map<string, number>();
  const failing = new Set<string>();
  const held: (() => void)[] = [];
  let holding = "";
  const client: CoreClient = {
    subscribe: real.subscribe,
    onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    call: (async (command: string, ...args: unknown[]) => {
      counts.set(command, (counts.get(command) ?? 0) + 1);
      if (holding === command) await new Promise<void>((r) => held.push(r));
      if (failing.has(command)) throw new Error(`${command} refused`);
      return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
    }) as CoreClient["call"],
  };
  const store = new BrowsersStore(client);
  disposers.push(() => store.dispose());
  return {
    lib,
    store,
    calls: (c: string) => counts.get(c) ?? 0,
    fail: (c: string) => failing.add(c),
    hold: (c: string) => {
      holding = c;
    },
    release: () => {
      holding = "";
      for (const r of held.splice(0)) r();
    },
  };
}

let disposers: (() => void)[] = [];
afterEach(() => {
  for (const d of disposers) d();
  disposers = [];
});

const enabled = (s: BrowsersStore, id: string) =>
  s.getSnapshot().browsers.find((b) => b.id === id)?.enabled;

describe("BrowsersStore", () => {
  it("reads the browsers in the core's order, and whether they can be changed", async () => {
    const t = setup();
    expect(t.store.getSnapshot().status).toBe("loading");
    await t.store.start();
    const snap = t.store.getSnapshot();
    expect(snap.status).toBe("ready");
    expect(snap.browsers.map((b) => b.id)).toEqual(["chrome", "edge", "brave", "arc"]);
    expect(snap.blocked).toBeUndefined();
    t.lib.service.browsersBlocked = "transient_place";
    await t.store.refresh();
    expect(t.store.getSnapshot().blocked).toBe("transient_place");
  });

  it("shows a switch turned only once the core answers, and says it is on its way", async () => {
    const t = setup();
    await t.store.start();
    t.hold("extension.setBrowser");
    const sent = t.store.setBrowser("brave", true);
    await tick();
    expect(t.store.getSnapshot().changing.get("brave")).toBe(true);
    expect(enabled(t.store, "brave")).toBe(false);
    t.release();
    await sent;
    expect(t.store.getSnapshot().changing.has("brave")).toBe(false);
    expect(enabled(t.store, "brave")).toBe(true);
  });

  it("sends one change per browser while one is on its way", async () => {
    const t = setup();
    await t.store.start();
    t.hold("extension.setBrowser");
    const a = t.store.setBrowser("chrome", false);
    const b = t.store.setBrowser("chrome", false);
    expect(b).toBe(a);
    t.release();
    await a;
    expect(t.calls("extension.setBrowser")).toBe(1);
    expect(enabled(t.store, "chrome")).toBe(false);
  });

  it("keeps the old state and rethrows when the core refuses", async () => {
    const t = setup();
    await t.store.start();
    t.lib.service.browsersBlocked = "transient_place";
    await expect(t.store.setBrowser("chrome", false)).rejects.toThrow();
    expect(enabled(t.store, "chrome")).toBe(true);
    expect(t.store.getSnapshot().changing.size).toBe(0);
  });

  it("asks nothing more once the page has closed, even when a change answers after", async () => {
    const t = setup();
    await t.store.start();
    t.hold("extension.setBrowser");
    const change = t.store.setBrowser("brave", true);
    await tick();
    t.store.dispose();
    const reads = t.calls("extension.browsers");
    t.release();
    await change;
    await tick();
    expect(t.calls("extension.browsers")).toBe(reads);
  });

  it("a read that started before a change never overwrites its answer", async () => {
    const t = setup();
    await t.store.start();
    t.hold("extension.browsers");
    const stale = t.store.refresh();
    t.release();
    await t.store.setBrowser("edge", true);
    await stale;
    expect(enabled(t.store, "edge")).toBe(true);
  });

  it("reads again when the extension connects or goes away, not for other apps", async () => {
    const t = setup();
    t.lib.service.agentAccess = true;
    await t.store.start();
    const before = t.calls("extension.browsers");
    t.lib.connect({ kind: "agent", name: "Some agent", scopes: ["read"] });
    await tick();
    expect(t.calls("extension.browsers")).toBe(before);
    for (const b of t.lib.service.browsers) {
      if (b.id === "arc") b.extensionSeenAt = "2026-11-30T10:00:00.000Z";
    }
    t.lib.connect({ kind: "extension", name: "Arc" });
    await tick();
    await tick();
    expect(t.calls("extension.browsers")).toBe(before + 1);
    expect(t.store.getSnapshot().browsers[3]?.extensionSeenAt).toBe("2026-11-30T10:00:00.000Z");
  });

  it("keeps the last good list when a read fails, and reports a first failure", async () => {
    const t = setup();
    t.fail("extension.browsers");
    await t.store.start();
    expect(t.store.getSnapshot().status).toBe("error");
    const u = setup();
    await u.store.start();
    u.fail("extension.browsers");
    await u.store.refresh();
    expect(u.store.getSnapshot().status).toBe("ready");
    expect(u.store.getSnapshot().browsers).toHaveLength(4);
  });
});
