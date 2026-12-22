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
import { type Clock, systemClock } from "./reading.ts";

/**
 * After a refresh fails the rows are read again this much later, twice as long after each failure
 * in a row, up to the most. A change heard meanwhile brings the next read forward, but never
 * closer than this to the failure. The first is the grid's own wait after a page that failed.
 */
export const REFRESH_RETRY_MS = 1000;
export const REFRESH_RETRY_MOST_MS = 30_000;

export interface ViewQuery {
  filter: ItemFilter;
  sort: ItemSort;
}

/**
 * A layout row as a view takes it. A note's has a fifth value, how much text it holds; a sixth says
 * that it is a link with a picture of its page, whose card has a foot.
 */
export type ViewRow = readonly [...LayoutRow, text?: number, page?: boolean];

/** An answer's rows, each with what the answer says of it beside them (`textAmounts`, `pages`). */
export function rowsOf(
  res: Pick<ItemsQueryResult, "rows" | "textAmounts" | "pages">,
): readonly ViewRow[] {
  const amounts = res.textAmounts?.length === res.rows.length ? res.textAmounts : undefined;
  const pages = new Set(res.pages);
  if (!amounts && pages.size === 0) return res.rows;
  return res.rows.map((row, i) =>
    pages.has(i) ? [...row, 0, true] : amounts?.[i] ? [...row, amounts[i]] : row,
  );
}

/** Shaped like the grid's `LayoutPage`. */
export interface RowPage {
  total: number;
  rows: readonly ViewRow[];
  nextCursor: string | null;
}

export type RowsListener = (rows: readonly ViewRow[], total: number) => void;

export interface ItemQueryOptions {
  /** Rows per `items.query` page. Default 2,000 (the contract's default). */
  pageSize?: number;
  /** Time for the wait after a failed refresh. Default the system's. */
  clock?: Clock;
}

const sameRows = (a: readonly ViewRow[], b: readonly ViewRow[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as ViewRow;
    const y = b[i] as ViewRow;
    if (
      x[0] !== y[0] ||
      x[1] !== y[1] ||
      x[2] !== y[2] ||
      x[3] !== y[3] ||
      x[4] !== y[4] ||
      x[5] !== y[5]
    )
      return false;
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
    // Words match tag names, and a renamed tag changes only its own row.
    if ((e === "item_text" || e === "tag") && filter.text) return true;
    // A picture's reading (`analysis.ready`) comes as its text, its colors with it: until then the
    // core finds it by none, so a search by color gains it now. (0 is a color: black.)
    if (e === "item_text" && filter.color !== undefined) return true;
  }
  return false;
}

export class ItemQuery {
  private base: ViewRow[] = [];
  private baseTotal = 0;
  private loaded = false;
  /** A refresh was asked for that no read has answered yet: a failed one keeps it set. */
  private wanted = false;
  private running: Promise<void> | null = null;
  /** Refreshes failed in a row, when the last one did, and the retry that waits. */
  private failures = 0;
  private failedAt = 0;
  private cancelRetry: (() => void) | null = null;
  /** The removals changed during the first load, after pages had been handed over. */
  private unsaid = false;
  private readonly removals = new Map<number, { ids: Set<ItemID>; committedAt: number }>();
  private nextToken = 1;
  /** Counts refreshes started, so a confirmed removal is dropped only by a later refresh. */
  private refreshSeq = 0;
  private readonly listeners = new Set<RowsListener>();
  private disposed = false;
  private readonly pageSize: number;
  private readonly clock: Clock;
  /** Counts first-page loads, so a refresh that overlaps a reload is not applied. */
  private generation = 0;

