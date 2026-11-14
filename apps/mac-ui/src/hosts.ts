// The two hosts the interface can run in: the Mac app's bridge, or the sample library (the mock
// core in a worker). Only this app touches transports and window.squurlBridge.

import type { Event, RequestEnvelope, ResponseEnvelope } from "@squurl/api/types";
import type { HostServices } from "@squurl/app";
import { sampleHost } from "@squurl/app/sample";
import {
  bridgeTransport,
  type CoreClient,
  CoreError,
  createCoreClient,
  type SquurlBridge,
  type Transport,
} from "@squurl/core-client";
import type { FromWorker, ToWorker } from "./mock-worker.ts";

export interface Boot {
  client: CoreClient;
  host: HostServices;
  /** The sample library's item count: the Inbox count is skipped when it is large. */
  items?: number;
  /** Adds a note as another client (sample library only); for tests and demos. */
  agentAdd?(text: string): void;
}

/** Media and Quick Look through the shell (BRIDGE.md). */
function macHost(bridge: SquurlBridge): HostServices {
  const call = (command: string, payload: unknown) =>
    bridge.request(command, JSON.stringify(payload)).catch(() => {});
  return {
    windowControls: true,
    // ASSUMPTION: the core serves a "thumb" variant beside "original"; confirm with the core lane.
    mediaUrl: (item, variant) => `squurl-media://media/${item.id}/${variant}`,
    quickLook: (ids, index) =>
      void call("shell.quickLook", {
        items: ids.map((id) => ({ id, variant: "original" })),
        index,
      }),
    closeQuickLook: () => void call("shell.quickLook", { items: [] }),
  };
}

function workerTransport(worker: Worker): Transport {
  const pending = new Map<string, (res: ResponseEnvelope) => void>();
  const handlers = new Set<(event: Event) => void>();
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const parsed = JSON.parse(e.data.json);
    if (e.data.type === "event") {
      for (const h of handlers) h(parsed as Event);
      return;
    }
    const res = parsed as ResponseEnvelope;
    const id = res.id ?? "";
    pending.get(id)?.(res);
    pending.delete(id);
  };
  return {
    send: (request: RequestEnvelope) =>
      new Promise((resolve) => {
        pending.set(request.id, resolve);
        worker.postMessage({ type: "req", json: JSON.stringify(request) } satisfies ToWorker);
      }),
    subscribe: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
}

function sampleBoot(windowControls: boolean): Boot {
  const params = new URLSearchParams(location.search);
  const items = Number(params.get("items") ?? "") || 200;
  const latency = Number(params.get("latency") ?? "") || 0;
  const worker = new Worker(new URL("./mock-worker.ts", import.meta.url), { type: "module" });
  worker.postMessage({ type: "init", items, latency } satisfies ToWorker);
  const { client, host } = sampleHost(createCoreClient(workerTransport(worker)));
  return {
    client,
    host: { ...host, windowControls },
    items,
    agentAdd: (text) => worker.postMessage({ type: "agent-add", text } satisfies ToWorker),
  };
}

/**
 * In the Mac app, the bridge; if the core is not there yet (`unavailable`), the sample library,
 * marked as such. In a browser, the sample library.
 */
export async function boot(): Promise<Boot> {
  const bridge = window.squurlBridge;
  if (!bridge) return sampleBoot(false);
  const client = createCoreClient(bridgeTransport(bridge));
  try {
    await client.call("library.info");
  } catch (error) {
    if (error instanceof CoreError && error.code === "APP_NOT_RUNNING") return sampleBoot(true);
    // Any other error is real: the interface shows it and offers to try again.
  }
  return { client, host: macHost(bridge) };
}
