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

test("the bridge transport speaks JSON strings both ways", async () => {
  let handler: ((e: string | Event) => void) | undefined;
  const bridge: SquurlBridge = {
    request: async (json) => {
      const r = JSON.parse(json) as RequestEnvelope;
      return JSON.stringify(ok(r.id, { collections: [] }));
    },
    subscribe: (h) => {
      handler = h;
      return () => {
        handler = undefined;
      };
    },
  };
  const api = createApi(createCoreClient(bridgeTransport(bridge)));
  expect(await api.collections.list()).toEqual({ collections: [] });
  const seen = vi.fn();
  const stop = api.client.subscribe(seen);
  handler?.(JSON.stringify(changes));
  handler?.(changes);
  handler?.("not json");
  expect(seen).toHaveBeenCalledTimes(2);
  stop();
  expect(handler).toBeUndefined();
});

test("without a bridge, calls fail with APP_NOT_RUNNING", async () => {
  const api = createApi(createCoreClient(bridgeTransport(undefined)));
  await expect(api.library.info()).rejects.toMatchObject({
    code: "APP_NOT_RUNNING",
    retryable: true,
  });
});
