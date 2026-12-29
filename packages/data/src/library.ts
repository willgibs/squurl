// Library-wide state the shell shows around the grid: the library's counts, the collections
// (and a picture for each one in sight), the tags and the Inbox count. It follows the core's
// change events, so a change made anywhere (this window, an agent, the extension) shows up here,
// and it tells item listeners which items changed so open views refresh.
import type {
  AnalysisReadyEvent,
  ChangeEntity,
  ChangesEvent,
  Collection,
  CollectionID,
  ItemID,
  KeptSearch,
  LibraryInfoResult,
  MediaReadyEvent,
  MoveChangedEvent,
  Tag,
  UndoTarget,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Calm } from "./calm.ts";
import { CollectionPictures } from "./collectionPictures.ts";
import {
  type Clock,
  nextReading,
  READING_INFO_GAP_MS,
  type ReadingProgress,
  systemClock,
} from "./reading.ts";
import { Retry } from "./retry.ts";

export interface LibrarySnapshot {
  status: "loading" | "ready" | "error";
  error: unknown;
  info: LibraryInfoResult | null;
  /** In the core's order (position). */
  collections: readonly Collection[];
  /** Those a person keeps out of sight (`collections.hide`), in the same order. */
  hidden: readonly Collection[];
  /** The one of either that new saves go to (`collections.saveHere`); null for the Inbox. */
  savesTo: CollectionID | null;
  tags: readonly Tag[];
  /** The kept searches, in their order. */
  searches: readonly KeptSearch[];
  /** Items in the library that are in no collection; null until counted. */
  inboxCount: number | null;
  /** The note while many pictures wait to be read; null when there is none. */
  reading: ReadingProgress | null;
}

export interface ItemChange {
  /** Items the change touched; with `truncated` not all of them, so any item may have changed. */
  itemIds: readonly ItemID[];
  truncated: boolean;
  entities: readonly ChangeEntity[];
  /**
   * Shown without waiting: this window made the change, or the core was out of reach and any may
   * have been missed. What others do comes in runs, and is read again at its own pace (`Calm`).
   */
  atOnce: boolean;
  /**
   * Derived media (thumbnails, colour, pixel size) became available (`media.ready`): load these
   * items' images again, with `mediaVersion` in the address so an earlier miss is not reused.
   */
  media?: boolean;
}

/** An optimistic change to the collections list, laid over the core's list until it agrees. */
export type CollectionsChange = (list: readonly Collection[]) => readonly Collection[];

export interface LibraryStoreOptions {
  /** Count the Inbox (an `unsorted` query). Default true. */
  countInbox?: boolean;
  /** Read the kept searches. Default true; false for a client that may not ask for them. */
  keptSearches?: boolean;
  /** Coalescing delay for list refreshes after events, ms. Default 50. */
  debounceMs?: number;
  /** Time for the limit on reading `library.info` after `analysis.ready`. Default the system's. */
  clock?: Clock;
}

const INITIAL: LibrarySnapshot = {
  status: "loading",
  error: null,
  info: null,
  collections: [],
  hidden: [],
  savesTo: null,
  tags: [],
  searches: [],
  inboxCount: null,
  reading: null,
};

const ITEM_ENTITIES = new Set<ChangeEntity>([
  "item",
  "item_media",
  "item_tag",
  "item_color",
  "item_text",
  "item_detail",
  "item_description",
  "collection_item",
]);

/** Whether two answers of `collections.list` say the same: what shows the first can keep it. */
const sameList = (a: readonly Collection[], b: readonly Collection[]): boolean =>
  a.length === b.length && JSON.stringify(a) === JSON.stringify(b);

/** While folders come in, a change of this many saves is a part of them and not a person's own. */
const RUN_ITEMS = 20;

