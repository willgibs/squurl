// The sample library's core, off the main thread, so requests cross a boundary as JSON strings, as
// they do to the real core. client.ts starts it and is the only one that speaks to it. It holds
// everything in memory: ending the worker, or a reload, throws every change away.
import "./zod-jitless.ts";
import type { PictureSubject, RequestEnvelope } from "@squurl/api/types";
import type { GivenLibrary } from "../fixtures.ts";
import { type MockConnection, MockLibrary } from "../library.ts";
// The list stays in this worker's chunk: the page gets only the pictures' file names.
import samples from "./library.json";
import subjects from "./subjects.json";

/** This many generated items in place of the samples, each answer after `latency` ms. */
export interface Generated {
  items: number;
  latency: number;
}

export type ToWorker = { type: "init"; generated?: Generated } | { type: "req"; json: string };

export type FromWorker =
  | { type: "res"; json: string }
  | { type: "event"; json: string }
  /**
   * Each sample's picture file by its source address, or by its own file's name where it has no
   * address (a screenshot). Sent once, before any answer.
   */
  | { type: "pictures"; json: string };

let app: MockConnection | null = null;
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === "init") {
    // By their titles, which are as many as the items (library.test.ts).
    const files = new Map(samples.items.map((item) => [item.title, item.file]));
    const lib = new MockLibrary({
      ...(m.generated ?? { library: samples as GivenLibrary }),
      name: "Sample library",
      // A person uses this library: its days are theirs, not the tests' fixed ones.
      clock: "live",
      subjects: ({ title }) =>
        (subjects as Record<string, PictureSubject[]>)[files.get(title ?? "") ?? ""] ?? [],
    });
    if (!m.generated) {
      const pictures = [...lib.tables.item.values()].map((row) => [
        row.sourceUrl ?? row.fileName,
        files.get(row.title ?? ""),
      ]);
      post({ type: "pictures", json: JSON.stringify(pictures) });
    }
    app = lib.connect();
    app.subscribe((event) => post({ type: "event", json: JSON.stringify(event) }));
  } else if (app) {
    const request = JSON.parse(m.json) as RequestEnvelope;
    void app.handle(request).then((res) => post({ type: "res", json: JSON.stringify(res) }));
  }
};
