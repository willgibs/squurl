// The sample library's core, off the main thread, so requests cross a boundary as JSON strings, as
// they do to the real core. client.ts starts it and is the only one that speaks to it. It holds
// everything in memory: ending the worker, or a reload, throws every change away.
import "./zod-jitless.ts";
import type { RequestEnvelope } from "@squurl/api/types";
import { type MockConnection, MockLibrary } from "../library.ts";
// The list stays in this worker's chunk: the page gets only the pictures' file names.
import { SAMPLE_BOARDS } from "./boards.ts";
import museum from "./library.json";

/** This many generated items in place of the museum works, each answer after `latency` ms. */
export interface Generated {
  items: number;
  latency: number;
}

export type ToWorker = { type: "init"; generated?: Generated } | { type: "req"; json: string };

export type FromWorker =
  | { type: "res"; json: string }
  | { type: "event"; json: string }
  /** Each museum work's picture file by its source address, sent once, before any answer. */
  | { type: "pictures"; json: string };

let app: MockConnection | null = null;
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "init") {
    if (!m.generated) {
      const pictures = museum.items.map((item) => [item.sourceUrl, item.file]);
      post({ type: "pictures", json: JSON.stringify(pictures) });
    }
    const lib = new MockLibrary({
      ...(m.generated ?? { library: { ...museum, boards: SAMPLE_BOARDS } }),
      name: "Sample library",
      // A person uses this library: its days are theirs, not the tests' fixed ones.
      clock: "live",
    });
    app = lib.connect();
    app.subscribe((event) => post({ type: "event", json: JSON.stringify(event) }));
  } else if (app) {
    const request = JSON.parse(m.json) as RequestEnvelope;
    void app.handle(request).then((res) => post({ type: "res", json: JSON.stringify(res) }));
  }
};
