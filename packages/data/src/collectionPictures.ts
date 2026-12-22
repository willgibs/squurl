// The one picture that stands for a collection in the sidebar and wherever else its mark is drawn:
// the cover the person chose while it can still be shown there, else the newest picture in it.
//
// Only marks in sight ask for one (`want`), so a library of hundreds of collections costs the
// queries of a screenful, and none of them hold up the list of collections itself. After a change
// the pictures in sight are read again, at most once in `PICTURES_GAP_MS`: an import says that
// media is ready several times a second.
import type { Collection, CollectionID, Item, ItemID, ItemKind } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";
import { type Clock, systemClock } from "./reading.ts";

/** The least time between two readings of pictures already shown. */
export const PICTURES_GAP_MS = 1000;

/** Every kind that can hold a picture (a PDF is a file with one), and those that nearly always do. */
const MAY: ItemKind[] = ["image", "gif", "video", "url", "post", "file"];
const DO: ItemKind[] = ["image", "gif", "video"];
/** Rows asked for: past a few links without a picture, or saves not read yet. */
const ROWS = 4;
/** Shown as the file it is: it never gets a thumbnail, a color or a size. */
const DRAWING = "image/svg+xml";

/** What is known of a collection: not read yet; its picture; none, for it holds nothing or only
 * items without one (notes, links). */
export type CollectionPicture = Item | "empty" | "words" | undefined;

/** Whether an item can stand for `id`: in it, in sight in the library, its picture ready. */
export function standsFor(item: Item, id: CollectionID): boolean {
  return (
    item.trashedAt === undefined &&
    item.hiddenAt === undefined &&
    item.collectionIds.includes(id) &&
    // The core says a color once it has made the smallest thumbnail, which it reads after that.
    (item.color !== undefined || item.analysis === "done" || item.mime === DRAWING)
  );
}

export class CollectionPictures {
  private collections = new Map<CollectionID, Collection>();
  private readonly pictures = new Map<CollectionID, Item | "empty" | "words">();
  /** The version of its media each picture was read at: its address changes with it. */
  private readonly versions = new Map<CollectionID, number>();
  /** Marks in sight, by collection. */
  private readonly wanted = new Map<CollectionID, number>();
  /** The generation each collection was last read in. */
  private readonly read = new Map<CollectionID, number>();
  private generation = 1;
  private lastTurn = Number.NEGATIVE_INFINITY;
  private turnDue: (() => void) | null = null;
  private queued = false;
  /** A change was heard and the list that follows it has not come. */
  private expected = false;
  private loading = false;
  private disposed = false;
  private readonly listeners = new Set<() => void>();
  private readonly watchers = new Set<() => void>();

  constructor(
    private readonly client: CoreClient,
    private readonly mediaVersion: (id: ItemID) => number = () => 0,
    private readonly clock: Clock = systemClock,
  ) {}

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  get = (id: CollectionID): CollectionPicture => this.pictures.get(id);

  /** Nothing about `id` is still to be read; `onReading` hears each time that may have changed. */
  current(id: CollectionID): boolean {
    return (
      !this.expected && !this.turnDue && !this.loading && this.read.get(id) === this.generation
    );
  }
  onReading(fn: () => void): () => void {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  }
  private tell(): void {
    for (const fn of this.watchers) fn();
  }

