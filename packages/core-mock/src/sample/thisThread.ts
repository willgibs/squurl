// For tests: a stand-in for Worker that runs the sample library's worker in the test's own thread,
// where a faked Date reaches it. One runs at a time: each loads the module on a `self` of its own.
import { vi } from "vitest";
import type { FromWorker, ToWorker } from "./mock-worker.ts";

type Say = (m: { data: unknown }) => void;

export class ThisThread {
  static made: ThisThread[] = [];
  /** What the next workers do in place of loading the module: fail as a missing file does. */
  static missing = false;
  onmessage: Say | null = null;
  onerror: (() => void) | null = null;
  ended = false;
  private readonly inbox: ToWorker[] = [];
  private scope: { onmessage: Say | null; postMessage(m: FromWorker): void } | undefined;

  constructor() {
    ThisThread.made.push(this);
    if (ThisThread.missing) queueMicrotask(() => this.onerror?.());
    else void this.load();
  }

  private async load() {
    const scope = {
      onmessage: null as Say | null,
      postMessage: (m: FromWorker) => {
        if (!this.ended) this.onmessage?.({ data: m });
      },
    };
    vi.stubGlobal("self", scope);
    vi.resetModules();
    await import("./mock-worker.ts");
    this.scope = scope;
    for (const m of this.inbox.splice(0)) scope.onmessage?.({ data: m });
  }

  postMessage(m: ToWorker) {
    if (this.ended) return;
    if (this.scope) this.scope.onmessage?.({ data: m });
    else this.inbox.push(m);
  }

  terminate() {
    this.ended = true;
  }
}
