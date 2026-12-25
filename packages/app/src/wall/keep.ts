import { drawWhole, type WholeAsk } from "./whole.ts";
import type { FromWhole } from "./whole.worker.ts";

/** Draws the picture beside the page, which stays free. Given up with `signal`. */
export function keepWhole(
  ask: WholeAsk,
  tell: (done: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    let worker: Worker;
    try {
      worker = new Worker(new URL("./whole.worker.ts", import.meta.url), { type: "module" });
    } catch {
      drawWhole(ask, tell, signal).then(resolve, reject);
      return;
    }
    const gone = () => {
      worker.terminate();
      reject(signal.reason);
    };
    signal.addEventListener("abort", gone, { once: true });
    const over = () => {
      signal.removeEventListener("abort", gone);
      worker.terminate();
    };
    let began = false;
    worker.onmessage = ({ data }: MessageEvent<FromWhole>) => {
      began = true;
      if (data.done !== undefined) {
        tell(data.done);
        return;
      }
      over();
      if (data.picture) resolve(data.picture);
      else reject(new Error("the picture could not be drawn"));
    };
    worker.onerror = () => {
      over();
      // One that never began did not load: the page does it itself.
      if (began) reject(new Error("the picture could not be drawn"));
      else drawWhole(ask, tell, signal).then(resolve, reject);
    };
    worker.postMessage(ask);
  });
}
