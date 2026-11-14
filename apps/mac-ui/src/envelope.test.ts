import type { Event, RequestEnvelope } from "@squurl/api/types";
import { CoreError, createApi, createCoreClient, type SquurlBridge } from "@squurl/core-client";
import { expect, test, vi } from "vitest";
import { CORE_EVENT, CORE_REQUEST, envelopeTransport } from "./envelope.ts";
import { macIntake, sampleRequested } from "./hosts.ts";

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

/** Answers like the core: the reply is the response envelope for the request it got. */
const echoCore = async (command: string, payload: string) => {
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

test("whole envelopes go out and come back, batchId included", async () => {
  const { bridge, seen } = fakeBridge(echoCore);
  const api = createApi(createCoreClient(envelopeTransport(bridge)));
  const batchId = "bat_01JD3R5V8Q2W6Y9Z0A1B2C3D4E" as never;
  const result = (await api.tags.list({}, { batchId })) as unknown as { seen: RequestEnvelope };
  expect(result.seen).toMatchObject({ v: 1, command: "tags.list", params: {}, batchId });
  expect(seen).toHaveLength(1);
  expect(JSON.parse(seen[0]?.[1] ?? "")).toEqual(result.seen);
});

test("core errors arrive whole, issues and all", async () => {
  const { bridge } = fakeBridge(echoCore);
  const api = createApi(createCoreClient(envelopeTransport(bridge)));
  const error = (await api.items.get({ ids: [] }).catch((e) => e)) as CoreError;
  expect(error).toBeInstanceOf(CoreError);
  expect(error.code).toBe("INVALID");
  expect(error.error.issues).toEqual([{ path: "$.params.ids", message: "too small" }]);
});

test("a shell refusal or a bad reply is an API error, never a throw from send", async () => {
  const reject = (code: string) => Object.assign(new Error(code), { code });
  let next: () => Promise<string> = async () => {
    throw reject("unavailable");
  };
  const { bridge } = fakeBridge(() => next());
  const transport = envelopeTransport(bridge);
  const request = { v: 1, id: "r1", command: "library.info", params: {} } as RequestEnvelope;
  expect(await transport.send(request)).toMatchObject({
    status: "error",
    id: "r1",
    error: { code: "APP_NOT_RUNNING" },
  });
  next = async () => "{not json";
  expect(await transport.send(request)).toMatchObject({ error: { code: "INTERNAL" } });
  next = async () => "null";
  expect(await transport.send(request)).toMatchObject({ error: { code: "INTERNAL" } });
});

test("events arrive in order from core.event; malformed ones are dropped", () => {
  const { bridge, emit, listeners } = fakeBridge(echoCore);
  const client = createCoreClient(envelopeTransport(bridge));
  const got: Event[] = [];
  const stop = client.subscribe((e) => got.push(e));
  const changes = (seq: number) =>
    JSON.stringify({ event: "changes", cursor: { epoch: "e", seq }, itemIds: [] });
  emit(CORE_EVENT, changes(1));
  emit(CORE_EVENT, "not json");
  emit(CORE_EVENT, JSON.stringify({ cursor: 3 }));
  emit(CORE_EVENT, changes(2));
  emit("changes", changes(9)); // the old per-name channel is not listened to
  expect(got.map((e) => (e as { cursor: { seq: number } }).cursor.seq)).toEqual([1, 2]);
  stop();
  expect(listeners.get(CORE_EVENT)?.size).toBe(0);
});

test("at most 256 requests are in flight", async () => {
  let open = 0;
  let peak = 0;
  const { bridge } = fakeBridge(async (c, p) => {
    open++;
    peak = Math.max(peak, open);
    await new Promise((r) => setTimeout(r, 1));
    open--;
    return echoCore(c, p);
  });
  const client = createCoreClient(envelopeTransport(bridge));
  await Promise.all(Array.from({ length: 600 }, () => client.call("library.info")));
  expect(peak).toBe(256);
});

test("the sample library only with the explicit switch", async () => {
  const info = (sampleLibrary: unknown) =>
    fakeBridge(async () => JSON.stringify({ frameRateOverride: "applied", sampleLibrary })).bridge;
  expect(await sampleRequested(info(true))).toBe(true);
  expect(await sampleRequested(info(false))).toBe(false);
  expect(await sampleRequested(info(undefined))).toBe(false);
  const failing = fakeBridge(async () => {
    throw Object.assign(new Error("x"), { code: "failed" });
  }).bridge;
  expect(await sampleRequested(failing)).toBe(false);
});

test("intake asks the shell for paths and releases a pasted temporary file", async () => {
  const { bridge, seen } = fakeBridge(async (command) => {
    if (command === "shell.pasteFiles") {
      return JSON.stringify({ paths: ["/tmp/x/Pasted image.png"], release: "tok-1" });
    }
    return JSON.stringify({ paths: [], release: null });
  });
  const intake = macIntake(bridge);
  const pasted = await intake.paste();
  expect(pasted.paths).toEqual(["/tmp/x/Pasted image.png"]);
  pasted.done?.();
  const dropped = await intake.drop();
  expect(dropped.paths).toEqual([]);
  dropped.done?.();
  await vi.waitFor(() =>
    expect(seen).toContainEqual(["shell.releasePasted", JSON.stringify({ release: "tok-1" })]),
  );
  expect(seen.filter(([c]) => c === "shell.releasePasted")).toHaveLength(1);
});