export class LibraryStore {
  private snap: LibrarySnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly itemListeners = new Set<(change: ItemChange) => void>();
  /** The collection that new saves went to and whose deletion has been said, by whoever did it. */
  savesEndSaid: CollectionID | null = null;
  private unsubscribe: (() => void) | null = null;
  private offReconnect: (() => void) | null = null;
  private dirty = new Set<"info" | "collections" | "tags" | "inbox" | "searches">();
  private disposed = false;
  private readonly countInbox: boolean;
  private readonly keptSearches: boolean;
  private readonly debounceMs: number;
  private readonly clock: Clock;
  /** When the lists are read again. */
  private readonly calm: Calm;
  /** Folders come in, or are taken back. */
  private moving = false;
  get inMove(): boolean {
    return this.moving;
  }
  /** Cancels the read of `library.info` that is due after `analysis.ready`, if one is. */
  private infoDue: (() => void) | null = null;
  /** When lists that could not be read are tried again. */
  private readonly tries: Retry;
  private lastAnalysisInfo = Number.NEGATIVE_INFINITY;
  /** The id of this window's client, once library.info says it. */
  private selfId: string | null = null;
  /**
   * Loads started per list. Loads overlap (an event arrives while one is in flight) and can
   * finish out of order; only the latest one started may write, so an old answer never
   * replaces a newer one.
   */
  private readonly started = { info: 0, collections: 0, tags: 0, inbox: 0, searches: 0 };
  /** Per item, how many times its media became ready this session; `mediaAll` for everyone. */
  private readonly mediaReady = new Map<ItemID, number>();
  private mediaAll = 0;
  /** The core's collections, before optimistic changes are laid over them. */
  private baseCollections: readonly Collection[] = [];
  /** Which collections were out of sight at the last read; null before the first one. */
  private unseen: string | null = null;
  /**
   * Optimistic collection changes, in the order made. `committedAt` is 0 until the core
   * confirms; then the first collections load started at or after it drops the change.
   */
  private readonly overlays = new Map<number, { apply: CollectionsChange; committedAt: number }>();
  private nextOverlay = 1;

  /** One picture for each collection in sight, read again whenever the collections are. */
  readonly pictures: CollectionPictures;

