// The app's parts and the facts of its sample library, for the pages that show them.
import { Worker } from "node:worker_threads";
import type { Parts } from "./parts.tsx";

export type { Parts } from "./parts.tsx";

/** Drawn anew at each call, in about two seconds. Rejects when the sample set does not fit. */
export function readParts(): Promise<Parts> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url));
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("the app's parts were not drawn")));
  });
}
