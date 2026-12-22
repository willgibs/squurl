// What the Collections page keeps while the window is up: the shelves read so far with their
// items' records, and where the page and each shelf were scrolled to, so coming back to the page
// finds it as it was left. The page itself comes and goes with the mode.
import type { CollectionID, Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS, type LibraryStore, ShelfStore } from "@squurl/data";
import { useEffect, useState } from "react";
import { RecordCache } from "../grid/source.ts";

/** Records and shown pictures remembered: many screens of shelves, never the whole library. */
const KEPT = 2000;
const RECORD_RETRY_MS = 1000;

export class Shelves {
  readonly store: ShelfStore;
  /** Where the page and each shelf stand, in px scrolled, and the shelf last opened. */
  readonly place = {
    top: 0,
    lefts: new Map<CollectionID, number>(),
    opened: null as CollectionID | null,
  };
  /** Addresses whose picture has been drawn once: they show again without fading in. */
  private readonly drawn = new Set<string>();
  /** The last record of each item, shown while a changed one is read again. */
  private readonly last = new Map<ItemID, Item>();
  private readonly records: RecordCache<ItemID, Item>;
  private readonly listeners = new Set<() => void>();
  private readonly off: (() => void)[];
  private retry: ReturnType<typeof setTimeout> | undefined;
  private version = 0;

  constructor(client: CoreClient, library: LibraryStore) {
    this.store = new ShelfStore(client, library);
    this.records = new RecordCache<ItemID, Item>(
      {
        page: () => Promise.reject(new Error("the shelves ask for records only")),
        async records(ids) {
          const out = new Map<ItemID, Item>();
          for (const part of chunk(ids, LIMITS.getIds)) {
            const { items } = await client.call("items.get", { ids: part });
            for (const item of items) out.set(item.id, item);
          }
          return out;
        },
      },
      () => this.changed(),
      undefined,
      KEPT,
      () => {
        // The shelves in view ask again as they are drawn.
        clearTimeout(this.retry);
        this.retry = setTimeout(() => this.changed(), RECORD_RETRY_MS);
      },
    );
    this.off = [
      this.store.subscribe(() => this.changed()),
      library.onItemsChanged((change) => {
        this.records.invalidate(change.truncated ? "all" : change.itemIds);
        this.changed();
      }),
    ];
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): number => this.version;

  private changed(): void {
    this.version++;
    for (const l of this.listeners) l();
  }

  /** Asks for the records of the items in view that are not here. */
  request(ids: readonly ItemID[]): void {
    this.records.request(ids);
  }

  /** Nothing in view is still on its way. */
  get settled(): boolean {
    return this.store.ready && this.records.pending === 0;
  }

  record(id: ItemID): Item | undefined {
    const now = this.records.get(id);
    if (!now) return this.last.get(id);
    if (this.last.get(id) !== now) {
      this.last.delete(id);
      this.last.set(id, now);
      drop(this.last.keys(), this.last.size - KEPT, (old) => this.last.delete(old));
    }
    return now;
  }

  wasDrawn(src: string): boolean {
    return this.drawn.has(src);
  }
  markDrawn(src: string): void {
    this.drawn.add(src);
    drop(this.drawn.keys(), this.drawn.size - KEPT, (old) => this.drawn.delete(old));
  }

  dispose(): void {
    clearTimeout(this.retry);
    for (const off of this.off) off();
    this.store.dispose();
    this.records.dispose();
    this.listeners.clear();
  }
}

/** Forgets the first `n` of `keys` (maps and sets keep the oldest first). */
function drop<T>(keys: Iterable<T>, n: number, forget: (key: T) => void): void {
  let over = n;
  for (const key of keys) {
    if (over-- <= 0) return;
    forget(key);
  }
}

/** The window's shelves: made again for another library (the samples), null before the first. */
export function useShelves(client: CoreClient, library: LibraryStore | null): Shelves | null {
  const [shelves, setShelves] = useState<Shelves | null>(null);
  useEffect(() => {
    if (!library) return;
    const made = new Shelves(client, library);
    setShelves(made);
    return () => {
      made.dispose();
      setShelves(null);
    };
  }, [client, library]);
  return shelves;
}