  constructor(
    readonly client: CoreClient,
    readonly query: ViewQuery,
    options: ItemQueryOptions = {},
  ) {
    this.pageSize = options.pageSize ?? LIMITS.pageSize;
    this.clock = options.clock ?? systemClock;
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
    if (cursor === null) {
      this.base = [];
      this.unsaid = false;
    }
    const rows = rowsOf(res);
    for (const row of rows) this.base.push(row);
    this.baseTotal = res.total;
    this.failures = 0;
    const page = { total: this.total, rows: this.shown(rows), nextCursor: res.cursor };
    if (res.cursor === null) {
      this.loaded = true;
      // Earlier pages were handed over with other removals: say the rows again as they are now.
      if (this.unsaid) this.emit();
      void this.run();
    }
    return page;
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
  rows(): readonly ViewRow[] {
    return this.shown(this.base);
  }

  /** The core's total less the pending removals among its rows (it may have let some go). */
  get total(): number {
    return this.baseTotal - (this.base.length - this.rows().length);
  }

  /** Called with whole new row lists after the first load (a refresh, an optimistic change). */
  subscribe(listener: RowsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    if (this.disposed) return;
    this.unsaid = !this.loaded;
    if (this.unsaid) return;
    const rows = this.rows();
    const total = this.total;
    for (const l of this.listeners) l(rows, total);
  }

  /** `rows` minus the pending optimistic removals. */
  private shown(rows: readonly ViewRow[]): readonly ViewRow[] {
    if (this.removals.size === 0) return rows;
    const removed = new Set<ItemID>();
    for (const r of this.removals.values()) for (const id of r.ids) removed.add(id);
    return rows.filter((r) => !removed.has(r[0]));
  }

  /**
   * Fetches every page again and, if anything differs, hands the new rows to the listeners.
   * Calls made while one runs are folded into one more run. During the first load it waits for
   * the last page. A failure is never thrown: the rows stay as they are and are read again later
   * (`REFRESH_RETRY_MS`). Resolves once nothing is left to read, or the read failed.
   */
  refresh(): Promise<void> {
    this.wanted = true;
    return this.run();
  }

  /** The one place a refresh starts: reads until none is wanted or one fails. */
  private run(): Promise<void> {
    if (this.running) return this.running;
    if (!this.wanted || !this.loaded || this.disposed) return Promise.resolve();
    this.cancelRetry?.();
    this.cancelRetry = null;
    const wait = this.failures > 0 ? this.failedAt + REFRESH_RETRY_MS - this.clock.now() : 0;
    if (wait > 0) {
      this.retryIn(wait);
      return Promise.resolve();
    }
    this.running = (async () => {
      try {
        while (this.wanted && this.loaded && !this.disposed) {
          this.wanted = false;
          if (await this.read()) continue;
          this.wanted = true;
          this.failedAt = this.clock.now();
          this.retryIn(Math.min(REFRESH_RETRY_MS * 2 ** this.failures++, REFRESH_RETRY_MOST_MS));
          return;
        }
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  private retryIn(ms: number): void {
    if (this.disposed) return;
    this.cancelRetry = this.clock.after(ms, () => {
      this.cancelRetry = null;
      void this.run();
    });
  }

  /** One refresh; false when the core did not answer every page. */
  private async read(): Promise<boolean> {
    const seq = ++this.refreshSeq;
    const generation = this.generation;
    let fresh: { rows: ViewRow[]; total: number };
    try {
      fresh = await this.fetchAll();
    } catch {
      return false;
    }
    this.failures = 0;
    if (this.disposed) return true;
    if (generation !== this.generation) {
      // The grid reloaded meanwhile and owns `base` until it is done; refresh after that.
      this.wanted = true;
      return true;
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
    return true;
  }

  private async fetchAll(): Promise<{ rows: ViewRow[]; total: number }> {
    for (let attempt = 0; ; attempt++) {
      try {
        const rows: ViewRow[] = [];
        let total = 0;
        let cursor: string | null = null;
        do {
          const res: ItemsQueryResult = await this.fetchPage(cursor);
          for (const row of rowsOf(res)) rows.push(row);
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
    void this.refresh();
  }

  /** The core refused the change: show the ids again. */
  rollback(token: number): void {
    if (this.removals.delete(token)) this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.listeners.clear();
  }
}

/**
 * A search's total alone, kept as the core has it: read, refreshed and compared as the grid's rows
 * are, so a count shown beside a search changes when that search's rows would.
 */
export class ItemCount extends ItemQuery {
  protected override async fetchPage(): Promise<ItemsQueryResult> {
    const { filter } = this.query;
    const { total } = await this.client.call("items.query", { filter, limit: 1 });
    return { rows: [], total, cursor: null };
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
