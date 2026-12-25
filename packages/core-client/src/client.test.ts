import { MAX_REQUEST_BYTES } from "@squurl/api";
import type { Event, MoveID, RequestEnvelope, ResponseEnvelope } from "@squurl/api/types";
import { expect, test, vi } from "vitest";
import {
  bridgeTransport,
  CORE_EVENT,
  CORE_RECONNECTED,
  CORE_REQUEST,
  CoreError,
  type CoreHandler,
  createApi,
  createCoreClient,
  inProcessTransport,
  isCoreClient,
  OPENED_EVENT,
  OPENED_REQUEST,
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
  const seen: [string, string][] = [];
  const bridge: SquurlBridge = {
    version: 1,
    request: (command, payload = "{}") => {
      seen.push([command, payload]);
      return reply(command, payload);
    },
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
  return { bridge, emit, listeners, seen };
}

/** Answers like the app's core session: the reply is the response envelope for the request. */
const envelopeCore = async (command: string, payload: string) => {
  expect(command).toBe(CORE_REQUEST);
  const request = JSON.parse(payload) as RequestEnvelope;
  if (request.command === "items.get") {
    return JSON.stringify({
      status: "error",
      id: request.id,
      error: {
        code: "INVALID",
        message: "bad",
        issues: [{ path: "$.params.ids", message: "too small" }],
      },
    });
  }
  return JSON.stringify({ status: "ok", id: request.id, result: { seen: request } });
};

test("the bridge carries whole envelopes both ways, batchId included", async () => {
  const { bridge, seen } = fakeBridge(envelopeCore);
  const api = createApi(createCoreClient(bridgeTransport(bridge)));
  const batchId = "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as never;
  const result = (await api.tags.list({}, { batchId })) as unknown as { seen: RequestEnvelope };
  expect(result.seen).toMatchObject({ v: 1, command: "tags.list", params: {}, batchId });
  expect(seen).toHaveLength(1);
  expect(JSON.parse(seen[0]?.[1] ?? "")).toEqual(result.seen);
});

test("core errors arrive whole through the bridge, issues and all", async () => {
  const { bridge } = fakeBridge(envelopeCore);
  const api = createApi(createCoreClient(bridgeTransport(bridge)));
  const error = (await api.items.get({ ids: [] }).catch((e) => e)) as CoreError;
  expect(error).toBeInstanceOf(CoreError);
  expect(error.code).toBe("INVALID");
  expect(error.error.issues).toEqual([{ path: "$.params.ids", message: "too small" }]);
});

test("a shell refusal or a bad reply is an error envelope, never a throw from send", async () => {
  const reject = (code: string) => Object.assign(new Error(code), { code });
  let next: () => Promise<string> = async () => {
    throw reject("unavailable");
  };
  const { bridge } = fakeBridge(() => next());
  const transport = bridgeTransport(bridge);
  const request = { v: 1, id: "r1", command: "library.info", params: {} } as RequestEnvelope;
  expect(await transport.send(request)).toMatchObject({
    status: "error",
    id: "r1",
    error: { code: "APP_NOT_RUNNING", retryable: true },
  });
  next = async () => {
    throw reject("busy");
  };
  expect(await transport.send(request)).toMatchObject({
    error: { code: "LIBRARY_LOCKED", retryable: true },
  });
  next = async () => "{not json";
  expect(await transport.send(request)).toMatchObject({ error: { code: "INTERNAL" } });
  next = async () => "null";
  expect(await transport.send(request)).toMatchObject({ error: { code: "INTERNAL" } });
});

test("bridge events arrive in order from core.event; malformed ones are dropped", () => {
  const { bridge, emit, listeners } = fakeBridge(envelopeCore);
  const client = createCoreClient(bridgeTransport(bridge));
  const got: Event[] = [];
  const stop = client.subscribe((e) => got.push(e));
  const at = (seq: number) =>
    JSON.stringify({ event: "changes", cursor: { epoch: "e", seq }, itemIds: [] });
  emit(CORE_EVENT, at(1));
  for (const bad of ["not json", "null", "5", '"x"', "[1]", JSON.stringify({ cursor: 3 })]) {
    expect(() => emit(CORE_EVENT, bad)).not.toThrow();
  }
  emit(CORE_EVENT, at(2));
  emit("changes", at(9)); // the old per-name channel is not listened to
  expect(got.map((e) => (e as { cursor: { seq: number } }).cursor.seq)).toEqual([1, 2]);
  stop();
  expect(listeners.get(CORE_EVENT)?.size).toBe(0);
});

test("a collection file that is looked around in is asked by its move, and hears of itself alone", async () => {
  const seen: [string, string][] = [];
  const { bridge, emit } = fakeBridge(async (command, payload) => {
    seen.push([command, payload]);
    return envelopeCore(CORE_REQUEST, (JSON.parse(payload) as { request: string }).request);
  });
  const mine = "mov_01J00000000000000000000001" as MoveID;
  const client = createCoreClient(bridgeTransport(bridge, mine));
  const got: Event[] = [];
  client.subscribe((e) => got.push(e));
  await client.call("collections.list");
  expect(seen.map(([command]) => command)).toEqual([OPENED_REQUEST]);
  const sent = JSON.parse(seen[0]?.[1] ?? "") as { move: string; request: string };
  expect(sent.move).toBe(mine);
  expect(JSON.parse(sent.request)).toMatchObject({ command: "collections.list" });
  const event = { event: "changes", cursor: { epoch: "e", seq: 1 }, itemIds: [] };
  emit(OPENED_EVENT, JSON.stringify({ move: "mov_01J00000000000000000000002", event }));
  emit(CORE_EVENT, JSON.stringify(event));
  for (const bad of ["null", "5", JSON.stringify({ move: mine }), JSON.stringify(event)])
    expect(() => emit(OPENED_EVENT, bad)).not.toThrow();
  expect(got).toEqual([]);
  emit(OPENED_EVENT, JSON.stringify({ move: mine, event }));
  expect(got).toEqual([event]);
});

test("the bridge keeps at most 256 requests in flight", async () => {
  let open = 0;
  let peak = 0;
  const { bridge } = fakeBridge(async (c, p) => {
    open++;
    peak = Math.max(peak, open);
    await new Promise((r) => setTimeout(r, 1));
    open--;
    return envelopeCore(c, p);
  });
  const client = createCoreClient(bridgeTransport(bridge));
  await Promise.all(Array.from({ length: 600 }, () => client.call("library.info")));
  expect(peak).toBe(256);
});

test("without a bridge, calls fail with APP_NOT_RUNNING", async () => {
  const api = createApi(createCoreClient(bridgeTransport(undefined)));
  await expect(api.library.info()).rejects.toMatchObject({
    code: "APP_NOT_RUNNING",
    retryable: true,
  });
});

test("transports refuse a request envelope over MAX_REQUEST_BYTES before sending", async () => {
  const junk = "é".repeat(MAX_REQUEST_BYTES / 2); // 2 bytes each in UTF-8: just over the limit
  const core = echoCore();
  const inProcess = createCoreClient(inProcessTransport(core));
  const tooBig = { code: "INVALID", error: { issues: [{ path: "$" }] } };
  await expect(inProcess.call("tags.list", { junk } as never)).rejects.toMatchObject(tooBig);
  expect(core.seen).toHaveLength(0);
  const sent = vi.fn(envelopeCore);
  const viaBridge = createCoreClient(bridgeTransport(fakeBridge(sent).bridge));
  await expect(viaBridge.call("tags.list", { junk } as never)).rejects.toMatchObject(tooBig);
  expect(sent).not.toHaveBeenCalled();
  expect(await viaBridge.call("tags.list", { junk: "x".repeat(1000) } as never)).toMatchObject({
    seen: { command: "tags.list" },
  });
});

test("the bridge reports a reconnect after APP_NOT_RUNNING and on core.reconnected", async () => {
  let up = false;
  const { bridge, emit, listeners } = fakeBridge(async (c, p) => {
    if (!up) throw Object.assign(new Error("unavailable"), { code: "unavailable" });
    return envelopeCore(c, p);
  });
  const client = createCoreClient(bridgeTransport(bridge));
  const seen = vi.fn();
  const stop = client.onReconnect?.(seen);
  await client.call("tags.list").catch(() => {});
  await client.call("tags.list").catch(() => {});
  expect(seen).not.toHaveBeenCalled();
  up = true;
  await client.call("tags.list");
  await client.call("tags.list");
  expect(seen).toHaveBeenCalledTimes(1);
  emit(CORE_RECONNECTED, "{}");
  expect(seen).toHaveBeenCalledTimes(2);
  stop?.();
  expect(listeners.get(CORE_RECONNECTED)?.size).toBe(0);
});

test("an in-process core's reconnects pass through; without one onReconnect is inert", () => {
  const core = echoCore();
  expect(createCoreClient(inProcessTransport(core)).onReconnect?.(() => {})).toBeTypeOf("function");
  const handlers = new Set<() => void>();
  const client = createCoreClient(
    inProcessTransport({
      ...core,
      onReconnect: (h) => {
        handlers.add(h);
        return () => handlers.delete(h);
      },
    }),
  );
  const seen = vi.fn();
  client.onReconnect?.(seen);
  for (const h of handlers) h();
  expect(seen).toHaveBeenCalledTimes(1);
});
