import { MAX_REQUEST_BYTES } from "@squurl/api";
import type { Event, RequestEnvelope, ResponseEnvelope } from "@squurl/api/types";
import { expect, test, vi } from "vitest";
import {
  bridgeTransport,
  CoreError,
  type CoreHandler,
  createApi,
  createCoreClient,
  inProcessTransport,
  isCoreClient,
  type SquurlBridge,
} from "./index.ts";

const ok = (id: string, result: unknown): ResponseEnvelope => ({ status: "ok", id, result });

function echoCore(): CoreHandler & { seen: RequestEnvelope[]; emit(e: Event): void } {
  const handlers = new Set<(e: Event) => void>();
  const seen: RequestEnvelope[] = [];
  return {
    seen,
    async handle(request) {
      const r = request as RequestEnvelope;
      seen.push(r);
      if (r.command === "items.get") {
        return { status: "error", id: r.id, error: { code: "NOT_FOUND", message: "gone" } };
      }
      return ok(r.id, { tags: [] });
    },
    subscribe(h) {
      handlers.add(h);
      return () => handlers.delete(h);
    },
    emit(e) {
      for (const h of handlers) h(e);
    },
  };
}

const changes: Event = {
  event: "changes",
  at: "2026-11-13T09:00:00.000Z",
  cursor: { epoch: "e", seq: 1 },
  entities: ["item"],
  itemIds: [],
  truncated: false,
  clientId: "cli_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as never,
  activityId: "act_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as never,
};

