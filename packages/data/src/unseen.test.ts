import {
  bridgeTransport,
  type CoreClient,
  createCoreClient,
  inProcessTransport,
  type SquurlBridge,
} from "@squurl/core-client";
import { MockLibrary } from "@squurl/core-mock";
import { expect, it } from "vitest";
import { ActivityStore, ClientsStore, LibraryStore, PairingStore } from "./index.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * The Mac bridge as the page sees it (BRIDGE.md): `core.request` answered by a mock core, events
 * delivered in batches of `[name, payload]` pairs the way the injected script delivers them. While
 * `unseen`, no batch comes; the shell then sends `core.reconnected` first if it could not keep them.
 */
function macBridge(lib: MockLibrary) {
  const inner: CoreClient = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  const listeners = new Map<string, Set<(payload: string) => void>>();
  const sent: string[] = [];
  let unseen = false;
  const deliver = (batch: [string, string][]) => {
    for (const [event, payload] of batch)
      for (const l of [...(listeners.get(event) ?? [])]) l(payload);
  };
  const bridge: SquurlBridge = {
    version: 1,
    async request(_command, payload = "{}") {
      const { id, command, params } = JSON.parse(payload) as {
        id: string;
        command: string;
        params: unknown;
      };
      sent.push(command);
      try {
        const result = await inner.call(command as never, params as never);
        return JSON.stringify({ status: "ok", id, result });
      } catch (error) {
        return JSON.stringify({ status: "error", id, error: (error as { error?: unknown }).error });
      }
    },
    subscribe(event, listener) {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(listener);
      return () => set.delete(listener);
    },
  };
  inner.subscribe((e) => {
    if (!unseen) deliver([["core.event", JSON.stringify(e)]]);
  });
  return {
    client: createCoreClient(bridgeTransport(bridge)),
    sent,
    hide: () => {
      unseen = true;
    },
    showAfterALoss: () => {
      unseen = false;
      deliver([["core.reconnected", "null"]]);
    },
  };
}

it("after a loss, core.reconnected makes each store read again, without a loading state", async () => {
  const lib = new MockLibrary({ items: 3, agentAccess: true });
  const page = macBridge(lib);
  const library = new LibraryStore(page.client, { debounceMs: 0 });
  const pairing = new PairingStore(page.client);
  const stores = [library, new ActivityStore(page.client), new ClientsStore(page.client), pairing];
  await Promise.all(stores.map((s) => s.start()));
  await tick();
  const startedWith = new Set(page.sent);
  const statuses: string[] = [];
  for (const s of stores) {
    s.subscribe(() => {
      const snap = s.getSnapshot() as { status?: string };
      if (snap.status) statuses.push(snap.status);
    });
  }
  const before = library.getSnapshot().collections.length;

  page.hide();
  const other = createCoreClient(inProcessTransport(lib.connect({ kind: "app" })));
  await other.call("collections.create", { name: "Made meanwhile" });
  lib.connect({ kind: "agent", name: "Asked meanwhile", state: "pending" });
  await tick();
  expect(library.getSnapshot().collections.length).toBe(before);
  expect(pairing.getSnapshot().current).toBeNull();

  page.sent.length = 0;
  page.showAfterALoss();
  for (let i = 0; i < 5; i++) await tick();
  expect(library.getSnapshot().collections.length).toBe(before + 1);
  // Decision 4: a pairing request still waiting shows its panel when the window is seen again.
  expect(pairing.getSnapshot().current?.name).toBe("Asked meanwhile");
  // Every read a store made when it loaded is made again; nothing showed a loading state.
  expect([...startedWith].filter((c) => !page.sent.includes(c))).toEqual([]);
  expect(statuses.filter((s) => s !== "ready")).toEqual([]);
  for (const s of stores) s.dispose();
});
