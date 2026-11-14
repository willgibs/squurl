import { requestTooLarge } from "@squurl/api/limits";
import type { ApiError, Event, ResponseEnvelope } from "@squurl/api/types";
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
    send: async (request) => {
      const tooLarge = requestTooLarge(JSON.stringify(request));
      if (tooLarge) return { status: "error", id: request.id, error: tooLarge };
      return copy(await core.handle(copy(request)));
    },
    subscribe: (handler) => core.subscribe((event) => handler(copy(event))),
  };
}

/**
 * The page side of the app's web view bridge (native/Sources/SquurlShell/BRIDGE.md), installed
 * by the shell at document start. `request` sends the command name and its params as a JSON
 * string and resolves with the result as a JSON string, or rejects with a `SquurlBridgeError`
 * (`code`, `message`). `subscribe` listens to one event name and gets its payload as a JSON string.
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
  "media.ready": true,
  "client.presence": true,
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

export interface BridgeOptions {
  /** How often to retry a request the shell refused as `busy`. Default 5, with backoff. */
  busyRetries?: number;
}

/** Talks to the native core through `window.squurlBridge` (or the bridge passed in). */
export function bridgeTransport(
  bridge: SquurlBridge | undefined = (globalThis as { squurlBridge?: SquurlBridge }).squurlBridge,
  options: BridgeOptions = {},
): Transport {
  const handlers = new Set<(event: Event) => void>();
  let stops: (() => void)[] = [];
  let inFlight = 0;
  const waiting: (() => void)[] = [];

  // Keep at most BRIDGE_MAX_IN_FLIGHT requests open so the shell never has to say `busy` to us.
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

  const deliver = (name: string, payload: string) => {
    let event: Event;
    try {
      const parsed = JSON.parse(payload) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      event = ("event" in parsed ? parsed : { event: name, ...parsed }) as unknown as Event;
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
      const tooLarge = requestTooLarge(JSON.stringify(request));
      if (tooLarge) return fail(tooLarge);
      if (request.batchId) {
        // BRIDGE.md carries the command and its params only; see packages/api/README.md.
        return fail({ code: "INVALID", message: "the Mac bridge cannot carry batchId yet" });
      }
      const payload = JSON.stringify(request.params ?? {});
      const retries = options.busyRetries ?? 5;
      for (let attempt = 0; ; attempt++) {
        await acquire();
        try {
          const reply = await bridge.request(request.command, payload);
          return { status: "ok", id: request.id, result: JSON.parse(reply) };
        } catch (error) {
          const code = (error as { code?: unknown } | null)?.code;
          if (code !== "busy" || attempt >= retries) return fail(bridgeError(error));
        } finally {
          release();
        }
        await new Promise((r) => setTimeout(r, 4 * 2 ** attempt));
      }
    },
    subscribe(handler) {
      handlers.add(handler);
      if (bridge && stops.length === 0) {
        stops = EVENT_NAMES.map((name) => bridge.subscribe(name, (p) => deliver(name, p)));
      }
      return () => {
        handlers.delete(handler);
        if (handlers.size === 0) {
          for (const stop of stops) stop();
          stops = [];
        }
      };
    },
  };
}
