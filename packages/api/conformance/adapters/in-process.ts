// Runs scenarios against a core in the same process, such as the mock core:
//   inProcessAdapter("mock", () => new MockLibrary({ items: 0 }))
import type { ResponseEnvelope } from "../../generated/types.gen.ts";
import type { Adapter, ClientSpec } from "../runner.ts";

/** A library that hands out one connection per client (MockLibrary satisfies this). */
export interface ConnectableCore {
  connect(spec: ClientSpec): { handle(request: unknown): Promise<ResponseEnvelope> };
}

export function inProcessAdapter(name: string, fresh: () => ConnectableCore): Adapter {
  return {
    name,
    async open(clients) {
      const core = fresh();
      const connections = new Map(
        Object.entries(clients).map(([key, spec]) => [key, core.connect({ name: key, ...spec })]),
      );
      return {
        async send(client, request) {
          const connection = connections.get(client);
          if (!connection) throw new Error(`no client ${client}`);
          // Through JSON both ways, as on the wire.
          const reply = await connection.handle(JSON.parse(JSON.stringify(request)));
          return JSON.parse(JSON.stringify(reply)) as ResponseEnvelope;
        },
        async close() {},
      };
    },
  };
}
