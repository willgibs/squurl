// The page's side of the sample library: starts its worker (mock-worker.ts) and speaks to it. The
// Mac app and the site's demo both open their samples here.
import type { Event, Item, RequestEnvelope, ResponseEnvelope } from "@squurl/api/types";
import { type CoreClient, createCoreClient } from "@squurl/core-client";
import type { FromWorker, Generated, ToWorker } from "./mock-worker.ts";

export interface SampleCore {
  client: CoreClient;
  /**
   * The picture file of the sample an item is, or the place of somebody's own among theirs; undefined
   * for any other item.
   */
  pictureOf(item: Partial<Pick<Item, "id" | "sourceUrl" | "fileName">>): string | undefined;
  /** Ends the worker and all it holds; what is still asked is never answered. */
  close(): void;
}

/** Each of somebody's own pictures as it was read; both null for a file that is no picture here. */
export type ReadOne = (at: number, color: number | null, preview: Blob | null) => void;

/** A fresh sample library: the product's pictures, or `generated` items for development. */
export function openSampleCore(generated?: Generated): SampleCore {
  return openCore({ type: "init", ...(generated ? { generated } : {}) });
}

/**
 * A library of somebody's own pictures, in this tab and nowhere else. It answers once all of them are
 * read, of which `told` hears one by one.
 */
export function openOwnCore(name: string, files: readonly File[], told: ReadOne): SampleCore {
  return openCore({ type: "init", own: { name, files } }, told);
}

function openCore(init: ToWorker, told?: ReadOne): SampleCore {
  const waiting = new Map<
    string,
    { resolve(res: ResponseEnvelope): void; reject(error: Error): void }
  >();
  const handlers = new Set<(event: Event) => void>();
  const pictures = new Map<string, string>();
  let worker: Worker | undefined;
  let closed = false;

  const start = (): Worker => {
    const started = new Worker(new URL("./mock-worker.ts", import.meta.url), { type: "module" });
    let answered = false;
    started.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === "read") {
        answered = true;
        told?.(data.at, data.color, data.preview);
        return;
      }
      const body = JSON.parse(data.json);
      if (data.type === "event") {
        for (const handler of handlers) handler(body as Event);
      } else if (data.type === "pictures") {
        for (const [source, file] of body as [string, string][]) pictures.set(source, file);
      } else {
        answered = true;
        const res = body as ResponseEnvelope;
        waiting.get(res.id ?? "")?.resolve(res);
        waiting.delete(res.id ?? "");
      }
    };
    // A worker that never answered did not load, and never will answer: what waits is refused, so
    // the window can say so (the error has no words of its own), and the next request, "Try
    // Again" among them, starts another. An error after that is one request's, not the worker's.
    started.onerror = () => {
      if (answered) return;
      started.terminate();
      worker = undefined;
      const refused = [...waiting.values()];
      waiting.clear();
      for (const { reject } of refused) reject(new Error());
    };
    started.postMessage(init);
    return started;
  };

  try {
    worker = start();
  } catch {
    // Refused outright: the first request tries again, and is refused in its turn.
  }

  const client = createCoreClient({
    send: (request: RequestEnvelope) =>
      new Promise((resolve, reject) => {
        if (closed) return;
        worker ??= start();
        waiting.set(request.id, { resolve, reject });
        worker.postMessage({ type: "req", json: JSON.stringify(request) } satisfies ToWorker);
      }),
    subscribe: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  });
  return {
    client,
    pictureOf: ({ id, sourceUrl, fileName }) =>
      pictures.get(id ?? "") ?? pictures.get(sourceUrl ?? fileName ?? ""),
    close: () => {
      closed = true;
      worker?.terminate();
    },
  };
}
