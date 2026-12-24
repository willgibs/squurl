// Runs scenarios against a core in the same process, such as the mock core:
//   inProcessAdapter("mock", () => new MockLibrary({ items: 0 }))
import type { Event, ResponseEnvelope } from "../../generated/types.gen.ts";
import { GIVEN_FILES, type GivenFile } from "../given-folders.ts";
import type { Adapter, ClientSpec, QueuedSave } from "../runner.ts";

/** A library that hands out one connection per client (MockLibrary satisfies this). */
export interface ConnectableCore {
  /** Moves the core's clock forward (MockLibrary's injected clock), for `advanceDays`. */
  advanceClock?(ms: number): void;
  /** Puts saves of the extension in the Inbox, for `queue`. */
  queue?(saves: readonly QueuedSave[]): void;
  /** Puts folders where the core finds them, and answers where (`${given}`). */
  give?(files: readonly GivenFile[]): string;
  /** The home folder the core sees (`${home}`), when it is not the runner's own. */
  readonly home?: string;
  /** The library's package as the core sees it (`${library}`). */
  readonly libraryPath?: string;
  connect(spec: ClientSpec): {
    handle(request: unknown): Promise<ResponseEnvelope>;
    /** Events for this connection; returns a function that stops delivery. */
    subscribe?(handler: (event: Event) => void): () => void;
    /** Ends the connection, as the client's program quitting would. */
    close?(): void;
    /** The session's pairing state and handshake refusal, for `connect` steps. */
    client?: { state: string; refusal?: { reason: string; message: string } };
  };
}

export function inProcessAdapter(name: string, fresh: () => ConnectableCore): Adapter {
  return {
    name,
    async open(clients) {
      const core = fresh();
      const received = new Map<string, Event[]>();
      const stops: (() => void)[] = [];
      type Connection = ReturnType<ConnectableCore["connect"]>;
      const connections = new Map<string, Connection>();
      const open = (key: string, spec: ClientSpec): Connection => {
        const connection = core.connect({ name: key, ...spec });
        const events: Event[] = [];
        received.set(key, events);
        const stop = connection.subscribe?.((e) => events.push(JSON.parse(JSON.stringify(e))));
        if (stop) stops.push(stop);
        connections.set(key, connection);
        return connection;
      };
      for (const [key, spec] of Object.entries(clients)) if (!spec.later) open(key, spec);
      return {
        ...(core.home ? { home: core.home } : {}),
        ...(core.libraryPath ? { library: core.libraryPath } : {}),
        ...(core.give ? { given: core.give(GIVEN_FILES) } : {}),
        async send(client, request) {
          const connection = connections.get(client);
          if (!connection) throw new Error(`no client ${client}`);
          // Through JSON both ways, as on the wire.
          const reply = await connection.handle(JSON.parse(JSON.stringify(request)));
          return JSON.parse(JSON.stringify(reply)) as ResponseEnvelope;
        },
        events(client) {
          return received.get(client) ?? [];
        },
        async connect(client) {
          const spec = clients[client];
          if (!spec?.later || connections.has(client)) throw new Error(`${client} cannot connect`);
          const { refusal, state } = open(client, spec).client ?? { state: "paired" };
          if (refusal) {
            const error = { code: "ACCESS_DENIED", message: refusal.message };
            return {
              status: "error",
              id: null,
              error: { ...error, details: { reason: refusal.reason } },
            } as unknown as ResponseEnvelope;
          }
          const handshake = { paired: "welcome", pending: "pairing" }[state] ?? "unpaired";
          return { status: "ok", id: null, result: { handshake } } as unknown as ResponseEnvelope;
        },
        async disconnect(client) {
          const connection = connections.get(client);
          if (!connection?.close) throw new Error(`${client} cannot disconnect`);
          connection.close();
        },
        async queue(saves) {
          if (!core.queue) throw new Error(`${name} has no Inbox`);
          core.queue(saves);
        },
        async advanceClock(ms) {
          if (!core.advanceClock) throw new Error(`${name} has no injected clock`);
          core.advanceClock(ms);
        },
        async close() {
          for (const stop of stops) stop();
        },
      };
    },
  };
}
