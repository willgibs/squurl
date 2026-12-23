import { type CommandName, commandNames, type ParamsOf, type ResultOf } from "@squurl/api/commands";
import type {
  ApiError,
  BatchID,
  ErrorCode,
  Event,
  RequestEnvelope,
  ResponseEnvelope,
} from "@squurl/api/types";

/** Moves envelopes to a core and events back. Transports never interpret params or results. */
export interface Transport {
  send(request: RequestEnvelope): Promise<ResponseEnvelope>;
  /** Returns a function that stops delivery. */
  subscribe(handler: (event: Event) => void): () => void;
  /** See `CoreClient.onReconnect`. A transport that never drops may leave it out. */
  onReconnect?(handler: () => void): () => void;
}

export interface CallOptions {
  /** Group this call's changes with others so they undo together. */
  batchId?: BatchID;
}

/** Params may be left out when every field is optional. */
export type CallArgs<K extends CommandName> =
  Record<string, never> extends ParamsOf<K>
    ? [params?: ParamsOf<K>, options?: CallOptions]
    : [params: ParamsOf<K>, options?: CallOptions];

/** The only thing the interface knows about the core. Hosts supply one. */
export interface CoreClient {
  call<K extends CommandName>(command: K, ...args: CallArgs<K>): Promise<ResultOf<K>>;
  /** Every event from the core. Returns a function that unsubscribes. */
  subscribe(handler: (event: Event) => void): () => void;
  /**
   * Called each time the transport comes back after it could not reach the core. Events sent
   * meanwhile are lost, so a store refetches what it shows. Returns a function that unsubscribes.
   * Optional so a wrapper that never reconnects need not say so; `createCoreClient` always has it.
   */
  onReconnect?(handler: () => void): () => void;
}

/** A failed call. `code` is the API error code; switch on it, not on the message. */
export class CoreError extends Error {
  readonly code: ErrorCode;
  readonly error: ApiError;

  constructor(error: ApiError) {
    super(error.message);
    this.name = "CoreError";
    this.code = error.code;
    this.error = error;
  }

  get retryable(): boolean {
    return this.error.retryable === true;
  }
}

export interface ClientOptions {
  /**
   * Validate params before sending and results on arrival with the Zod schemas. Meant for
   * development and tests; leave off in production (large pages cost a few ms to validate).
   */
  validate?: boolean;
}

const known: ReadonlySet<string> = new Set(commandNames);
let clientCount = 0;

export function createCoreClient(transport: Transport, options: ClientOptions = {}): CoreClient {
  const prefix = `c${++clientCount}-`;
  let next = 0;
  return {
    async call(command, ...args) {
      const [params = {}, callOptions = {}] = args as [unknown?, CallOptions?];
      if (!known.has(command)) {
        throw new CoreError({ code: "UNKNOWN_COMMAND", message: `unknown command ${command}` });
      }
      const request: RequestEnvelope = {
        v: 1,
        id: `${prefix}${++next}`,
        command,
        params,
        ...(callOptions.batchId ? { batchId: callOptions.batchId } : {}),
      };
      // The Zod schemas load only when validating, so production bundles never carry them.
      const schemas = options.validate ? await import("@squurl/api") : undefined;
      const def = schemas?.commandsByName.get(command);
      if (schemas && def) {
        const parsed = schemas.requestFor(def.params).safeParse(request);
        if (!parsed.success) {
          throw new CoreError({
            code: "INVALID",
            message: `${command}: invalid params`,
            issues: parsed.error.issues.map((i) => ({
              path: `$.${i.path.join(".")}`,
              message: i.message,
            })),
          });
        }
      }
      const response = await transport.send(request);
      if (response.status === "error") throw new CoreError(response.error);
      if (def) {
        const parsed = def.result.safeParse(response.result);
        if (!parsed.success) {
          throw new CoreError({
            code: "INTERNAL",
            message: `${command}: the core returned an invalid result: ${parsed.error.message}`,
          });
        }
      }
      return response.result as never;
    },
    subscribe: (handler) => transport.subscribe(handler),
    onReconnect: (handler) => transport.onReconnect?.(handler) ?? (() => {}),
  };
}

type Verbs<N extends string> = {
  [K in CommandName as K extends `${N}.${infer V}` ? V : never]: (
    ...args: CallArgs<K>
  ) => Promise<ResultOf<K>>;
};
type Nouns = CommandName extends `${infer N}.${string}` ? N : never;

/** Typed helpers per command: `api.items.query({ sort: "newest" })`. */
export type CoreApi = { [N in Nouns]: Verbs<N> } & {
  /** Events of one kind, such as `api.on("changes", e => ...)`. Returns an unsubscribe function. */
  on<E extends Event["event"]>(
    event: E,
    handler: (event: Extract<Event, { event: E }>) => void,
  ): () => void;
  readonly client: CoreClient;
};

export function createApi(client: CoreClient): CoreApi {
  const api: Record<string, unknown> = {
    client,
    on: (event: string, handler: (e: Event) => void) =>
      client.subscribe((e) => {
        if (e.event === event) handler(e);
      }),
  };
  for (const name of commandNames) {
    const [noun = "", verb = ""] = name.split(".");
    const group = (api[noun] ?? {}) as Record<string, unknown>;
    api[noun] = group;
    group[verb] = (...args: unknown[]) =>
      (client.call as (n: string, ...a: unknown[]) => Promise<unknown>)(name, ...args);
  }
  return api as CoreApi;
}
