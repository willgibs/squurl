// The browsers on this Mac and the extension's switch in each (Settings → Browser), from
// `extension.browsers`.
//
// No event says that a switch or a time changed, so the list is read when the store starts (the
// page opened), after each change made here, on every `client.presence` event of the extension
// (it connected or went away) and when the transport reconnects. Changes follow the Agents
// switch's rule (clients.ts): never shown before the service confirms them; while one is on its
// way the snapshot names it in `changing` and the state shown stays the last one the service
// gave; the answer then becomes the state, and a refusal leaves the old state and rethrows.
import type {
  BrowserId,
  Event,
  ExtensionBlocked,
  ExtensionBrowser,
  ExtensionBrowsersResult,
} from "@squurl/api/types";
import { type ReadStatus, ReadStore } from "./readStore.ts";

export interface BrowsersSnapshot {
  /** error: the last read failed and nothing was read before it. */
  status: ReadStatus;
  error: unknown;
  /** The browsers found on this Mac, in the core's order. May be empty. */
  browsers: readonly ExtensionBrowser[];
  /** Why no browser can be turned on or off; absent while they can. */
  blocked: ExtensionBlocked | undefined;
  /** Per browser, the state a change on its way asks for. */
  changing: ReadonlyMap<BrowserId, boolean>;
}

export class BrowsersStore extends ReadStore<ExtensionBrowsersResult, BrowsersSnapshot> {
  private browsers: readonly ExtensionBrowser[] = [];
  private blocked: ExtensionBlocked | undefined = undefined;
  private changing: ReadonlyMap<BrowserId, boolean> = new Map();
  /** Changes on their way, one at a time for each browser. */
  private readonly inFlight = new Map<BrowserId, Promise<void>>();

  protected compute(): BrowsersSnapshot {
    return {
      status: this.status,
      error: this.error,
      browsers: this.browsers,
      blocked: this.blocked,
      changing: this.changing,
    };
  }

  protected read(): Promise<ExtensionBrowsersResult> {
    return this.client.call("extension.browsers", {});
  }

  protected take(answer: ExtensionBrowsersResult): void {
    this.browsers = answer.browsers;
    this.blocked = answer.blocked;
  }

  protected hears(event: Event): boolean {
    // The extension connected or went away: its browser's line may say something else now.
    return event.event === "client.presence" && event.kind === "extension";
  }

  /**
   * Turns the extension on or off in one browser. A second change to the same browser while one
   * is on its way sends nothing and waits for the first. The list is read again afterwards.
   */
  setBrowser(id: BrowserId, enabled: boolean): Promise<void> {
    const running = this.inFlight.get(id);
    if (running) return running;
    this.mark(id, enabled);
    this.overtake();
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
}
