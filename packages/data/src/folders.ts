// The folders Squurl watches and the iPhone's folder (Settings → Capture), from `inbox.folders`.
//
// No event says that a folder went missing or was refused, so the list is read when the store
// starts (the page opened), after each change made here, on every `inbox.arrived` (a count and a
// time moved) and when the transport reconnects; never on a timer. Changes are never shown before
// the service answers: each one is sent, the list is read again, and a refusal rethrows for the
// page to say.
import type {
  ICloudDrive,
  WatchedFolder,
  WatchedFolderAfter,
  WatchedFolderID,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

export interface FoldersSnapshot {
  /** error: the last read failed and nothing was read before it. */
  status: "loading" | "ready" | "error";
  error: unknown;
  /** The ordinary folders, in the order added. */
  folders: readonly WatchedFolder[];
  /** The iPhone's folder once set up. */
  phone: WatchedFolder | undefined;
  iCloudDrive: ICloudDrive;
}

export class FoldersStore {
  private status: FoldersSnapshot["status"] = "loading";
  private error: unknown = null;
  private folders: readonly WatchedFolder[] = [];
  private phone: WatchedFolder | undefined = undefined;
  private iCloudDrive: ICloudDrive = "on";
  private snap: FoldersSnapshot;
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
  getSnapshot = (): FoldersSnapshot => this.snap;

  private compute(): FoldersSnapshot {
    return {
      status: this.status,
      error: this.error,
      folders: this.folders,
      phone: this.phone,
      iCloudDrive: this.iCloudDrive,
    };
  }

  private emit(): void {
    if (this.disposed) return;
    this.snap = this.compute();
    for (const l of this.listeners) l();
  }

  /** Subscribes to arrivals (before the first read, so nothing is missed) and reads the list. */
  async start(): Promise<void> {
    this.unsubscribe = this.client.subscribe((event) => {
      if (event.event === "inbox.arrived") void this.refresh();
    });
    this.offReconnect = this.client.onReconnect?.(() => void this.refresh()) ?? null;
    await this.refresh();
  }

  /** Reads the list again. Only the latest read started may write. */
  async refresh(): Promise<void> {
    if (this.disposed) return;
    const n = ++this.loads;
    try {
      const res = await this.client.call("inbox.folders", {});
      if (n !== this.loads || this.disposed) return;
      this.folders = res.folders.filter((f) => f.kind === "folder");
      this.phone = res.folders.find((f) => f.kind === "phone");
      this.iCloudDrive = res.iCloudDrive;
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

  /** Sends one change, then reads the list again whether it went through or not. */
  private async change<T>(send: () => Promise<T>): Promise<T> {
    // A read already on its way began before this change: it must not be the last word.
    this.loads++;
    try {
      return await send();
    } finally {
      void this.refresh();
    }
  }

  /** Watches a folder by its path (the host's folder panel chose it). */
  add(path: string): Promise<void> {
    return this.change(async () => {
      await this.client.call("inbox.addFolder", { path });
    });
  }

  /** Sets up the iPhone's folder ("I’ve Added It"). */
  addPhone(): Promise<void> {
    return this.change(async () => {
      await this.client.call("inbox.addFolder", { kind: "phone" });
    });
  }

  /** What becomes of a file once it is added ("After adding"). */
  setAfter(id: WatchedFolderID, after: WatchedFolderAfter): Promise<void> {
    return this.change(async () => {
      await this.client.call("inbox.updateFolder", { id, after });
    });
  }

  /** Points a moved folder at its new place ("Locate…"). */
  locate(id: WatchedFolderID, path: string): Promise<void> {
    return this.change(async () => {
      await this.client.call("inbox.updateFolder", { id, path });
    });
  }

  /** Stops watching a folder; what it added stays in the library. */
  remove(id: WatchedFolderID): Promise<void> {
    return this.change(async () => {
      await this.client.call("inbox.removeFolder", { id });
    });
  }

  /** Undo after Stop Watching: the same folder, its count and its client. */
  restore(id: WatchedFolderID): Promise<void> {
    return this.change(async () => {
      await this.client.call("inbox.restoreFolder", { id });
    });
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
