// What the stores share that show one answer of the core: the apps that ask, the folders, the
// browsers, the requests that wait. Such a store reads when it starts, whenever an event says that
// the answer may have changed, after each change made here, and when the transport reconnects.
import type { Event } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

export type ReadStatus = "loading" | "ready" | "error";

export abstract class ReadStore<Answer, Snapshot> {
  /** error: the last read failed and nothing was read before it. */
  protected status: ReadStatus = "loading";
  protected error: unknown = null;
  protected disposed = false;
  private snap: Snapshot | null = null;
  private readonly listeners = new Set<() => void>();
  private stops: (() => void)[] = [];
  private loads = 0;

  constructor(readonly client: CoreClient) {}

  /** Asks the core. */
  protected abstract read(): Promise<Answer>;
  /** Keeps what it answered. */
  protected abstract take(answer: Answer): void;
  /** What is shown now; `before` is what was shown until now, null the first time. */
  protected abstract compute(before: Snapshot | null): Snapshot;
  /** Whether an event asks for a new read; the store may also take from it what it says. */
  protected abstract hears(event: Event): boolean;

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): Snapshot => {
    this.snap ??= this.compute(null);
    return this.snap;
  };

  protected emit(): void {
    if (this.disposed) return;
    this.snap = this.compute(this.snap);
    for (const l of this.listeners) l();
  }

  /** Subscribes to events (before the first read, so nothing is missed) and reads. */
  async start(): Promise<void> {
    this.stops.push(
      this.client.subscribe((event) => {
        if (this.hears(event)) void this.refresh();
      }),
    );
    const off = this.client.onReconnect?.(() => void this.refresh());
    if (off) this.stops.push(off);
    await this.refresh();
  }

  /** Reads again. Only the latest read started may write. */
  async refresh(): Promise<void> {
    // The page has closed: a change that answers afterwards asks nothing more.
    if (this.disposed) return;
    const n = ++this.loads;
    try {
      const answer = await this.read();
      if (n !== this.loads) return;
      this.take(answer);
      this.status = "ready";
      this.error = null;
    } catch (error) {
      if (n !== this.loads) return;
      // Keep what was shown; a later read may succeed.
      this.status = this.status === "ready" ? "ready" : "error";
      this.error = error;
    }
    this.emit();
  }

  /** A change is being sent: a read already on its way began before it and is not the last word. */
  protected overtake(): void {
    this.loads++;
  }

  dispose(): void {
    this.loads++;
    this.disposed = true;
    for (const stop of this.stops) stop();
    this.stops = [];
    this.listeners.clear();
  }
}
