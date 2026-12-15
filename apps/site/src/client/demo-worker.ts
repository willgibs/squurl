// The demo's mock core, off the main thread, holding the sample library in memory only: the
// public-domain museum works of @squurl/app/sample-library (written by scripts/samples.ts).
// Nothing is written to storage: a reload or a new visit starts from the same library.
import "./zod-jitless.ts";
import type { RequestEnvelope } from "@squurl/api/types";
import library from "@squurl/app/sample-library";
import { type MockConnection, MockLibrary } from "@squurl/core-mock";

export type ToWorker = { type: "init" } | { type: "req"; json: string };
export type FromWorker = { type: "res"; json: string } | { type: "event"; json: string };

let app: MockConnection | null = null;
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "init") {
    const lib = new MockLibrary({ library, name: "Sample library" });
    app = lib.connect();
    app.subscribe((event) => post({ type: "event", json: JSON.stringify(event) }));
  } else if (m.type === "req" && app) {
    const request = JSON.parse(m.json) as RequestEnvelope;
    void app.handle(request).then((res) => post({ type: "res", json: JSON.stringify(res) }));
  }
};
