// The sample library's core, off the main thread, so requests cross a boundary as JSON strings, as
// they do to the real core. client.ts starts it and is the only one that speaks to it. It holds
// everything in memory: ending the worker, or a reload, throws every change away.
import "./zod-jitless.ts";
import type { PictureSubject, RequestEnvelope } from "@squurl/api/types";
import type { GivenLibrary } from "../fixtures.ts";
import { base64Bytes, contentKeyOf } from "../ids.ts";
import { type MockConnection, MockLibrary } from "../library.ts";
// The list stays in this worker's chunk: the page gets only the pictures' file names.
import samples from "./library.json";
import { libraryOf, readLook } from "./pictures.ts";
import subjects from "./subjects.json";

/** This many generated items in place of the samples, each answer after `latency` ms. */
export interface Generated {
  items: number;
  latency: number;
}

export type ToWorker =
  | { type: "init"; generated?: Generated }
  /** Somebody's own pictures in place of the samples: a library of them, read here. */
  | { type: "init"; own: { name: string; files: readonly File[] } }
  | { type: "req"; json: string };

export type FromWorker =
  | { type: "res"; json: string }
  | { type: "event"; json: string }
  /**
   * Each sample's picture file by its source address, or by its own file's name where it has no
   * address (a screenshot). Sent once, before any answer.
   */
  | { type: "pictures"; json: string }
  /**
   * One of somebody's own was read, by its place among them: its color, and it at a card's size. Null
   * for a file that is no picture here.
   */
  | { type: "read"; at: number; color: number | null; preview: Blob | null };

let app: { lib: MockLibrary; core: MockConnection } | null = null;
/** What was asked before there was a library to ask. */
const early: string[] = [];
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

/** The samples' files by their titles, which are as many as the items (library.test.ts). */
const fileOf = new Map(samples.items.map((item) => [item.title, item.file]));

/** A person uses this library: its days are theirs, not the tests' fixed ones. */
function open(library: GivenLibrary | Generated, name: string): void {
  const given = "latency" in library ? library : { library };
  const lib = new MockLibrary({
    ...given,
    name,
    clock: "live",
    // What can be lifted out of a picture is known of the samples alone.
    subjects: ({ title }) =>
      (subjects as Record<string, PictureSubject[]>)[fileOf.get(title ?? "") ?? ""] ?? [],
  });
  const core = lib.connect();
  core.subscribe((event) => post({ type: "event", json: JSON.stringify(event) }));
  app = { lib, core };
}

/** Says which picture each item is. */
const say = (pictures: (readonly [string, string | undefined])[]) =>
  post({ type: "pictures", json: JSON.stringify(pictures) });

async function answer(json: string): Promise<void> {
  if (!app) return void early.push(json);
  const { lib, core } = app;
  const request = JSON.parse(json) as RequestEnvelope;
  // What is added is looked at first, so that it is there in its own colors from the start.
  if (request.command === "items.add") {
    const { inputs = [] } = (request.params ?? {}) as { inputs?: { base64?: string }[] };
    for (const { base64 } of inputs) {
      if (!base64) continue;
      const bytes = base64Bytes(base64);
      const look = await readLook(new Blob([bytes as Uint8Array<ArrayBuffer>]));
      if (look) lib.looks.set(contentKeyOf(bytes), look);
    }
  }
  post({ type: "res", json: JSON.stringify(await core.handle(request)) });
}

self.onmessage = async ({ data: m }: MessageEvent<ToWorker>) => {
  if (m.type === "req") return answer(m.json);
  if ("own" in m) {
    const { name, files } = m.own;
    const library = await libraryOf(files, (at, color, preview) =>
      post({ type: "read", at, color, preview }),
    );
    open(library, name);
    // By their ids: two of them may have one name.
    say([...rows()].map((row) => [row.id, row.contentKey.replace("given:", "")]));
  } else if (m.generated) open(m.generated, "Sample library");
  else {
    open(samples as GivenLibrary, "Sample library");
    say(
      [...rows()].map((row) => [row.sourceUrl ?? row.fileName ?? "", fileOf.get(row.title ?? "")]),
    );
  }
  for (const json of early.splice(0)) void answer(json);
};
const rows = () => (app as NonNullable<typeof app>).lib.tables.item.values();
