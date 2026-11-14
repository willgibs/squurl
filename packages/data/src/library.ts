// Library-wide state the shell shows around the grid: the library's counts, the collections
// (with a colour mosaic each), the tags and the Inbox count. It follows the core's change events,
// so a change made anywhere (this window, an agent, the extension) shows up here, and it tells
// item listeners which items changed so open views refresh.
import type {
  ChangeEntity,
  ChangesEvent,
  Collection,
  CollectionID,
  ItemID,
  LibraryInfoResult,
  MediaReadyEvent,
  RGB24,
  Tag,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";

export interface LibrarySnapshot {
  status: "loading" | "ready" | "error";
  error: unknown;
  info: LibraryInfoResult | null;
  /** In the core's order (position). */
  collections: readonly Collection[];
  tags: readonly Tag[];
  /** Items in the library that are in no collection; null until counted. */
  inboxCount: number | null;
  /** Up to four dominant colours per collection, newest items first. */
  mosaics: ReadonlyMap<CollectionID, readonly (RGB24 | null)[]>;
}

export interface ItemChange {
  /** Items the change touched; empty with `truncated` when there were too many to list. */
  itemIds: readonly ItemID[];
  truncated: boolean;
  entities: readonly ChangeEntity[];
  /** True when this window made the change. */
  own: boolean;
  /**
   * Derived media (thumbnails, colour, pixel size) became available (`media.ready`): load these
   * items' images again, with `mediaVersion` in the address so an earlier miss is not reused.
   */
  media?: boolean;
}

export interface LibraryStoreOptions {
  /** Count the Inbox (an `unsorted` query). Default true. */
  countInbox?: boolean;
  /** Coalescing delay for list refreshes after events, ms. Default 50. */
  debounceMs?: number;
}

const INITIAL: LibrarySnapshot = {
  status: "loading",
  error: null,
  info: null,
  collections: [],
  tags: [],
  inboxCount: null,
  mosaics: new Map(),
};

const ITEM_ENTITIES = new Set<ChangeEntity>([
  "item",
  "item_media",
  "item_tag",
  "item_color",
  "item_text",
  "collection_item",
]);

export class LibraryStore {
  private snap: LibrarySnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly itemListeners = new Set<(change: ItemChange) => void>();
  private unsubscribe: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private dirty = new Set<"info" | "collections" | "tags" | "inbox">();
  private disposed = false;
  private readonly countInbox: boolean;
  private readonly debounceMs: number;
  /** The id of this window's client, once library.info says it. */
  private selfId: string | null = null;
  /**
   * Loads started per list. Loads overlap (an event arrives while one is in flight) and can
   * finish out of order; only the latest one started may write, so an old answer never
   * replaces a newer one.
   */
  private readonly started = { info: 0, collections: 0, tags: 0, inbox: 0 };
  /** Per item, how many times its media became ready this session; `mediaAll` for everyone. */
  private readonly mediaReady = new Map<ItemID, number>();
  private mediaAll = 0;

  constructor(
    readonly client: CoreClient,
    options: LibraryStoreOptions = {},
  ) {
    this.countInbox = options.countInbox ?? true;
    this.debounceMs = options.debounceMs ?? 50;
  }

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): LibrarySnapshot => this.snap;

  private set(patch: Partial<LibrarySnapshot>): void {
    if (this.disposed) return;
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  /** Item changes, from any client. */
  onItemsChanged(fn: (change: ItemChange) => void): () => void {
    this.itemListeners.add(fn);
    return () => this.itemListeners.delete(fn);
  }

  /** Subscribes to events (before the first read, so nothing is missed) and loads everything. */
  async start(): Promise<void> {
    this.unsubscribe = this.client.subscribe((event) => {
      if (event.event === "changes") this.onChanges(event);
      else if (event.event === "media.ready") this.onMediaReady(event);
    });
    try {
      await Promise.all([this.loadInfo(), this.loadCollections(), this.loadTags()]);
      this.set({ status: "ready", error: null });
    } catch (error) {
      this.set({ status: "error", error });
      return;
    }
    if (this.countInbox) void this.loadInbox().catch(() => {});
  }

  /** Loads again after an error. */
  retry(): Promise<void> {
    this.unsubscribe?.();
    this.set({ status: "loading", error: null });
    return this.start();
  }

  /**
   * A token that changes each time an item's derived media becomes ready (0 until then). Put it
   * in the image address so the image is requested again: an image that missed (asked for
   * before its thumbnail existed) is not loaded again for the same address.
   */
  mediaVersion(id: ItemID): number {
    return this.mediaAll * 1_000_000 + (this.mediaReady.get(id) ?? 0);
  }

  private onMediaReady(event: MediaReadyEvent): void {
    if (event.truncated) this.mediaAll++;
    for (const id of event.itemIds) this.mediaReady.set(id, (this.mediaReady.get(id) ?? 0) + 1);
    // Derived media is not in the change feed: the rows (size, colour), records and images of
    // these items are refetched as for a change to them. Mosaics show item colours too.
    const change: ItemChange = {
      itemIds: event.itemIds,
      truncated: event.truncated,
      entities: ["item_media", "item_color"],
      own: false,
      media: true,
    };
    for (const l of this.itemListeners) l(change);
    this.dirty.add("collections");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.debounceMs);
  }

  private onChanges(event: ChangesEvent): void {
    const entities = event.entities;
    const own = this.selfId !== null && event.clientId === this.selfId;
    if (entities.some((e) => ITEM_ENTITIES.has(e))) {
      const change: ItemChange = {
        itemIds: event.itemIds,
        truncated: event.truncated,
        entities,
        own,
      };
      for (const l of this.itemListeners) l(change);
      this.dirty.add("info");
      if (this.countInbox) this.dirty.add("inbox");
    }
    if (entities.includes("collection") || entities.includes("collection_item")) {
      this.dirty.add("collections");
    }
    // Trashing an item changes collection counts too.
    if (entities.includes("item")) this.dirty.add("collections");
    if (entities.includes("tag") || entities.includes("item_tag")) this.dirty.add("tags");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.debounceMs);
  }

  private flush(): void {
    const dirty = this.dirty;
    this.dirty = new Set();
    const jobs: Promise<void>[] = [];
    if (dirty.has("info")) jobs.push(this.loadInfo());
    if (dirty.has("collections")) jobs.push(this.loadCollections());
    if (dirty.has("tags")) jobs.push(this.loadTags());
    if (dirty.has("inbox")) jobs.push(this.loadInbox());
    // A failed refresh keeps the last good lists; the next event tries again.
    for (const j of jobs) j.catch(() => {});
  }

  private async loadInfo(): Promise<void> {
    const n = ++this.started.info;
    const info = await this.client.call("library.info");
    this.selfId = info.caller.id;
    if (n === this.started.info) this.set({ info });
  }

  private async loadCollections(): Promise<void> {
    const n = ++this.started.collections;
    const { collections } = await this.client.call("collections.list");
    if (n !== this.started.collections) return;
    const sorted = [...collections].sort((a, b) => a.position - b.position);
    this.set({ collections: sorted });
    const mosaics = new Map<CollectionID, (RGB24 | null)[]>();
    await Promise.all(
      sorted.map(async (c) => {
        const res = await this.client.call("items.query", {
          filter: { collectionId: c.id },
          sort: "newest",
          limit: 4,
        });
        mosaics.set(
          c.id,
          res.rows.map((r) => r[3]),
        );
      }),
    );
    if (n === this.started.collections) this.set({ mosaics });
  }

  private async loadTags(): Promise<void> {
    const n = ++this.started.tags;
    const { tags } = await this.client.call("tags.list");
    if (n !== this.started.tags) return;
    this.set({ tags: [...tags].sort((a, b) => a.name.localeCompare(b.name)) });
  }

  private async loadInbox(): Promise<void> {
    const n = ++this.started.inbox;
    const res = await this.client.call("items.query", {
      filter: { scope: "unsorted" },
      limit: 1,
    });
    if (n === this.started.inbox) this.set({ inboxCount: res.total });
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.unsubscribe?.();
    this.listeners.clear();
    this.itemListeners.clear();
  }
}
