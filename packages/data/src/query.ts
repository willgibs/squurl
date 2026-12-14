// One windowed `items.query` as a live list of layout rows. The grid pulls the first load page by
// page (it lays out as pages arrive); after that the query refreshes itself when the core says
// something changed and hands the grid whole new row lists. Optimistic removals (trash, hide)
// are applied on top until the core confirms or refuses them.
import type {
  ChangeEntity,
  Item,
  ItemFilter,
  ItemID,
  ItemSort,
  ItemsQueryResult,
  LayoutRow,
} from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { PartialChangeError } from "./actions.ts";
import { chunk, LIMITS } from "./limits.ts";

export interface ViewQuery {
  filter: ItemFilter;
  sort: ItemSort;
}

/** Shaped like the grid's `LayoutPage`. */
export interface RowPage {
  total: number;
  rows: readonly LayoutRow[];
  nextCursor: string | null;
}

export type RowsListener = (rows: readonly LayoutRow[], total: number) => void;

export interface ItemQueryOptions {
  /** Rows per `items.query` page. Default 2,000 (the contract's default). */
  pageSize?: number;
}

const sameRows = (a: readonly LayoutRow[], b: readonly LayoutRow[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as LayoutRow;
    const y = b[i] as LayoutRow;
    if (x[0] !== y[0] || x[1] !== y[1] || x[2] !== y[2] || x[3] !== y[3]) return false;
  }
  return true;
};

/** Which change entities can alter the rows of a query with this filter. */
export function affectsQuery(filter: ItemFilter, entities: readonly ChangeEntity[]): boolean {
  for (const e of entities) {
    if (e === "item" || e === "item_media" || e === "item_color") return true;
    // A batch's later change may tag an item or put it in a collection, which adds it.
    if (e === "item_tag" && (filter.tagIds || filter.untagged || filter.text || filter.batchId)) {
      return true;
    }
    if (
      e === "collection_item" &&
      (filter.collectionIds || filter.scope === "unsorted" || filter.batchId)
    ) {
      return true;
    }
    if (e === "item_text" && filter.text) return true;
  }
  return false;
}

export class ItemQuery {
  private base: LayoutRow[] = [];
  private baseTotal = 0;
  private loaded = false;
  private refreshWanted = false;
  private refreshing = false;
  private readonly removals = new Map<number, { ids: Set<ItemID>; committedAt: number }>();
  private nextToken = 1;
  /** Counts refreshes started, so a confirmed removal is dropped only by a later refresh. */
  private refreshSeq = 0;
  private readonly listeners = new Set<RowsListener>();
  private disposed = false;
  private readonly pageSize: number;
  /** Counts first-page loads, so a refresh that overlaps a reload is not applied. */
  private generation = 0;

  constructor(
    readonly client: CoreClient,
    readonly query: ViewQuery,
    options: ItemQueryOptions = {},
  ) {
    this.pageSize = options.pageSize ?? LIMITS.pageSize;
  }

  /** True once the first load has every page. */
  get complete(): boolean {
    return this.loaded;
  }

  // ------------------------------------------------------------ grid source

  /** One page of layout rows; `cursor` null starts the query. */
  async page(cursor: string | null, signal: AbortSignal): Promise<RowPage> {
    if (cursor === null) {
      // The grid starts over (a retry or a remount): nothing is emitted until it has every page.
      this.generation++;
      this.loaded = false;
    }
    const res = await this.fetchPage(cursor);
    signal.throwIfAborted();
    if (cursor === null) this.base = [];
    for (const row of res.rows) this.base.push(row);
    this.baseTotal = res.total;
    if (res.cursor === null) {
      this.loaded = true;
      if (this.refreshWanted) queueMicrotask(() => this.refresh());
    }
    const removed = this.removedIds();
    const rows = removed.size ? res.rows.filter((r) => !removed.has(r[0])) : res.rows;
    return { total: res.total - removed.size, rows, nextCursor: res.cursor };
  }

  /** Full records for what is on screen, 500 per call. */
  async records(ids: readonly ItemID[], signal: AbortSignal): Promise<Map<ItemID, Item>> {
    const out = new Map<ItemID, Item>();
    const calls = chunk(ids, LIMITS.getIds).map((part) =>
      this.client.call("items.get", { ids: part }),
    );
    for (const res of await Promise.all(calls)) {
      for (const item of res.items) out.set(item.id, item);
    }
    signal.throwIfAborted();
    return out;
  }

  /** One page from the core; `cursor` null asks from the start. Another list overrides it. */
  protected fetchPage(cursor: string | null): Promise<ItemsQueryResult> {
    return this.client.call(
      "items.query",
      cursor === null
        ? { filter: this.query.filter, sort: this.query.sort, limit: this.pageSize }
        : { cursor, limit: this.pageSize },
    );
  }

