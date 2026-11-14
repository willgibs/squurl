import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { describe, expect, it } from "vitest";
import { PairingStore, scopesFor } from "./index.ts";

function setup() {
  const lib = new MockLibrary({ items: 0, seed: 1 });
  const client = createCoreClient(inProcessTransport(lib.connect()), { validate: true });
  const store = new PairingStore(client);
  const ask = (name: string) => lib.connect({ kind: "agent", name, state: "pending" });
  return { lib, client, store, ask };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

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

  it("refuses a second answer while one is in flight", async () => {
    const { store, ask } = setup();
    ask("First");
    ask("Second");
    await store.start();
    const [a, b] = store.getSnapshot().pending;
    const first = store.answer(a?.requestId ?? "", { allow: false });
    await expect(store.answer(b?.requestId ?? "", { allow: false })).rejects.toThrow();
    await first;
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
