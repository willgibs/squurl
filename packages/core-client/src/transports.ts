import { requestTooLarge } from "@squurl/api/limits-first";
import type { ApiError, Event, MoveID, ResponseEnvelope } from "@squurl/api/types";
import type { Transport } from "./client.ts";

/**
 * A core that runs in the same JavaScript realm, such as the mock core. It takes request envelopes
 * (not yet validated) and answers with response envelopes; it never throws for a bad request.
 */
export interface CoreHandler {
  handle(request: unknown): Promise<ResponseEnvelope>;
  subscribe(handler: (event: Event) => void): () => void;
  onReconnect?(handler: () => void): () => void;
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
    send: async (request) => {
      const tooLarge = requestTooLarge(JSON.stringify(request));
      if (tooLarge) return { status: "error", id: request.id, error: tooLarge };
      return copy(await core.handle(copy(request)));
    },
    subscribe: (handler) => core.subscribe((event) => handler(copy(event))),
    ...(core.onReconnect ? { onReconnect: core.onReconnect.bind(core) } : {}),
  };
}

/**
 * The page side of the app's web view bridge (native/Sources/SquurlShell/BRIDGE.md), installed
 * by the shell at document start. `request` sends a command name and a JSON string payload and
 * resolves with the reply as a JSON string, or rejects with a `SquurlBridgeError` (`code`,
 * `message`). `subscribe` listens to one event name and gets its payload as a JSON string.
 */
export interface SquurlBridge {
  readonly version: 1;
  request(command: string, payload?: string): Promise<string>;
  subscribe(event: string, listener: (payload: string) => void): () => void;
}

declare global {
  interface Window {
    squurlBridge?: SquurlBridge;
  }
}

/** Every event name, from the core and the app-level service; the bridge subscribes by name. */
const EVENTS = {
  changes: true,
  "job.progress": true,
  "agent.activity": true,
  "board.changed": true,
  "media.ready": true,
  "analysis.ready": true,
  "client.presence": true,
  "client.pairingRequested": true,
  "client.pairingResolved": true,
  "inbox.arrived": true,
  "move.changed": true,
  "place.changed": true,
} as const satisfies Record<Event["event"], true>;
export const EVENT_NAMES = Object.keys(EVENTS) as readonly Event["event"][];

/** At most this many bridge requests may be unanswered; the shell refuses more with `busy`. */
export const BRIDGE_MAX_IN_FLIGHT = 256;

const API_CODES = new Set<string>([
  "INVALID",
  "UNKNOWN_COMMAND",
  "NOT_FOUND",
  "CONFLICT",
  "SCOPE_DENIED",
  "CURSOR_EXPIRED",
  "LIBRARY_LOCKED",
  "APP_NOT_RUNNING",
  "INTERNAL",
]);

/** Shell-level rejection codes (lowercase) mapped onto API error codes. */
const BRIDGE_CODES: Record<string, { code: ApiError["code"]; retryable?: boolean }> = {
  bad_request: { code: "INVALID" },
  unknown_command: { code: "UNKNOWN_COMMAND" },
  unavailable: { code: "APP_NOT_RUNNING", retryable: true },
  busy: { code: "LIBRARY_LOCKED", retryable: true },
  forbidden: { code: "INTERNAL" },
  failed: { code: "INTERNAL" },
};

/** Turns a bridge rejection into an API error. A core error passes through with its own code. */
export function bridgeError(error: unknown): ApiError {
  const e = error as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === "string" ? e.code : "failed";
  let message = typeof e?.message === "string" ? e.message : String(error);
  let extra: Partial<ApiError> = {};
  // A core may put the whole API error, issues and details included, in the message as JSON.
  if (message.startsWith("{")) {
    try {
      const parsed = JSON.parse(message) as Partial<ApiError>;
      if (typeof parsed.message === "string") message = parsed.message;
      extra = {
        ...(parsed.issues ? { issues: parsed.issues } : {}),
        ...(parsed.details ? { details: parsed.details } : {}),
        ...(parsed.retryable !== undefined ? { retryable: parsed.retryable } : {}),
      };
    } catch {
      // a plain message that happens to start with a brace
    }
  }
  if (API_CODES.has(code)) {
    // The contract makes these retryable even when the core sends only a code and a message.
    const retryable = code === "LIBRARY_LOCKED" || code === "APP_NOT_RUNNING";
    return {
      code: code as ApiError["code"],
      message,
      ...(retryable ? { retryable: true } : {}),
      ...extra,
    };
  }
  const mapped = BRIDGE_CODES[code] ?? { code: "INTERNAL" as const };
  return {
    code: mapped.code,
    message: `${code}: ${message}`,
    ...(mapped.retryable ? { retryable: true } : {}),
    ...extra,
    details: { bridgeCode: code, ...(extra.details ?? {}) },
  };
}