  constructor(
    readonly client: CoreClient,
    options: LibraryStoreOptions = {},
  ) {
    this.countInbox = options.countInbox ?? true;
    this.keptSearches = options.keptSearches ?? true;
    this.debounceMs = options.debounceMs ?? 50;
    this.clock = options.clock ?? systemClock;
    this.calm = new Calm(this.clock, () => this.flush());
    this.tries = new Retry(this.clock, () => this.flush());
    this.pictures = new CollectionPictures(client, (id) => this.mediaVersion(id), this.clock);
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
      else if (event.event === "move.changed") this.onMove(event);
      else if (event.event === "media.ready") this.onMediaReady(event);
      else if (event.event === "analysis.ready") this.onAnalysisReady(event);
    });
    this.offReconnect = this.client.onReconnect?.(() => this.onReconnect()) ?? null;
    try {
      await Promise.all([
        this.loadInfo(),
        this.loadCollections(),
        this.loadTags(),
        this.keptSearches && this.loadSearches(),
      ]);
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
    this.offReconnect?.();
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

  /**
   * The core is reachable again after a gap: every event sent meanwhile is lost, so everything
   * shown is read again. Item listeners get a change that touches every item (and its media).
   */
  private onReconnect(): void {
    if (this.disposed) return;
    if (this.snap.status === "error") {
      void this.retry();
      return;
    }
    this.mediaAll++;
    const change: ItemChange = {
      itemIds: [],
      truncated: true,
      entities: [...ITEM_ENTITIES],
      atOnce: true,
      media: true,
    };
    for (const l of this.itemListeners) l(change);
    for (const d of ["info", "tags"] as const) this.dirty.add(d);
    if (this.keptSearches) this.dirty.add("searches");
    this.markCollections();
    if (this.countInbox) this.dirty.add("inbox");
    this.flush();
  }

  /** Reads the collections again now (a change was refused because the list moved on). */
  reloadCollections(): Promise<void> {
    return this.loadCollections().catch(() => {});
  }

  /** Reads the kept searches again now (a change was refused because the list moved on). */
  reloadSearches(): Promise<void> {
    return this.loadSearches().catch(() => {});
  }

  private onMediaReady(event: MediaReadyEvent): void {
    if (event.truncated) this.mediaAll++;
    for (const id of event.itemIds) this.mediaReady.set(id, (this.mediaReady.get(id) ?? 0) + 1);
    // Derived media is not in the change feed: the rows (size, colour), records and images of
    // these items are refetched as for a change to them. One of them may stand for a collection, and
    // the pictures have their own pace; the list of collections says nothing of media.
    const change: ItemChange = {
      itemIds: event.itemIds,
      truncated: event.truncated,
      entities: ["item_media", "item_color"],
      atOnce: false,
      media: true,
    };
    for (const l of this.itemListeners) l(change);
    this.pictures.mediaReady();
  }

  private onAnalysisReady(event: AnalysisReadyEvent): void {
    // Analysis (palette, text in a picture) is derived and not in the change feed, as media is:
    // these records are refetched as for a change to them. A search by text or by color may now
    // match them; the row itself (size, colour, image) is unchanged, so no image reloads.
    const change: ItemChange = {
      itemIds: event.itemIds,
      truncated: event.truncated,
      entities: ["item_text"],
      atOnce: false,
    };
    for (const l of this.itemListeners) l(change);
    this.readInfoSoon();
  }

  /**
   * The pending count after `analysis.ready`: read at once, or at the end of the two-second gap
   * since the last such read. That trailing read delivers the final count.
   */
  private readInfoSoon(): void {
    if (this.infoDue) return;
    const wait = this.lastAnalysisInfo + READING_INFO_GAP_MS - this.clock.now();
    if (wait <= 0) {
      this.readInfoForAnalysis();
      return;
    }
    this.infoDue = this.clock.after(wait, () => {
      this.infoDue = null;
      this.readInfoForAnalysis();
    });
  }

  private readInfoForAnalysis(): void {
    if (this.disposed) return;
    this.lastAnalysisInfo = this.clock.now();
    this.loadInfo().catch(() => {});
  }

  /** Reads `library.info` again now (the window became active). */
  refreshInfo(): void {
    if (this.disposed) return;
    this.loadInfo().catch(() => {});
  }

  /**
   * While folders come in or are taken back, hundreds of saves change several times a second, in the
   * name of whoever asked for it: read at the pace of what others do, not at once each time. The
   * first of them is read at once all the same, and the end as well.
   */
  private onMove({ move }: MoveChangedEvent): void {
    const was = this.moving;
    this.moving = move?.state === "moving" || move?.state === "taking_back";
    if (!was || this.moving) return;
    const entities = [...ITEM_ENTITIES];
    for (const l of this.itemListeners)
      l({ itemIds: [], truncated: false, entities, atOnce: true });
    this.markCollections();
    this.flush();
  }

  private onChanges(event: ChangesEvent): void {
    const entities = event.entities;
    const atOnce =
      event.clientId === this.selfId && !(this.moving && event.itemIds.length >= RUN_ITEMS);
    const items = entities.some((e) => ITEM_ENTITIES.has(e));
    // A renamed tag changes the tag's row alone, so its event names no items; yet the record of
    // every item that carries it holds the old name. A tag put on or taken off items, new or
    // not, names them.
    const tagAlone = !items && entities.includes("tag");
    if (items || tagAlone) {
      const change: ItemChange = {
        itemIds: event.itemIds,
        truncated: event.truncated || tagAlone,
        entities,
        atOnce,
      };
      for (const l of this.itemListeners) l(change);
    }
    if (items) {
      this.dirty.add("info");
      if (this.countInbox) this.dirty.add("inbox");
    }
    if (entities.includes("collection") || entities.includes("collection_item")) {
      this.markCollections();
    }
    // Trashing an item changes collection counts too.
    if (entities.includes("item")) this.markCollections();
    if (entities.includes("tag") || entities.includes("item_tag")) this.dirty.add("tags");
    if (this.keptSearches && (entities.includes("search") || this.searchesName(event)))
      this.dirty.add("searches");
    if (this.dirty.size > 0) this.calm[atOnce ? "soon" : "ask"](this.debounceMs);
  }

  /** What the kept searches ask for by id may have another name now, or be gone or back. */
  private searchesName({ entities, itemIds, truncated }: ChangesEvent): boolean {
    const named = this.snap.searches.flatMap((s) => s.conditions);
    return (
      (entities.includes("tag") && named.some((c) => c.type === "tag")) ||
      (entities.includes("collection") && named.some((c) => c.type === "collection")) ||
      (entities.includes("item") &&
        named.some((c) => c.type === "like" && (truncated || itemIds.includes(c.id))))
    );
  }

  /** The list is read again soon, and the pictures with it: until then they may be old. */
  private markCollections(): void {
    this.dirty.add("collections");
    this.pictures.expect();
  }

  private flush(): void {
    const ended = this.calm.begin();
    this.tries.stop();
    const dirty = [...this.dirty];
    this.dirty.clear();
    const load = {
      info: () => this.loadInfo(),
      collections: () => this.loadCollections(),
      tags: () => this.loadTags(),
      inbox: () => this.loadInbox(),
      searches: () => this.loadSearches(),
    };
    void Promise.allSettled(dirty.map((what) => load[what]())).then((done) => {
      ended();
      const failed = dirty.filter((_, i) => done[i]?.status === "rejected");
      if (failed.length === 0) this.tries.done();
      if (failed.length === 0 || this.disposed) return;
      // The last good lists stay, and are read again later, or with the next event.
      for (const what of failed) this.dirty.add(what);
      this.tries.later();
    });
  }

  private async loadInfo(): Promise<void> {
    const n = ++this.started.info;
    const info = await this.client.call("library.info");
    this.selfId = info.caller.id;
    if (n === this.started.info) {
      this.set({ info, reading: nextReading(this.snap.reading, info.analysisPendingCount) });
    }
  }

  // ----------------------------------------------------- optimistic collections

  /** The collections as shown: the core's list with pending optimistic changes applied. */
  private shownCollections(): readonly Collection[] {
    let list = this.baseCollections;
    for (const o of this.overlays.values()) list = o.apply(list);
    return list;
  }

  /** Shows a change to the collections at once. Returns a token for `commit` or `rollback`. */
  changeCollections(apply: CollectionsChange): number {
    const token = this.nextOverlay++;
    this.overlays.set(token, { apply, committedAt: 0 });
    this.set({ collections: this.shownCollections() });
    return token;
  }

  /** The core confirmed the change: keep showing it until a fresh list includes it. */
  commitCollections(token: number): Promise<void> {
    const o = this.overlays.get(token);
    if (!o) return Promise.resolve();
    o.committedAt = this.started.collections + 1;
    return this.loadCollections().catch(() => {});
  }

  /** The core refused the change: show the list as it was. */
  rollbackCollections(token: number): void {
    if (this.overlays.delete(token)) this.set({ collections: this.shownCollections() });
  }

  /** Has new saves go to a collection, or to the Inbox for null, and shows it at once. */
  async saveHere(id: CollectionID | null): Promise<{ undo?: UndoTarget }> {
    // A list that was asked for before this says how it was.
    ++this.started.collections;
    const before = this.snap.savesTo;
    this.set({ savesTo: id });
    try {
      const { activityId } = await this.client.call("collections.saveHere", { id });
      return activityId ? { undo: { kind: "activity", id: activityId } } : {};
    } catch (error) {
      this.set({ savesTo: before });
      throw error;
    } finally {
      void this.loadCollections().catch(() => {});
    }
  }

  private async loadCollections(): Promise<void> {
    const n = ++this.started.collections;
    let collections: readonly Collection[];
    let hidden: readonly Collection[] | undefined;
    let savesTo: CollectionID | undefined;
    try {
      ({ collections, hidden, savesTo } = await this.client.call("collections.list"));
    } catch (error) {
      if (n === this.started.collections) this.pictures.expect(false);
      throw error;
    }
    if (n !== this.started.collections) return;
    // The core's order: parents before their children, each level by position.
    if (!sameList(this.baseCollections, collections)) this.baseCollections = collections;
    for (const [token, o] of this.overlays) {
      if (o.committedAt > 0 && o.committedAt <= n) this.overlays.delete(token);
    }
    const shown = this.shownCollections();
    const unseen = hidden ?? INITIAL.hidden;
    // Both at once: what goes from the one comes to the other.
    const same = sameList(this.snap.hidden, unseen);
    if (shown !== this.snap.collections || !same)
      this.set({ collections: shown, ...(same ? {} : { hidden: unseen }) });
    if ((savesTo ?? null) !== this.snap.savesTo) this.set({ savesTo: savesTo ?? null });
    this.pictures.follow(unseen.length > 0 ? [...collections, ...unseen] : collections);
    this.followSight(unseen);
  }

  /**
   * Items go out of sight, and come back, with the collections they are in. Nothing of theirs changes,
   * so no event names them: whatever shows items reads them again, and what counts them does.
   */
  private followSight(hidden: readonly Collection[]): void {
    const unseen = hidden
      .map((c) => c.id)
      .sort()
      .join();
    const was = this.unseen;
    this.unseen = unseen;
    if (was === null || was === unseen) return;
    const change = { itemIds: [], truncated: true, entities: [...ITEM_ENTITIES], atOnce: true };
    for (const l of this.itemListeners) l(change);
    for (const d of ["info", "tags"] as const) this.dirty.add(d);
    if (this.countInbox) this.dirty.add("inbox");
    this.calm.soon(0);
  }

  private async loadTags(): Promise<void> {
    const n = ++this.started.tags;
    const { tags } = await this.client.call("tags.list");
    if (n !== this.started.tags) return;
    this.set({ tags: [...tags].sort((a, b) => a.name.localeCompare(b.name)) });
  }

  private async loadSearches(): Promise<void> {
    const n = ++this.started.searches;
    const { searches } = await this.client.call("searches.list");
    if (n === this.started.searches) this.showSearches(searches);
  }

  /**
   * The kept searches as the core answered them. What a person did here is shown at once by the
   * answer to it: a list still on its way is older and is not shown after it.
   */
  showSearches(searches: readonly KeptSearch[]): void {
    this.started.searches++;
    if (JSON.stringify(searches) !== JSON.stringify(this.snap.searches)) this.set({ searches });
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
    this.calm.stop();
    this.infoDue?.();
    this.infoDue = null;
    this.tries.stop();
    this.unsubscribe?.();
    this.offReconnect?.();
    this.listeners.clear();
    this.itemListeners.clear();
    this.pictures.dispose();
  }
}