test("typed helpers send envelopes and unwrap results and errors", async () => {
  const core = echoCore();
  const client = createCoreClient(inProcessTransport(core));
  expect(isCoreClient(client)).toBe(true);
  const api = createApi(client);
  expect(await api.tags.list()).toEqual({ tags: [] });
  expect(core.seen[0]).toMatchObject({ v: 1, command: "tags.list", params: {} });
  await api.tags.list({}, { batchId: "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as never });
  expect(core.seen[1]?.batchId).toBe("bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E");
  const error = await api.items
    .get({ ids: ["itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as never] })
    .catch((e) => e);
  expect(error).toBeInstanceOf(CoreError);
  expect(error.code).toBe("NOT_FOUND");
});

test("validation catches bad params before they leave", async () => {
  const core = echoCore();
  const api = createApi(createCoreClient(inProcessTransport(core), { validate: true }));
  await expect(api.items.get({ ids: [] })).rejects.toMatchObject({ code: "INVALID" });
  expect(core.seen).toHaveLength(0);
});

test("unknown commands fail before sending, with validation off and on", async () => {
  for (const validate of [false, true]) {
    const core = echoCore();
    const client = createCoreClient(inProcessTransport(core), { validate });
    for (const name of ["items.nope", "toString", "__proto__", "constructor"]) {
      const call = client.call as (c: string, p?: unknown) => Promise<unknown>;
      await expect(call(name, {})).rejects.toMatchObject({ code: "UNKNOWN_COMMAND" });
    }
    expect(core.seen).toHaveLength(0);
    // A known command behaves the same either way when params and result are valid.
    expect(await createApi(client).tags.list()).toEqual({ tags: [] });
  }
});

test("validation also checks results; without it they pass through", async () => {
  const bad: CoreHandler = {
    handle: async (r) => ok((r as RequestEnvelope).id, { tags: "nope" }),
    subscribe: () => () => {},
  };
  const checked = createApi(createCoreClient(inProcessTransport(bad), { validate: true }));
  await expect(checked.tags.list()).rejects.toMatchObject({ code: "INTERNAL" });
  const loose = createApi(createCoreClient(inProcessTransport(bad)));
  expect(await loose.tags.list()).toEqual({ tags: "nope" });
});

test("events reach subscribers and api.on filters by kind", () => {
  const core = echoCore();
  const api = createApi(createCoreClient(inProcessTransport(core)));
  const all = vi.fn();
  const only = vi.fn();
  const stop = api.client.subscribe(all);
  api.on("job.progress", only);
  core.emit(changes);
  expect(all).toHaveBeenCalledWith(changes);
  expect(only).not.toHaveBeenCalled();
  stop();
  core.emit(changes);
  expect(all).toHaveBeenCalledTimes(1);
});

function fakeBridge(reply: (command: string, payload: string) => Promise<string>) {
  const listeners = new Map<string, Set<(p: string) => void>>();
  const bridge: SquurlBridge = {
    version: 1,
    request: (command, payload = "{}") => reply(command, payload),
    subscribe: (event, listener) => {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
      return () => set.delete(listener);
    },
  };
  const emit = (event: string, payload: string) => {
    for (const l of listeners.get(event) ?? []) l(payload);
  };
  return { bridge, emit, listeners };
}

test("the bridge sends the command and params as JSON and parses the result", async () => {
  const seen: [string, string][] = [];
  const { bridge } = fakeBridge(async (command, payload) => {
    seen.push([command, payload]);
    return JSON.stringify({ collections: [] });
  });
  const api = createApi(createCoreClient(bridgeTransport(bridge)));
  expect(await api.collections.list()).toEqual({ collections: [] });
  expect(seen).toEqual([["collections.list", "{}"]]);
  await expect(
    api.tags.list({}, { batchId: "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as never }),
  ).rejects.toMatchObject({ code: "INVALID" });
});

test("bridge events arrive per name and stop when the last subscriber leaves", () => {
  const { bridge, emit, listeners } = fakeBridge(async () => "{}");
  const api = createApi(createCoreClient(bridgeTransport(bridge)));
  const seen = vi.fn();
  const stop = api.client.subscribe(seen);
  emit("changes", JSON.stringify(changes));
  const { event: _e, ...withoutName } = changes;
  emit("changes", JSON.stringify(withoutName));
  emit("changes", "not json");
  expect(seen).toHaveBeenCalledTimes(2);
  expect(seen.mock.calls[1]?.[0]).toMatchObject({ event: "changes" });
  stop();
  expect(listeners.get("changes")?.size).toBe(0);
});

test("bridge rejections map to API codes; core codes pass through", async () => {
  const reject = (code: string, message: string) => Object.assign(new Error(message), { code });
  let next: Error = reject("NOT_FOUND", "gone");
  const { bridge } = fakeBridge(async () => {
    throw next;
  });
  const api = createApi(createCoreClient(bridgeTransport(bridge, { busyRetries: 0 })));
  await expect(api.library.info()).rejects.toMatchObject({ code: "NOT_FOUND", message: "gone" });
  next = reject("unavailable", "no core yet");
  await expect(api.library.info()).rejects.toMatchObject({ code: "APP_NOT_RUNNING" });
  next = reject(
    "INVALID",
    JSON.stringify({ message: "bad", issues: [{ path: "$", message: "x" }] }),
  );
  await expect(api.library.info()).rejects.toMatchObject({
    code: "INVALID",
    message: "bad",
    error: { issues: [{ path: "$", message: "x" }] },
  });
  next = reject("busy", "256 in flight");
  await expect(api.library.info()).rejects.toMatchObject({
    code: "LIBRARY_LOCKED",
    retryable: true,
  });
});

test("the bridge keeps at most 256 requests in flight and retries busy", async () => {
  let open = 0;
  let peak = 0;
  let busyOnce = true;
  const { bridge } = fakeBridge(async () => {
    if (busyOnce) {
      busyOnce = false;
      throw Object.assign(new Error("busy"), { code: "busy" });
    }
    open++;
    peak = Math.max(peak, open);
    await new Promise((r) => setTimeout(r, 1));
    open--;
    return "{}";
  });
  const client = createCoreClient(bridgeTransport(bridge));
  await Promise.all(Array.from({ length: 600 }, () => client.call("library.info")));
  expect(peak).toBeLessThanOrEqual(256);
  expect(peak).toBeGreaterThan(100);
});

test("without a bridge, calls fail with APP_NOT_RUNNING", async () => {
  const api = createApi(createCoreClient(bridgeTransport(undefined)));
  await expect(api.library.info()).rejects.toMatchObject({
    code: "APP_NOT_RUNNING",
    retryable: true,
  });
});

test("retryable core codes stay retryable through the bridge; bad replies are INTERNAL", async () => {
  let reply: () => Promise<string> = async () => {
    throw Object.assign(new Error("migrating"), { code: "LIBRARY_LOCKED" });
  };
  const { bridge } = fakeBridge(() => reply());
  const api = createApi(createCoreClient(bridgeTransport(bridge)));
  await expect(api.library.info()).rejects.toMatchObject({
    code: "LIBRARY_LOCKED",
    retryable: true,
  });
  reply = async () => "{not json";
  await expect(api.library.info()).rejects.toMatchObject({ code: "INTERNAL" });
});

test("bridge events that are not JSON objects are dropped, not thrown", () => {
  const { bridge, emit } = fakeBridge(async () => "{}");
  const seen = vi.fn();
  createCoreClient(bridgeTransport(bridge)).subscribe(seen);
  for (const payload of ["null", "5", '"x"', "[1]"]) {
    expect(() => emit("changes", payload)).not.toThrow();
  }
  expect(seen).not.toHaveBeenCalled();
});

test("transports refuse a request envelope over MAX_REQUEST_BYTES before sending", async () => {
  const junk = "é".repeat(MAX_REQUEST_BYTES / 2); // 2 bytes each in UTF-8: just over the limit
  const core = echoCore();
  const inProcess = createCoreClient(inProcessTransport(core));
  const tooBig = { code: "INVALID", error: { issues: [{ path: "$" }] } };
  await expect(inProcess.call("tags.list", { junk } as never)).rejects.toMatchObject(tooBig);
  expect(core.seen).toHaveLength(0);
  const sent = vi.fn(async () => "{}");
  const viaBridge = createCoreClient(bridgeTransport(fakeBridge(sent).bridge));
  await expect(viaBridge.call("tags.list", { junk } as never)).rejects.toMatchObject(tooBig);
  expect(sent).not.toHaveBeenCalled();
  expect(await viaBridge.call("tags.list", { junk: "x".repeat(1000) } as never)).toEqual({});
});
