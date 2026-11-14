// The demo's mock core, off the main thread, holding the sample library in memory only. Nothing
// is written to storage: a reload or a new visit starts from the same seeded library.
import "./zod-jitless.ts";
import type { RequestEnvelope } from "@squurl/api/types";
import { type MockConnection, MockLibrary } from "@squurl/core-mock";

export type ToWorker = { type: "init"; items: number } | { type: "req"; json: string };
export type FromWorker = { type: "res"; json: string } | { type: "event"; json: string };

let app: MockConnection | null = null;
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "init") {
    const lib = new MockLibrary({ items: m.items, name: "Sample library" });
    app = lib.connect();
    app.subscribe((event) => post({ type: "event", json: JSON.stringify(event) }));
  } else if (m.type === "req" && app) {
    const request = JSON.parse(m.json) as RequestEnvelope;
    void app.handle(request).then((res) => post({ type: "res", json: JSON.stringify(res) }));
  }
};
