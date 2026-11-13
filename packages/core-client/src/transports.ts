import type { Event, RequestEnvelope, ResponseEnvelope } from "@squurl/api/types";
import type { Transport } from "./client.ts";

/**
 * A core that runs in the same JavaScript realm, such as the mock core. It takes request envelopes
 * (not yet validated) and answers with response envelopes; it never throws for a bad request.
 */
export interface CoreHandler {
  handle(request: unknown): Promise<ResponseEnvelope>;
  subscribe(handler: (event: Event) => void): () => void;
}

export interface InProcessOptions {
  /**
   * Copy every message through JSON, as a real transport would, so a value that cannot cross the
   * wire (undefined in an array, a Date, a shared object) fails here first. Default true.
   */
  serialize?: boolean;
}

export function inProcessTransport(core: CoreHandler, options: InProcessOptions = {}): Transport {
  const copy =
    options.serialize === false ? <T>(v: T) => v : <T>(v: T): T => JSON.parse(JSON.stringify(v));
  return {
    send: async (request) => copy(await core.handle(copy(request))),
    subscribe: (handler) => core.subscribe((event) => handler(copy(event))),
  };
}

/**
 * The page side of the app's web view bridge, installed by the shell before the page loads.
 * Assumption until the shell lane's BRIDGE.md lands on main: `request` takes one request envelope
 * as a JSON string and resolves with one response envelope as a JSON string (it rejects only when
 * the bridge itself fails); `subscribe` calls the handler with each event as a JSON string (an
 * already-parsed object is accepted too) and may return an unsubscribe function.
 */
export interface SquurlBridge {
  request(json: string): Promise<string>;
  subscribe(handler: (event: string | Event) => void): (() => void) | undefined;
}

declare global {
  interface Window {
    squurlBridge?: SquurlBridge;
  }
}

function notRunning(request: RequestEnvelope, message: string): ResponseEnvelope {
  return {
    status: "error",
    id: request.id,
    error: { code: "APP_NOT_RUNNING", message, retryable: true },
  };
}

/** Talks to the native core through `window.squurlBridge` (or the bridge passed in). */
export function bridgeTransport(
  bridge: SquurlBridge | undefined = (globalThis as { squurlBridge?: SquurlBridge }).squurlBridge,
): Transport {
  const handlers = new Set<(event: Event) => void>();
  let stop: (() => void) | undefined;
  let subscribed = false;

  const ensureSubscribed = () => {
    if (subscribed || !bridge) return;
    subscribed = true;
    stop =
      bridge.subscribe((raw) => {
        let event: Event;
        try {
          event = typeof raw === "string" ? (JSON.parse(raw) as Event) : raw;
        } catch {
          return; // a malformed event is dropped; requests carry their own errors
        }
        for (const h of [...handlers]) h(event);
      }) ?? undefined;
  };

  return {
    async send(request) {
      if (!bridge) return notRunning(request, "Open Squurl to continue: the bridge is missing.");
      let reply: string;
      try {
        reply = await bridge.request(JSON.stringify(request));
      } catch (error) {
        return notRunning(request, `The bridge failed: ${String(error)}`);
      }
      return JSON.parse(reply) as ResponseEnvelope;
    },
    subscribe(handler) {
      handlers.add(handler);
      ensureSubscribed();
      return () => {
        handlers.delete(handler);
        if (handlers.size === 0 && stop) {
          stop();
          stop = undefined;
          subscribed = false;
        }
      };
    },
  };
}
