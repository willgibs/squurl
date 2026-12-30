// The folders Squurl watches and the iPhone's folder (Settings → Capture), from `inbox.folders`.
//
// No event says that a folder went missing or was refused, so the list is read when the store
// starts (the page opened), after each change made here, on every `inbox.arrived` (a count and a
// time moved) and when the transport reconnects; never on a timer. Changes are never shown before
// the service answers: each one is sent, the list is read again, and a refusal rethrows for the
// page to say.
import type {
  Event,
  ICloudDrive,
  InboxFoldersResult,
  WatchedFolder,
  WatchedFolderAfter,
  WatchedFolderID,
} from "@squurl/api/types";
import { type ReadStatus, ReadStore } from "./readStore.ts";

export interface FoldersSnapshot {
  /** error: the last read failed and nothing was read before it. */
  status: ReadStatus;
  error: unknown;
  /** The ordinary folders, in the order added. */
  folders: readonly WatchedFolder[];
  /** The iPhone's folder once set up. */
  phone: WatchedFolder | undefined;
  iCloudDrive: ICloudDrive;
}

export class FoldersStore extends ReadStore<InboxFoldersResult, FoldersSnapshot> {
  private folders: readonly WatchedFolder[] = [];
  private phone: WatchedFolder | undefined = undefined;
  private iCloudDrive: ICloudDrive = "on";

  protected compute(): FoldersSnapshot {
    return {
      status: this.status,
      error: this.error,
      folders: this.folders,
      phone: this.phone,
      iCloudDrive: this.iCloudDrive,
    };
  }

  protected read(): Promise<InboxFoldersResult> {
    return this.client.call("inbox.folders", {});
  }

  protected take(answer: InboxFoldersResult): void {
    this.folders = answer.folders.filter((f) => f.kind === "folder");
    this.phone = answer.folders.find((f) => f.kind === "phone");
    this.iCloudDrive = answer.iCloudDrive;
  }

  protected hears(event: Event): boolean {
    return event.event === "inbox.arrived";
  }

  /** Sends one change, then reads the list again whether it went through or not. */
  private async change(send: () => Promise<unknown>): Promise<void> {
    this.overtake();
    try {
      await send();
    } finally {
      void this.refresh();
    }
  }

  /** Watches a folder by its path (the host's folder panel chose it). */
  add(path: string): Promise<void> {
    return this.change(() => this.client.call("inbox.addFolder", { path }));
  }

  /** Sets up the iPhone's folder ("Done"). */
  addPhone(): Promise<void> {
    return this.change(() => this.client.call("inbox.addFolder", { kind: "phone" }));
  }

  /** What becomes of a file once it is added ("After adding"). */
  setAfter(id: WatchedFolderID, after: WatchedFolderAfter): Promise<void> {
    return this.change(() => this.client.call("inbox.updateFolder", { id, after }));
  }

  /** Points a moved folder at its new place ("Locate…"). */
  locate(id: WatchedFolderID, path: string): Promise<void> {
    return this.change(() => this.client.call("inbox.updateFolder", { id, path }));
  }

  /** Stops watching a folder; what it added stays in the library. */
  remove(id: WatchedFolderID): Promise<void> {
    return this.change(() => this.client.call("inbox.removeFolder", { id }));
  }

  /** Undo after Stop Watching: the same folder, its count and its client. */
  restore(id: WatchedFolderID): Promise<void> {
    return this.change(() => this.client.call("inbox.restoreFolder", { id }));
  }
}