/** The bridge command that carries a whole request envelope to the app's core session. */
export const CORE_REQUEST = "core.request";
/** The bridge event that carries each event envelope from the app's core session, in order. */
export const CORE_EVENT = "core.event";
/**
 * The same two for a collection file that is looked around in (BRIDGE.md, "A collection file"): the
 * envelope goes and comes beside the id of its move.
 */
export const OPENED_REQUEST = "opened.request";
export const OPENED_EVENT = "opened.event";
/**
 * The bridge event the shell sends, with any payload, when the app's core session is back after
 * it was lost (a library reopened, the core restarted). The transport also counts a reply after
 * APP_NOT_RUNNING as coming back, so a shell that never sends this still reconnects stores.
 */
export const CORE_RECONNECTED = "core.reconnected";

/**
 * The Mac app's transport (BRIDGE.md, "Core requests"): a request envelope goes out whole as the
 * payload of `core.request` and the response envelope comes back whole as the reply, so batchId,
 * error details and the size limit behave exactly as over `squurl rpc --stdio`. Events arrive as
 * `core.event`, each payload one event envelope, in the order the core sent them. A shell-level
 * refusal (no library, a bad reply) becomes an error envelope; `send` never throws.
 *
 * `opened`: talks to the collection file of this move in place of the library.
 */
export function bridgeTransport(
  bridge: SquurlBridge | undefined = (globalThis as { squurlBridge?: SquurlBridge }).squurlBridge,
  opened?: MoveID,
): Transport {
  const handlers = new Set<(event: Event) => void>();
  let stop: (() => void) | null = null;
  const reconnectHandlers = new Set<() => void>();
  let stopReconnect: (() => void) | null = null;
  // Set when a send could not reach the core; the next reply that did reach it is a reconnect.
  let down = false;
  const reconnected = () => {
    down = false;
    for (const h of [...reconnectHandlers]) h();
  };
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
      let parsed = JSON.parse(payload) as unknown;
      if (opened) {
        const of = parsed as { move?: unknown; event?: unknown } | null;
        if (of?.move !== opened) return;
        parsed = of.event;
      }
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
      const fail = (error: ApiError): ResponseEnvelope => ({
        status: "error",
        id: request.id,
        error,
      });
      if (!bridge) {
        return fail({
          code: "APP_NOT_RUNNING",
          message: "Open Squurl to continue: the bridge is missing.",
          retryable: true,
        });
      }
      const body = JSON.stringify(request);
      const tooLarge = requestTooLarge(body);
      if (tooLarge) return fail(tooLarge);
      await acquire();
      try {
        const reply = await (opened
          ? bridge.request(OPENED_REQUEST, JSON.stringify({ move: opened, request: body }))
          : bridge.request(CORE_REQUEST, body));
        const response = JSON.parse(reply) as ResponseEnvelope;
        if (!response || typeof response !== "object" || !("status" in response)) {
          throw new Error("the core's reply is not a response envelope");
        }
        if (response.status === "error" && response.error.code === "APP_NOT_RUNNING") down = true;
        else if (down) reconnected();
        return response;
      } catch (error) {
        const refusal = bridgeError(error);
        if (refusal.code === "APP_NOT_RUNNING") down = true;
        return fail(refusal);
      } finally {
        release();
      }
    },
    subscribe(handler) {
      handlers.add(handler);
      if (bridge) stop ??= bridge.subscribe(opened ? OPENED_EVENT : CORE_EVENT, deliver);
      return () => {
        handlers.delete(handler);
        if (handlers.size === 0 && stop) {
          stop();
          stop = null;
        }
      };
    },
    onReconnect(handler) {
      reconnectHandlers.add(handler);
      if (bridge) stopReconnect ??= bridge.subscribe(CORE_RECONNECTED, reconnected);
      return () => {
        reconnectHandlers.delete(handler);
        if (reconnectHandlers.size === 0 && stopReconnect) {
          stopReconnect();
          stopReconnect = null;
        }
      };
    },
  };
}
