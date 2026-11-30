import {
  type CoreClient,
  CoreError,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it, vi } from "vitest";
import { PairingStore, scopesFor } from "./index.ts";

function setup() {
  const lib = new MockLibrary({ items: 0, seed: 1, agentAccess: true });
  const client = createCoreClient(inProcessTransport(lib.connect()), { validate: true });
  const store = new PairingStore(client);
  const ask = (name: string) => lib.connect({ kind: "agent", name, state: "pending" });
  return { lib, client, store, ask };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A client that counts calls and can refuse clients.list the way a core without the service does. */
function counting(lib: MockLibrary) {
  const real = createCoreClient(inProcessTransport(lib.connect()));
  const counts = new Map<string, number>();
  let refusing: boolean | "retryable" = false;
  let muted = false;
  const client: CoreClient = {
    // Muted, events are lost on the way, as they may be while the core is out of reach.
    subscribe: (handler) =>
      real.subscribe((event) => {
        if (!muted) handler(event);
      }),
    onReconnect: (h) => real.onReconnect?.(h) ?? (() => {}),
    call: ((command: string, ...args: unknown[]) => {
      counts.set(command, (counts.get(command) ?? 0) + 1);
      if (refusing && command === "clients.list") {
        return Promise.reject(
          refusing === "retryable"
            ? new CoreError({ code: "LIBRARY_LOCKED", message: "busy", retryable: true })
            : new CoreError({ code: "UNKNOWN_COMMAND", message: "clients.list" }),
        );
      }
      return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
    }) as CoreClient["call"],
  };
  return {
    client,
    calls: (command: string) => counts.get(command) ?? 0,
    refuse: (on: boolean | "retryable") => {
      refusing = on;
    },
    mute: (on: boolean) => {
      muted = on;
    },
  };
}

describe("PairingStore", () => {
  it("lists pending requests oldest first and shows the oldest", async () => {
    const { store, ask } = setup();
    ask("Claude Desktop");
    ask("Cursor");
    await store.start();
    const s = store.getSnapshot();
    expect(s.status).toBe("ready");
    expect(s.pending.map((r) => r.name)).toEqual(["Claude Desktop", "Cursor"]);
    expect(s.current?.name).toBe("Claude Desktop");
  });

  it("starts empty when nothing is pending", async () => {
    const { store } = setup();
    await store.start();
    expect(store.getSnapshot().current).toBeNull();
  });

  it("allows at each level with that level's scopes", async () => {
    for (const level of ["read", "add", "organize"] as const) {
      const { store, ask, client } = setup();
      ask("Claude Desktop");
      await store.start();
      const id = store.getSnapshot().current?.requestId ?? "";
      await store.answer(id, { allow: true, level });
      expect(store.getSnapshot().current).toBeNull();
      const list = await client.call("clients.list", {});
      expect(list.pending).toEqual([]);
      expect(list.clients.find((c) => c.name === "Claude Desktop")?.scopes).toEqual(
        scopesFor(level),
      );
    }
  });

  it("declines: the label is declined and no client is created", async () => {
    const { store, ask, client } = setup();
    ask("Sketchy Tool");
    await store.start();
    await store.answer(store.getSnapshot().current?.requestId ?? "", { allow: false });
    const list = await client.call("clients.list", {});
    expect(list.pending).toEqual([]);
    expect(list.declined).toEqual(["sketchy-tool"]);
    expect(list.clients.some((c) => c.name === "Sketchy Tool")).toBe(false);
  });

  it("shows the next request once the first is answered", async () => {
    const { store, ask } = setup();
    ask("First");
    ask("Second");
    await store.start();
    await store.answer(store.getSnapshot().current?.requestId ?? "", { allow: false });
    expect(store.getSnapshot().current?.name).toBe("Second");
  });

  it("dismiss hides a request until the window is active again; it stays pending", async () => {
    const { store, ask, client } = setup();
    ask("Claude Desktop");
    await store.start();
    const id = store.getSnapshot().current?.requestId ?? "";
    store.dismiss(id);
    expect(store.getSnapshot().current).toBeNull();
    expect((await client.call("clients.list", {})).pending.map((r) => r.requestId)).toEqual([id]);
    await store.refresh();
    expect(store.getSnapshot().current).toBeNull();
    await store.reactivate();
    expect(store.getSnapshot().current?.requestId).toBe(id);
  });

  it("review brings a dismissed request back as the current one, ahead of older ones", async () => {
    const { store, ask } = setup();
    ask("Claude Desktop");
    ask("Cursor");
    await store.start();
    const [first, second] = store.getSnapshot().pending;
    store.dismiss(first?.requestId ?? "");
    store.dismiss(second?.requestId ?? "");
    expect(store.getSnapshot().current).toBeNull();
    await store.review(second?.requestId ?? "");
    expect(store.getSnapshot().current?.name).toBe("Cursor");
    // Dismissed again, it stays away until reviewed or the window is active again.
    store.dismiss(second?.requestId ?? "");
    expect(store.getSnapshot().current).toBeNull();
  });

  it("review reads the list for a request it has not seen yet", async () => {
    const { store, ask } = setup();
    await store.start();
    ask("Cursor");
    const id = (await store.client.call("clients.list", {})).pending[0]?.requestId ?? "";
    await store.review(id);
    expect(store.getSnapshot().current?.name).toBe("Cursor");
  });

  it("a dismissed request does not hide the one after it", async () => {
    const { store, ask } = setup();
    ask("First");
    ask("Second");
    await store.start();
    store.dismiss(store.getSnapshot().current?.requestId ?? "");
    expect(store.getSnapshot().current?.name).toBe("Second");
  });

  it("refreshes on client.presence events", async () => {
    const { store, ask, lib } = setup();
    await store.start();
    ask("Claude Desktop");
    expect(store.getSnapshot().current).toBeNull();
    // Any paired agent connecting emits client.presence.
    lib.connect({ kind: "agent", name: "Other agent" });
    await tick();
    await tick();
    expect(store.getSnapshot().current?.name).toBe("Claude Desktop");
  });

  it("keeps the request when an answer fails, and reports busy while sending", async () => {
    const { lib, ask } = setup();
    ask("Claude Desktop");
    const real = createCoreClient(inProcessTransport(lib.connect()));
    let fail = true;
    let seenBusy = false;
    const client: CoreClient = {
      subscribe: real.subscribe,
      call: ((command: string, ...args: unknown[]) => {
        if (command === "clients.answerPairing") {
          seenBusy = store.getSnapshot().answering !== null;
          if (fail) return Promise.reject(new Error("The service is not running"));
        }
        return (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(command, ...args);
      }) as CoreClient["call"],
    };
    const store = new PairingStore(client);
    await store.start();
    const id = store.getSnapshot().current?.requestId ?? "";
    await expect(store.answer(id, { allow: true, level: "read" })).rejects.toThrow(
      "The service is not running",
    );
    expect(seenBusy).toBe(true);
    expect(store.getSnapshot().answering).toBeNull();
    expect(store.getSnapshot().current?.requestId).toBe(id);
    fail = false;
    await store.answer(id, { allow: true, level: "read" });
    expect(store.getSnapshot().current).toBeNull();
  });

  it("sends nothing for a second answer while one is in flight, or once answered", async () => {
    const { lib, ask } = setup();
    ask("First");
    ask("Second");
    const { client, calls } = counting(lib);
    const store = new PairingStore(client);
    await store.start();
    const [a, b] = store.getSnapshot().pending;
    const first = store.answer(a?.requestId ?? "", { allow: true, level: "read" });
    await store.answer(a?.requestId ?? "", { allow: true, level: "organize" }); // double click
    await store.answer(b?.requestId ?? "", { allow: false });
    await first;
    await store.answer(a?.requestId ?? "", { allow: true, level: "organize" }); // late repeat
    expect(calls("clients.answerPairing")).toBe(1);
    const list = await client.call("clients.list", {});
    expect(list.clients.find((c) => c.name === "First")?.scopes).toEqual(["read"]);
    expect(list.pending.map((r) => r.name)).toEqual(["Second"]);
  });

  it("refuses to answer a request that is no longer pending", async () => {
    const { store, ask, lib } = setup();
    ask("First");
    await store.start();
    const id = store.getSnapshot().current?.requestId ?? "";
    lib.service.pending.splice(0); // dropped by the service (timeout, or answered elsewhere)
    await store.refresh();
    expect(store.getSnapshot().current).toBeNull();
    await expect(store.answer(id, { allow: true, level: "read" })).rejects.toThrow();
  });

  it("keeps the request on screen current when the list comes back in another order", async () => {
    const { lib, ask } = setup();
    ask("First");
    ask("Second");
    const { client } = counting(lib);
    let reverse = false;
    const reordering: CoreClient = {
      subscribe: client.subscribe,
      call: (async (command: string, ...args: unknown[]) => {
        const r = await (client.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
          command,
          ...args,
        );
        if (command !== "clients.list" || !reverse) return r;
        const list = r as { pending: unknown[] };
        return { ...list, pending: [...list.pending].reverse() };
      }) as CoreClient["call"],
    };
    const store = new PairingStore(reordering);
    await store.start();
    const shown = store.getSnapshot().current?.requestId;
    // The service lists them newest first, and with the same times.
    for (const r of lib.service.pending) r.requestedAt = "2026-11-13T09:00:00.000Z";
    reverse = true;
    await store.refresh();
    expect(store.getSnapshot().current?.requestId).toBe(shown);
  });

  it("reads the list at once on a pairing event, with no timer", async () => {
    vi.useFakeTimers();
    try {
      const { lib, ask } = setup();
      const { client, calls } = counting(lib);
      const store = new PairingStore(client);
      await store.start();
      expect(calls("clients.list")).toBe(1);
      // Nothing reads the list while nothing happens.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(calls("clients.list")).toBe(1);
      const asking = ask("Claude Desktop");
      await vi.advanceTimersByTimeAsync(0);
      expect(store.getSnapshot().current?.name).toBe("Claude Desktop");
      expect(store.getSnapshot().current?.nameInUse).toBe(false);
      // The asking program goes away: its request is cancelled, and the panel's request goes.
      asking.close();
      await vi.advanceTimersByTimeAsync(0);
      expect(store.getSnapshot().current).toBeNull();
      expect(calls("clients.answerPairing")).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a reconnect reads the list again, healing a missed event", async () => {
    const { lib, ask } = setup();
    const { client, calls, mute } = counting(lib);
    const store = new PairingStore(client);
    await store.start();
    mute(true);
    ask("Cursor");
    await tick();
    expect(store.getSnapshot().current).toBeNull();
    mute(false);
    lib.reconnect();
    await tick();
    expect(calls("clients.list")).toBe(2);
    expect(store.getSnapshot().current?.name).toBe("Cursor");
    // Once disposed, a reconnect reads nothing.
    store.dispose();
    lib.reconnect();
    await tick();
    expect(calls("clients.list")).toBe(2);
  });

  it("a refused read keeps what was shown, and the next hint reads again", async () => {
    const { lib, ask } = setup();
    const { client, calls, refuse } = counting(lib);
    refuse(true);
    const store = new PairingStore(client);
    await store.start();
    expect(store.getSnapshot().status).toBe("error");
    expect(store.getSnapshot().current).toBeNull();
    refuse(false);
    ask("Claude Desktop");
    await tick();
    await tick();
    expect(store.getSnapshot().current?.name).toBe("Claude Desktop");
    expect(calls("clients.list")).toBe(2);
  });

  it("an older read finishing late never replaces a newer one", async () => {
    const { lib, ask } = setup();
    const real = createCoreClient(inProcessTransport(lib.connect()));
    const gates: (() => void)[] = [];
    const client: CoreClient = {
      subscribe: real.subscribe,
      call: (async (command: string, ...args: unknown[]) => {
        const result = await (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
          command,
          ...args,
        );
        if (command === "clients.list") await new Promise<void>((r) => gates.push(r));
        return result;
      }) as CoreClient["call"],
    };
    const store = new PairingStore(client);
    const older = store.refresh(); // reads an empty list
    await tick();
    ask("Claude Desktop");
    const newer = store.refresh();
    await tick();
    gates[1]?.();
    await newer;
    gates[0]?.();
    await older;
    expect(store.getSnapshot().current?.name).toBe("Claude Desktop");
  });

  it("reads in flight across a dismissal or an answer never bring the request back", async () => {
    const { lib, ask } = setup();
    const real = createCoreClient(inProcessTransport(lib.connect()));
    let holding = false;
    const gates: (() => void)[] = [];
    const client: CoreClient = {
      subscribe: real.subscribe,
      call: (async (command: string, ...args: unknown[]) => {
        const result = await (real.call as (c: string, ...a: unknown[]) => Promise<unknown>)(
          command,
          ...args,
        );
        if (command === "clients.list" && holding) await new Promise<void>((r) => gates.push(r));
        return result;
      }) as CoreClient["call"],
    };
    const store = new PairingStore(client);
    await store.start();
    ask("Kestrel");
    await vi.waitFor(() => expect(store.getSnapshot().current?.name).toBe("Kestrel"));
    const id = store.getSnapshot().current?.requestId ?? "";
    // Two reads that both still list the request are in flight when Escape closes it.
    holding = true;
    const older = store.refresh();
    const newer = store.refresh();
    await tick();
    store.dismiss(id);
    expect(store.getSnapshot().current).toBeNull();
    gates[1]?.();
    await newer;
    gates[0]?.();
    await older;
    holding = false;
    await store.poll();
    await store.refresh();
    expect(store.getSnapshot().current).toBeNull();
    expect(store.getSnapshot().pending.map((r) => r.name)).toEqual(["Kestrel"]);
    // Reviewed and answered, with a read that still lists it in flight: it never comes back.
    await store.review(id);
    holding = true;
    const late = store.refresh();
    await tick();
    holding = false;
    await store.answer(id, { allow: true, level: "read" });
    expect(store.getSnapshot().current).toBeNull();
    gates[2]?.();
    await late;
    await store.refresh();
    expect(store.getSnapshot().current).toBeNull();
    store.dispose();
  });

  it("a dismissal holds through a read in the same task, its own event, a reconnect and NOT_FOUND", async () => {
    const { lib, store, ask } = setup();
    await store.start();
    ask("Kestrel");
    await vi.waitFor(() => expect(store.getSnapshot().current?.name).toBe("Kestrel"));
    const id = store.getSnapshot().current?.requestId ?? "";
    // A read started in the same task as Escape, just before it.
    const read = store.refresh();
    store.dismiss(id);
    await read;
    expect(store.getSnapshot().current).toBeNull();
    await store.refresh();
    expect(store.getSnapshot().current).toBeNull();
    // The core says the same request again, and the connection comes back.
    const request = lib.service.pending.find((r) => r.requestId === id);
    if (request)
      lib.emit({ event: "client.pairingRequested", at: new Date().toISOString(), request });
    lib.reconnect();
    await tick();
    await tick();
    expect(store.getSnapshot().current).toBeNull();
    // Another request is shown; answering it finds it gone (NOT_FOUND).
    ask("Wren");
    await vi.waitFor(() => expect(store.getSnapshot().current?.name).toBe("Wren"));
    const wren = store.getSnapshot().current?.requestId ?? "";
    lib.service.pending.splice(
      lib.service.pending.findIndex((r) => r.name === "Wren"),
      1,
    );
    await expect(store.answer(wren, { allow: false })).rejects.toThrow();
    await tick();
    await store.refresh();
    expect(store.getSnapshot().current).toBeNull();
    expect(store.getSnapshot().pending.map((r) => r.name)).toEqual(["Kestrel"]);
    // Only the window becoming active again shows it, by design.
    await store.reactivate();
    expect(store.getSnapshot().current?.requestId).toBe(id);
    store.dispose();
  });

  it("poll reads only while a request is shown, so a silently dropped one closes", async () => {
    const { lib, ask } = setup();
    const { client, calls, mute } = counting(lib);
    const store = new PairingStore(client);
    await store.start();
    // Nothing shown: the panel's timer reads nothing.
    await store.poll();
    expect(calls("clients.list")).toBe(1);
    ask("Claude Desktop");
    ask("Cursor");
    await tick();
    await tick();
    expect(store.getSnapshot().current?.name).toBe("Claude Desktop");
    const before = calls("clients.list");
    // The service drops the shown request and nothing announces it (an expiry with its event
    // lost, say): only the next poll can close the panel.
    mute(true);
    const at = lib.service.pending.findIndex((r) => r.name === "Claude Desktop");
    lib.service.pending.splice(at, 1);
    await tick();
    expect(store.getSnapshot().current?.name).toBe("Claude Desktop");
    await store.poll();
    expect(calls("clients.list")).toBe(before + 1);
    expect(store.getSnapshot().current?.name).toBe("Cursor");
    expect(calls("clients.answerPairing")).toBe(0);
    // A poll while a read is on its way sends nothing more.
    const first = store.refresh();
    await store.poll();
    await first;
    expect(calls("clients.list")).toBe(before + 2);
  });

  it("an answer to a request that has gone closes the panel and says so", async () => {
    const { lib, store, ask } = setup();
    await store.start();
    ask("Claude Desktop");
    await tick();
    await tick();
    const id = store.getSnapshot().current?.requestId;
    expect(id).toBeDefined();
    const at = lib.service.pending.findIndex((r) => r.name === "Claude Desktop");
    lib.service.pending.splice(at, 1);
    await expect(store.answer(id as string, { allow: true, level: "read" })).rejects.toThrow();
    await tick();
    expect(store.getSnapshot().current).toBeNull();
    expect(store.getSnapshot().answering).toBeNull();
  });

  it("duplicate, late and unknown events only read the list; the shown request stays", async () => {
    const { lib, ask } = setup();
    const { client, calls } = counting(lib);
    const store = new PairingStore(client);
    await store.start();
    ask("Claude Desktop");
    await tick();
    await tick();
    const shown = store.getSnapshot().current?.requestId;
    // A second request while the first is shown waits its turn.
    ask("Cursor");
    await tick();
    await tick();
    expect(store.getSnapshot().current?.requestId).toBe(shown);
    expect(store.getSnapshot().pending.map((r) => r.name)).toEqual(["Claude Desktop", "Cursor"]);
    // A resolved event for a request never seen (and the same one again) changes nothing.
    const before = calls("clients.list");
    for (let i = 0; i < 2; i++) {
      lib.emit({
        event: "client.pairingResolved",
        at: new Date().toISOString(),
        requestId: "pr_unknown",
        outcome: "expired",
      });
    }
    await tick();
    await tick();
    expect(calls("clients.list")).toBe(before + 2);
    expect(store.getSnapshot().current?.requestId).toBe(shown);
    expect(calls("clients.answerPairing")).toBe(0);
  });

  it("the shown request never leaves `current` while pending, so its panel never re-arms", async () => {
    // The panel re-arms when `current` stops being its request, even for one snapshot. Every
    // hint and read is run while it is shown, and every snapshot in between is checked.
    const { lib, ask } = setup();
    const { client, refuse } = counting(lib);
    const store = new PairingStore(client);
    await store.start();
    ask("Claude Desktop");
    await tick();
    await tick();
    const shown = store.getSnapshot().current?.requestId;
    expect(shown).toBeDefined();
    const seen: (string | undefined)[] = [];
    store.subscribe(() => seen.push(store.getSnapshot().current?.requestId));
    await store.poll();
    await store.reactivate();
    lib.reconnect();
    await tick();
    ask("Cursor"); // another app asking: its event reads the list again
    await tick();
    await tick();
    refuse("retryable");
    await store.refresh();
    refuse(false);
    // Reads that overlap, the later one finishing first.
    await Promise.all([store.refresh(), store.poll(), store.refresh()]);
    expect(seen.length).toBeGreaterThanOrEqual(6);
    expect(new Set(seen)).toEqual(new Set([shown]));
    expect(store.getSnapshot().pending.map((r) => r.name)).toEqual(["Claude Desktop", "Cursor"]);
  });

  it("stops listening when disposed", async () => {
    const { store, ask, lib } = setup();
    await store.start();
    let calls = 0;
    store.subscribe(() => calls++);
    store.dispose();
    ask("Claude Desktop");
    lib.connect({ kind: "agent", name: "Other agent" });
    await tick();
    expect(calls).toBe(0);
  });
});