  /** A mark came into sight: its picture is read, and kept up to date until released. */
  want(id: CollectionID): () => void {
    this.wanted.set(id, (this.wanted.get(id) ?? 0) + 1);
    this.queue();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const n = (this.wanted.get(id) ?? 1) - 1;
      if (n > 0) this.wanted.set(id, n);
      else this.wanted.delete(id);
    };
  }

  /** The collections changed and are about to be read again, or (`false`) could not be. */
  expect(coming = true): void {
    if (this.expected === coming) return;
    this.expected = coming;
    this.tell();
  }

  /** The core's collections as just read, which it is after every change that can move a picture. */
  follow(collections: readonly Collection[]): void {
    this.expected = false;
    this.collections = new Map(collections.map((c) => [c.id, c]));
    for (const id of this.pictures.keys()) {
      if (this.collections.has(id)) continue;
      this.pictures.delete(id);
      this.versions.delete(id);
      this.read.delete(id);
    }
    // One not read before (a new collection, or the first list) waits for nothing.
    this.queue();
    if (this.turnDue) return;
    const wait = this.lastTurn + PICTURES_GAP_MS - this.clock.now();
    if (wait <= 0) this.turn();
    else {
      this.turnDue = this.clock.after(wait, () => {
        this.turnDue = null;
        this.turn();
      });
    }
    this.tell();
  }

  dispose(): void {
    this.disposed = true;
    this.turnDue?.();
    this.turnDue = null;
    this.listeners.clear();
    this.watchers.clear();
  }

  /** Everything read so far may have changed. */
  private turn(): void {
    this.lastTurn = this.clock.now();
    this.generation++;
    this.queue();
  }

  /** One load for the marks that come into sight together. */
  private queue(): void {
    if (this.queued || this.disposed) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      void this.load();
    });
  }

  private async load(): Promise<void> {
    if (this.loading || this.disposed) return;
    const at = this.generation;
    const due = [...this.wanted.keys()].flatMap((id) => {
      const c = this.collections.get(id);
      return c && this.read.get(id) !== at ? [c] : [];
    });
    if (due.length === 0) return;
    this.loading = true;
    // Also when the read fails: the next change, or the core's return, asks again.
    for (const c of due) this.read.set(c.id, at);
    try {
      this.keep(await this.find(due));
    } catch {
      // The pictures shown stay.
    } finally {
      this.loading = false;
      this.tell();
    }
    // What came into sight, or changed, meanwhile.
    this.queue();
  }

  private async find(list: readonly Collection[]) {
    const found = new Map<CollectionID, Item | "empty" | "words">();
    let left = list;
    for (const kinds of [MAY, DO]) {
      const rows = await Promise.all(left.map((c) => this.newest(c.id, kinds)));
      const ids = left.flatMap((c, i) => [c.coverItemId ?? [], rows[i]?.ids ?? []].flat());
      const items = await this.items([...new Set(ids)]);
      const more: Collection[] = [];
      left.forEach((c, i) => {
        const at = rows[i];
        const item = [c.coverItemId, ...(at?.ids ?? [])]
          .map((id) => id && items.get(id))
          .find((x) => x && standsFor(x, c.id));
        found.set(c.id, item || (c.itemCount > 0 ? "words" : "empty"));
        // Nothing but bare links on top: a picture may lie under them.
        if (!item && at?.full) more.push(c);
      });
      left = more;
      if (left.length === 0) break;
    }
    return found;
  }

  /** The newest items of a collection, down to the first whose picture is ready. */
  private async newest(id: CollectionID, kinds: ItemKind[]) {
    const { rows } = await this.client.call("items.query", {
      filter: { collectionIds: [id], kinds },
      sort: "newest",
      limit: ROWS,
    });
    const ready = rows.findIndex(([, , , color]) => color !== null);
    const ids = rows.slice(0, ready < 0 ? ROWS : ready + 1).map(([item]) => item);
    return { ids, full: rows.length === ROWS };
  }

  private async items(ids: readonly ItemID[]): Promise<Map<ItemID, Item>> {
    const items = new Map<ItemID, Item>();
    for (const part of chunk(ids, LIMITS.getIds)) {
      const answer = await this.client.call("items.get", { ids: part });
      for (const item of answer.items) items.set(item.id, item);
    }
    return items;
  }

  private keep(found: ReadonlyMap<CollectionID, Item | "empty" | "words">): void {
    if (this.disposed) return;
    let changed = false;
    for (const [id, item] of found) {
      if (!this.collections.has(id)) continue;
      const version = typeof item === "string" ? 0 : this.mediaVersion(item.id);
      const was = this.pictures.get(id);
      const same =
        typeof item === "string" || typeof was !== "object"
          ? was === item
          : was.id === item.id && was.rev === item.rev && was.color === item.color;
      if (same && this.versions.get(id) === version) continue;
      this.pictures.set(id, item);
      this.versions.set(id, version);
      changed = true;
    }
    if (changed) for (const fn of this.listeners) fn();
  }
}