  /** Whether a change of these entities can alter the rows (the shell refreshes on it). */
  affectedBy(entities: readonly ChangeEntity[]): boolean {
    return affectsQuery(this.query.filter, entities);
  }

  // ------------------------------------------------------------ live rows

  /** The rows as shown: the core's rows minus pending optimistic removals. */
  rows(): readonly LayoutRow[] {
    const removed = this.removedIds();
    return removed.size ? this.base.filter((r) => !removed.has(r[0])) : this.base;
  }

  get total(): number {
    return this.baseTotal - (this.base.length - this.rows().length);
  }

  /** Called with whole new row lists after the first load (a refresh, an optimistic change). */
  subscribe(listener: RowsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    if (this.disposed || !this.loaded) return;
    const rows = this.rows();
    const total = this.total;
    for (const l of this.listeners) l(rows, total);
  }

  private removedIds(): Set<ItemID> {
    if (this.removals.size === 0) return new Set();
    const out = new Set<ItemID>();
    for (const r of this.removals.values()) for (const id of r.ids) out.add(id);
    return out;
  }

  /**
   * Fetches every page again and, if anything differs, hands the new rows to the listeners.
   * Calls made while one runs are folded into one more run.
   */
  async refresh(): Promise<void> {
    if (this.disposed) return;
    if (!this.loaded || this.refreshing) {
      this.refreshWanted = true;
      return;
    }
    this.refreshing = true;
    this.refreshWanted = false;
    const seq = ++this.refreshSeq;
    const generation = this.generation;
    try {
      const fresh = await this.fetchAll();
      if (this.disposed) return;
      if (generation !== this.generation) {
        // The grid reloaded meanwhile and owns `base` until it is done; refresh after that.
        this.refreshWanted = true;
        return;
      }
      // Removals the core confirmed before this refresh started are now in its answer.
      let dropped = false;
      for (const [token, r] of this.removals) {
        if (r.committedAt > 0 && r.committedAt <= seq) {
          this.removals.delete(token);
          dropped = true;
        }
      }
      const changed = !sameRows(fresh.rows, this.base) || fresh.total !== this.baseTotal;
      this.base = fresh.rows;
      this.baseTotal = fresh.total;
      if (changed || dropped) this.emit();
    } finally {
      this.refreshing = false;
    }
    if (this.refreshWanted) await this.refresh();
  }

  private async fetchAll(): Promise<{ rows: LayoutRow[]; total: number }> {
    for (let attempt = 0; ; attempt++) {
      try {
        const rows: LayoutRow[] = [];
        let total = 0;
        let cursor: string | null = null;
        do {
          const res: ItemsQueryResult = await this.fetchPage(cursor);
          for (const row of res.rows) rows.push(row);
          total = res.total;
          cursor = res.cursor;
        } while (cursor !== null && !this.disposed);
        return { rows, total };
      } catch (error) {
        // The feed restarted under us: start the query again, once.
        if (error instanceof CoreError && error.code === "CURSOR_EXPIRED" && attempt === 0)
          continue;
        throw error;
      }
    }
  }

  // ------------------------------------------------------- optimistic edits

  /** Hides ids from the rows at once. Returns a token for `commit` or `rollback`. */
  removeOptimistic(ids: Iterable<ItemID>): number {
    const token = this.nextToken++;
    this.removals.set(token, { ids: new Set(ids), committedAt: 0 });
    this.emit();
    return token;
  }

  /**
   * The core confirmed the change: keep hiding the ids until a refresh shows them gone. `only`
   * narrows it to the ids that did change (part of a batch failed); the others show again.
   */
  commit(token: number, only?: Iterable<ItemID>): void {
    const r = this.removals.get(token);
    if (!r) return;
    r.committedAt = this.refreshSeq + 1;
    if (only) {
      r.ids = new Set(only);
      this.emit();
    }
    void this.refresh().catch(() => {});
  }

  /** The core refused the change: show the ids again. */
  rollback(token: number): void {
    if (this.removals.delete(token)) this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
  }
}

/**
 * Runs a change that takes `ids` out of the current view (trash, restore, hide, unhide): they
 * leave the grid at once, come back if the core refuses, and stay gone once it confirms. When
 * only part of a split change went through, that part stays gone and the rest comes back.
 */
export async function withOptimisticRemoval<T>(
  query: ItemQuery | null,
  ids: readonly ItemID[],
  change: () => Promise<T>,
): Promise<T> {
  const token = query?.removeOptimistic(ids) ?? 0;
  try {
    const result = await change();
    query?.commit(token);
    return result;
  } catch (error) {
    if (error instanceof PartialChangeError) query?.commit(token, error.doneIds);
    else query?.rollback(token);
    throw error;
  }
}
