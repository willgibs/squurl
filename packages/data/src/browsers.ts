// The browsers on this Mac and the extension's switch in each (Settings → Browser), from
// `extension.browsers`.
//
// No event says that a switch or a time changed, so the list is read when the store starts (the
// page opened), after each change made here, on every `client.presence` event of the extension
// (it connected or went away) and when the transport reconnects. Changes follow the Agents
// switch's rule (clients.ts): never shown before the service confirms them; while one is on its
// way the snapshot names it in `changing` and the state shown stays the last one the service
// gave; the answer then becomes the state, and a refusal leaves the old state and rethrows.
import type { BrowserId, ExtensionBlocked, ExtensionBrowser } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

export interface BrowsersSnapshot {
  /** error: the last read failed and nothing was read before it. */
  status: "loading" | "ready" | "error";
  error: unknown;
  /** The browsers found on this Mac, in the core's order. May be empty. */
  browsers: readonly ExtensionBrowser[];
  /** Why no browser can be turned on or off; absent while they can. */
  blocked: ExtensionBlocked | undefined;
  /** Per browser, the state a change on its way asks for. */
  changing: ReadonlyMap<BrowserId, boolean>;
}

export class BrowsersStore {
  private status: BrowsersSnapshot["status"] = "loading";
  private error: unknown = null;
  private browsers: readonly ExtensionBrowser[] = [];
  private blocked: ExtensionBlocked | undefined = undefined;
  private changing: ReadonlyMap<BrowserId, boolean> = new Map();
  /** Changes on their way, one at a time for each browser. */
  private readonly inFlight = new Map<BrowserId, Promise<void>>();
  private snap: BrowsersSnapshot;
  private readonly listeners = new Set<() => void>();
  private unsubscribe: (() => void) | null = null;
  private offReconnect: (() => void) | null = null;
  private loads = 0;
  private disposed = false;

  constructor(readonly client: CoreClient) {
    this.snap = this.compute();
  }

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): BrowsersSnapshot => this.snap;

  private compute(): BrowsersSnapshot {
    return {
      status: this.status,
      error: this.error,
      browsers: this.browsers,
      blocked: this.blocked,
      changing: this.changing,
    };
  }

  private emit(): void {
    if (this.disposed) return;
    this.snap = this.compute();
    for (const l of this.listeners) l();
  }

  /** Subscribes to events (before the first read, so nothing is missed) and reads the list. */
  async start(): Promise<void> {
    this.unsubscribe = this.client.subscribe((event) => {
      // The extension connected or went away: its browser's line may say something else now.
      if (event.event === "client.presence" && event.kind === "extension") void this.refresh();
    });
    this.offReconnect = this.client.onReconnect?.(() => void this.refresh()) ?? null;
    await this.refresh();
  }

  /** Reads the list again. Only the latest read started may write. */
  async refresh(): Promise<void> {
    // The page has closed: a change that answers afterwards asks nothing more.
    if (this.disposed) return;
    const n = ++this.loads;
    try {
      const res = await this.client.call("extension.browsers", {});
      if (n !== this.loads || this.disposed) return;
      this.browsers = res.browsers;
      this.blocked = res.blocked;
      this.status = "ready";
      this.error = null;
    } catch (error) {
      if (n !== this.loads || this.disposed) return;
      // Keep what was shown; a later read may succeed.
      this.status = this.status === "ready" ? "ready" : "error";
      this.error = error;
    }
    this.emit();
  }

  /**
   * Turns the extension on or off in one browser. A second change to the same browser while one
   * is on its way sends nothing and waits for the first. The list is read again afterwards.
   */
  setBrowser(id: BrowserId, enabled: boolean): Promise<void> {
    const running = this.inFlight.get(id);
    if (running) return running;
    this.mark(id, enabled);
    // A read already on its way began before this change: it must not be the last word.
    this.loads++;
    this.emit();
    const done = (async () => {
      try {
        const { browser } = await this.client.call("extension.setBrowser", { id, enabled });
        this.browsers = this.browsers.map((b) => (b.id === browser.id ? browser : b));
      } finally {
        this.inFlight.delete(id);
        this.mark(id, undefined);
        this.emit();
        void this.refresh();
      }
    })();
    this.inFlight.set(id, done);
    return done;
  }

  private mark(id: BrowserId, to: boolean | undefined): void {
    const next = new Map(this.changing);
    if (to === undefined) next.delete(id);
    else next.set(id, to);
    this.changing = next;
  }

  dispose(): void {
    this.loads++;
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.offReconnect?.();
    this.offReconnect = null;
  }
}
