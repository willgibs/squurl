// Which saves' files are missing from the library (lane MF1). The Core API 1.0.0 says so only
// when asked: `items.media { ids, variant: "original" }` puts an id in `missing` when its original
// is not on disk. `missing` also holds saves that have no original at all (a link, a note) and
// unknown ids, so only saves kept as a file are asked about. The answers are kept for the session.
import type { Event, Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

/** The most ids one `items.media` call takes. */
export const MEDIA_MAX_IDS = 50;

const KEPT_AS_FILE: ReadonlySet<Item["kind"]> = new Set(["image", "gif", "video", "file"]);

/** A save kept as a file (a picture, a GIF, a video, a document): the only ones asked about. */
export function keptAsFile(item: Pick<Item, "kind">): boolean {
  return KEPT_AS_FILE.has(item.kind);
}

/** When the asks of one moment are sent; the window sends them after the frame that drew them. */
export type Later = (fn: () => void) => void;
const soon: Later = (fn) => void setTimeout(fn, 0);

/**
 * The session's map of missing files. `want` with the records a view loaded: each save kept as a
 * file is asked about once, in calls of at most 50. It is asked again when its record changes
 * (a `changes` event), when a `media.ready` names it (its media changed: the core also says so
 * when an original leaves the library folder or comes back while it runs), when its card's picture
 * fails (`failed`), and on `recheck` (the focused view's original failed, a host command refused
 * it, or an add found it a duplicate).
 * A failed ask marks nothing (it is asked again on the next of those). `getSnapshot` is the set of missing ids; it changes identity only when that set does.
 */
export class MissingFiles {
  /** Every save kept as a file that a view loaded. */
  private readonly files = new Set<ItemID>();
  private readonly missing = new Set<ItemID>();
  private readonly answered = new Set<ItemID>();
  /** The newest ask for each id still waiting: an older answer never overwrites a newer one. */
  private readonly asking = new Map<ItemID, number>();
  private tickets = 0;
  private queued = new Set<ItemID>();
  private flushing = false;
  /** Each id found again, with the mark it was found at (see `mark`). */
  private readonly foundAt = new Map<ItemID, number>();
  private marks = 0;
  private snap: ReadonlySet<ItemID> = new Set();
  private readonly listeners = new Set<() => void>();
  private readonly foundListeners = new Set<(ids: readonly ItemID[]) => void>();
  private readonly off: (() => void)[] = [];
  private disposed = false;

  constructor(
    readonly client: CoreClient,
    private readonly later: Later = soon,
  ) {
    this.off.push(client.subscribe((e) => this.onEvent(e)));
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): ReadonlySet<ItemID> => this.snap;

  isMissing(id: ItemID): boolean {
    return this.missing.has(id);
  }

  /** Called with the ids whose files were missing and are there again. */
  onFound(fn: (ids: readonly ItemID[]) => void): () => void {
    this.foundListeners.add(fn);
    return () => this.foundListeners.delete(fn);
  }

  /** A point in the session: `foundSince` tells whether an id was found again after it. */
  mark(): number {
    return this.marks;
  }
  foundSince(id: ItemID, mark: number): boolean {
    return (this.foundAt.get(id) ?? -1) > mark;
  }

  /** The records a view loaded: those kept as a file and never asked about are asked soon. */
  want(items: Iterable<Pick<Item, "id" | "kind">>): void {
    if (this.disposed) return;
    for (const item of items) {
      if (!keptAsFile(item)) continue;
      this.files.add(item.id);
      if (!this.answered.has(item.id) && !this.asking.has(item.id)) this.queued.add(item.id);
    }
    this.flushSoon();
  }

  /**
   * Saves whose picture failed to load: the file may have gone since it was asked about (the
   * card shows its mark then, with no check of every file). Each kept as a file is asked about
   * again soon, whatever the last answer was, in the same calls as `want`'s, unless it is known
   * missing: its picture failing then says nothing new (and a `media.ready` that names a file
   * has already asked, so the reload it causes would ask twice).
   */
  failed(items: Iterable<Pick<Item, "id" | "kind">>): void {
    if (this.disposed) return;
    for (const item of items) {
      if (!keptAsFile(item)) continue;
      this.files.add(item.id);
      if (!this.asking.has(item.id) && !this.missing.has(item.id)) this.queued.add(item.id);
    }
    this.flushSoon();
  }

  private flushSoon(): void {
    if (this.queued.size > 0 && !this.flushing) {
      this.flushing = true;
      this.later(() => {
        this.flushing = false;
        const ids = [...this.queued];
        this.queued = new Set();
        void this.ask(ids);
      });
    }
  }

  /** Asks again now about the ids kept as a file that a view loaded; resolves once answered. */
  recheck(ids: readonly ItemID[]): Promise<void> {
    return this.ask(ids.filter((id) => this.files.has(id)));
  }

  private async ask(ids: readonly ItemID[]): Promise<void> {
    const calls: Promise<void>[] = [];
    for (let i = 0; i < ids.length; i += MEDIA_MAX_IDS) {
      calls.push(this.askOnce(ids.slice(i, i + MEDIA_MAX_IDS)));
    }
    await Promise.all(calls);
  }

  private async askOnce(ids: readonly ItemID[]): Promise<void> {
    if (this.disposed || ids.length === 0) return;
    const ticket = ++this.tickets;
    for (const id of ids) this.asking.set(id, ticket);
    const mine = (id: ItemID) => this.asking.get(id) === ticket;
    let answer: { missing: readonly ItemID[]; pending: readonly ItemID[] };
    try {
      answer = await this.client.call("items.media", { ids: [...ids], variant: "original" });
    } catch {
      // A check that cannot run marks nothing; the card stays as it is.
      for (const id of ids) if (mine(id)) this.asking.delete(id);
      return;
    }
    if (this.disposed) return;
    const missing = new Set(answer.missing);
    const pending = new Set(answer.pending);
    const found: ItemID[] = [];
    let changed = false;
    for (const id of ids) {
      if (!mine(id)) continue;
      this.asking.delete(id);
      // Still being made: neither missing nor known to be there; the next load asks again.
      if (pending.has(id)) {
        this.answered.delete(id);
        continue;
      }
      this.answered.add(id);
      const was = this.missing.has(id);
      const is = missing.has(id);
      if (was === is) continue;
      changed = true;
      if (is) this.missing.add(id);
      else {
        this.missing.delete(id);
        this.foundAt.set(id, ++this.marks);
        found.push(id);
      }
    }
    if (changed) {
      this.snap = new Set(this.missing);
      for (const l of this.listeners) l();
    }
    if (found.length > 0) for (const l of this.foundListeners) l(found);
  }

  private onEvent(e: Event): void {
    if (e.event === "changes") {
      void this.recheck(e.itemIds.filter((id) => this.answered.has(id) || this.asking.has(id)));
    } else if (e.event === "media.ready") {
      // The core names a save whose original left the library folder (no variant) or came back
      // (`original`) while it runs, removed, moved or put back in Finder; MF0's put-back of a
      // file added again says `original` too. Those ask again about every loaded file they
      // name; previews being made (thumbnails only) ask only about the missing. A truncated
      // event asks only about the missing: every file loaded would be too many.
      const files = e.variants.length === 0 || e.variants.includes("original");
      const asked = (id: ItemID) => this.answered.has(id) || this.asking.has(id);
      const ids = e.truncated
        ? [...this.missing]
        : e.itemIds.filter((id) => this.missing.has(id) || (files && asked(id)));
      void this.recheck(ids);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const off of this.off) off();
    this.listeners.clear();
    this.foundListeners.clear();
  }
}
