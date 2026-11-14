// The sample library's mock core, off the main thread, so the interface is measured as it will
// run against the real core (requests cross a boundary as JSON strings, like the bridge).
import "./zod-jitless.ts";
import type { RequestEnvelope } from "@squurl/api/types";
import { type MockConnection, MockLibrary } from "@squurl/core-mock";

export type ToWorker =
  | { type: "init"; items: number; latency: number }
  | { type: "req"; json: string }
  /** Another client adds a note, for tests of changes made elsewhere. */
  | { type: "agent-add"; text: string };

export type FromWorker = { type: "res"; json: string } | { type: "event"; json: string };

let app: MockConnection | null = null;
let agent: MockConnection | null = null;
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "init") {
    const lib = new MockLibrary({
      items: m.items,
      latency: m.latency,
      name: "Sample library",
      // The sample agent adds items, so this sample library starts with agent access on.
      agentAccess: true,
    });
    app = lib.connect();
    agent = lib.connect({ kind: "agent", name: "Sample agent" });
    app.subscribe((event) => post({ type: "event", json: JSON.stringify(event) }));
  } else if (m.type === "req" && app) {
    const request = JSON.parse(m.json) as RequestEnvelope;
    void app.handle(request).then((res) => post({ type: "res", json: JSON.stringify(res) }));
  } else if (m.type === "agent-add" && agent) {
    void agent.handle({
      v: 1,
      id: `agent-${Date.now()}`,
      command: "items.add",
      params: { inputs: [{ kind: "note", text: m.text }] },
    });
  }
};
