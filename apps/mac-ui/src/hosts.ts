// The two hosts the interface can run in: the Mac app's real core through the bridge, or the
// sample library (the mock core in a worker). Only this app touches transports and
// window.squurlBridge.

import type { Event, RequestEnvelope, ResponseEnvelope } from "@squurl/api/types";
import type { HostFiles, HostIntake, HostServices } from "@squurl/app";
import { sampleHost } from "@squurl/app/sample";
import {
  type CoreClient,
  createCoreClient,
  type SquurlBridge,
  type Transport,
} from "@squurl/core-client";
import { envelopeTransport } from "./envelope.ts";
import { macMediaUrl } from "./media.ts";
import type { FromWorker, ToWorker } from "./mock-worker.ts";

export interface Boot {
  client: CoreClient;
  host: HostServices;
  /** The sample library's item count: the Inbox count is skipped when it is large. */
  items?: number;
  /** Adds a note as another client (sample library only); for tests and demos. */
  agentAdd?(text: string): void;
}

interface Paths {
  paths: string[];
  /** A pasted image the shell wrote to a temporary file; released once it is added. */
  release: string | null;
}

/**
 * Files in by path (BRIDGE.md, "Files in"): the shell names the dropped, chosen or pasted files
 * and the interface adds them with `items.add` file inputs, so no file is read into JavaScript.
 */
export function macIntake(bridge: SquurlBridge): HostIntake {
  const ask = async (command: string): Promise<HostFiles> => {
    const { paths, release } = JSON.parse(await bridge.request(command, "{}")) as Paths;
    return {
      paths,
      done: () => {
        if (release) {
          void bridge.request("shell.releasePasted", JSON.stringify({ release })).catch(() => {});
        }
      },
    };
  };
  return {
    drop: () => ask("shell.takeDrop"),
    paste: () => ask("shell.pasteFiles"),
    choose: () => ask("shell.chooseFiles"),
  };
}

/** Media, Quick Look and file intake through the shell (BRIDGE.md). */
export function macHost(bridge: SquurlBridge): HostServices {
  const call = (command: string, payload: unknown) =>
    bridge.request(command, JSON.stringify(payload)).catch(() => {});
  return {
    windowControls: true,
    mediaUrl: macMediaUrl,
    quickLook: (ids, index) =>
      void call("shell.quickLook", {
        items: ids.map((id) => ({ id, variant: "original" })),
        index,
      }),
    closeQuickLook: () => void call("shell.quickLook", { items: [] }),
    intake: macIntake(bridge),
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

/** True only when the app was started with the explicit sample switch (`--sample-library`). */
export async function sampleRequested(bridge: SquurlBridge): Promise<boolean> {
  try {
    const info = JSON.parse(await bridge.request("shell.info", "{}")) as {
      sampleLibrary?: unknown;
    };
    return info.sampleLibrary === true;
  } catch {
    return false;
  }
}

/**
 * In the Mac app, the real core through the bridge; the sample library only when the app was
 * started with the sample switch. A core that fails is never replaced by sample data: its
 * errors reach the interface, which shows its error state. In a browser, the sample library.
 */
export async function boot(): Promise<Boot> {
  const bridge = window.squurlBridge;
  if (!bridge) return sampleBoot(false);
  if (await sampleRequested(bridge)) return sampleBoot(true);
  const client = createCoreClient(envelopeTransport(bridge));
  return { client, host: macHost(bridge) };
}
