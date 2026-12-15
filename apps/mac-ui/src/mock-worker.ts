// The sample library's mock core, off the main thread, so the interface is measured as it will
// run against the real core (requests cross a boundary as JSON strings, like the bridge).
import "./zod-jitless.ts";
import type { RequestEnvelope } from "@squurl/api/types";
import museum from "@squurl/app/sample-library";
import { type MockConnection, MockLibrary } from "@squurl/core-mock";

export type ToWorker =
  /** `museum`: the site's public-domain works in place of `items` generated ones. */
  | { type: "init"; items: number; latency: number; museum?: boolean }
  | { type: "req"; json: string }
  /** Another client adds a note, for tests of changes made elsewhere. */
  | { type: "agent-add"; text: string };

export type FromWorker =
  | { type: "res"; json: string }
  | { type: "event"; json: string }
  /** Each museum work's picture file by its source address, sent once, before any answer. */
  | { type: "pictures"; json: string };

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
      // The list stays in this worker's chunk: the page gets only the pictures' file names.
      ...(m.museum ? { library: museum } : {}),
    });
    if (m.museum) {
      const pictures = museum.items.map((item) => [item.sourceUrl, item.file]);
      post({ type: "pictures", json: JSON.stringify(pictures) });
    }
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
