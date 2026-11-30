// Runs scenarios against a core in the same process, such as the mock core:
//   inProcessAdapter("mock", () => new MockLibrary({ items: 0 }))
import type { Event, ResponseEnvelope } from "../../generated/types.gen.ts";
import type { Adapter, ClientSpec } from "../runner.ts";

/** A library that hands out one connection per client (MockLibrary satisfies this). */
export interface ConnectableCore {
  connect(spec: ClientSpec): {
    handle(request: unknown): Promise<ResponseEnvelope>;
    /** Events for this connection; returns a function that stops delivery. */
    subscribe?(handler: (event: Event) => void): () => void;
    /** Ends the connection, as the client's program quitting would. */
    close?(): void;
  };
}

export function inProcessAdapter(name: string, fresh: () => ConnectableCore): Adapter {
  return {
    name,
    async open(clients) {
      const core = fresh();
      const received = new Map<string, Event[]>();
      const stops: (() => void)[] = [];
      const connections = new Map(
        Object.entries(clients).map(([key, spec]) => {
          const connection = core.connect({ name: key, ...spec });
          const events: Event[] = [];
          received.set(key, events);
          const stop = connection.subscribe?.((e) => events.push(JSON.parse(JSON.stringify(e))));
          if (stop) stops.push(stop);
          return [key, connection] as const;
        }),
      );
      return {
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
        async disconnect(client) {
          const connection = connections.get(client);
          if (!connection?.close) throw new Error(`${client} cannot disconnect`);
          connection.close();
        },
        async close() {
          for (const stop of stops) stop();
        },
      };
    },
  };
}
