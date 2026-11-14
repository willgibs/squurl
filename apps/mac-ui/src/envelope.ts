// The Mac app's transport: whole Core API envelopes over the shell bridge (BRIDGE.md, "Core
// requests"). A request envelope goes out as the payload of `core.request` and the response
// envelope comes back as the reply, untouched, so batchId, error details and the request size
// limit behave as over `squurl rpc --stdio`. Events arrive as `core.event`, each payload one
// event envelope, in the order the core sent them.

import type { Event, ResponseEnvelope } from "@squurl/api/types";
import {
  BRIDGE_MAX_IN_FLIGHT,
  bridgeError,
  type SquurlBridge,
  type Transport,
} from "@squurl/core-client";

export const CORE_REQUEST = "core.request";
export const CORE_EVENT = "core.event";

export function envelopeTransport(bridge: SquurlBridge): Transport {
  const handlers = new Set<(event: Event) => void>();
  let stop: (() => void) | null = null;
  let inFlight = 0;
  const waiting: (() => void)[] = [];

  // At most BRIDGE_MAX_IN_FLIGHT requests open, so the shell never has to say `busy`.
  const acquire = (): Promise<void> => {
    if (inFlight < BRIDGE_MAX_IN_FLIGHT) {
      inFlight++;
      return Promise.resolve();
    }
    return new Promise((resolve) => waiting.push(resolve));
  };
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else inFlight--;
  };

  const deliver = (payload: string) => {
    let event: Event;
    try {
      const parsed = JSON.parse(payload) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      if (typeof (parsed as { event?: unknown }).event !== "string") return;
      event = parsed as Event;
    } catch {
      return; // a malformed event is dropped; requests carry their own errors
    }
    for (const h of [...handlers]) h(event);
  };

  return {
    async send(request) {
      await acquire();
      try {
        const reply = await bridge.request(CORE_REQUEST, JSON.stringify(request));
        const response = JSON.parse(reply) as ResponseEnvelope;
        if (!response || typeof response !== "object" || !("status" in response)) {
          throw new Error("the core's reply is not a response envelope");
        }
        return response;
      } catch (error) {
        // The shell itself refused (no library, a bad reply): an API error, never a throw.
        return { status: "error", id: request.id, error: bridgeError(error) };
      } finally {
        release();
      }
    },
    subscribe(handler) {
      handlers.add(handler);
      stop ??= bridge.subscribe(CORE_EVENT, deliver);
      return () => {
        handlers.delete(handler);
        if (handlers.size === 0 && stop) {
          stop();
          stop = null;
        }
      };
    },
  };
}
