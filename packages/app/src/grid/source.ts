// The grid's data contract, shaped like the Core API's `items.query` (a total,
// compact layout rows, a cursor) and `items.get` (full records by id). The
// host adapts its CoreClient to this; the grid never imports a transport.
import type { LayoutRow } from "./layout.ts";

export interface LayoutPage<Id> {
  total: number;
  rows: readonly LayoutRow<Id>[];
  /** null when there are no more rows. */
  nextCursor: string | null;
}

export interface GridSource<Id, R> {
  /**
   * What these rows were searched for, "" or absent with nothing. Another search shows from its
   * first row; any other new source brings the focused card back into view, if it was in view. Its
   * later pages are asked for once they are wanted (`GridController.wanted`).
   */
  search?: string;
  /**
   * What the rows are of, as a collection. Another place shows from its first row, with nothing chosen
   * and the focus only on a card that is in view there too.
   */
  place?: string;
  /** One page of layout rows. `cursor` is null for the first page. */
  page(cursor: string | null, signal: AbortSignal): Promise<LayoutPage<Id>>;
  /** Full records for ids; ids missing from the result are treated as gone. */
  records(ids: readonly Id[], signal: AbortSignal): Promise<ReadonlyMap<Id, R>>;
}

/**
 * Fetches every layout page eagerly and strictly in order: masonry placement
 * depends on every earlier item, so a page cannot be laid out before the pages
 * ahead of it. 50k rows are about 1 MB, so fetching them all is cheap.
 * Resolves when done; rejects with the abort reason if aborted.
 */
export async function loadAllPages<Id>(
  source: GridSource<Id, unknown>,
  signal: AbortSignal,
  onPage: (page: LayoutPage<Id>) => void,
  /** Where to start: null for the first page, or the cursor of a page that failed. */
  from: string | null = null,
  /** Between the first page and those after it. */
  pause?: () => Promise<void>,
): Promise<void> {
  let cursor: string | null = from;
  do {
    const page: LayoutPage<Id> = await source.page(cursor, signal);
    signal.throwIfAborted();
    onPage(page);
    if (cursor === null && page.nextCursor !== null && pause) {
      await pause();
      signal.throwIfAborted();
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
}

export type FrameScheduler = (fn: () => void) => () => void;

export const rafScheduler: FrameScheduler = (fn) => {
  const h = requestAnimationFrame(() => fn());
  return () => cancelAnimationFrame(h);
};

/**
 * Coalesces record requests into one `records()` call per frame, caches the
 * results, and evicts the oldest records beyond `capacity` (keeping any id the
 * current request still wants).
 */
export class RecordCache<Id, R> {
  private readonly cache = new Map<Id, R>();
  private readonly inflight = new Set<Id>();
  private readonly queued = new Set<Id>();
  /** Cached records that changed in the core, kept until the new ones are here: no card blinks. */
  private readonly old = new Set<Id>();
  /** Ids invalidated while a fetch for them was in flight: that answer is already out of date. */
  private readonly stale = new Set<Id>();
  private cancelFrame: (() => void) | null = null;
  private readonly abort = new AbortController();
  /** Number of `records()` calls made, for tests and probes. */
  batches = 0;

  constructor(
    private readonly source: GridSource<Id, R>,
    private readonly onChange: () => void,
    private readonly schedule: FrameScheduler = rafScheduler,
    private readonly capacity = 4000,
    /** A batch failed; its ids can be requested again. */
    private readonly onError: (error: unknown) => void = () => {},
  ) {}

  get(id: Id): R | undefined {
    return this.cache.get(id);
  }

  /**
   * The record, unless it changed in the core and has not been read again since. A card off screen
   * is not read again until it shows, so what acts on a save asks here; what draws it asks `get`.
   */
  current(id: Id): R | undefined {
    return this.old.has(id) ? undefined : this.cache.get(id);
  }

  get size(): number {
    return this.cache.size;
  }

  /** Records asked for and not here yet. */
  get pending(): number {
    return this.queued.size + this.inflight.size;
  }

  /**
   * What another list read of the same library stands in until it has been read here: a card in both
   * keeps its picture.
   */
  takeOver(other: RecordCache<Id, R>, ids: Iterable<Id>): void {
    for (const id of ids) {
      const record = other.cache.get(id);
      if (record === undefined || this.cache.has(id)) continue;
      this.cache.set(id, record);
      this.old.add(id);
    }
  }

  /** Ask for records; missing and old ones are fetched in the next frame's batch. */
  request(ids: Iterable<Id>): void {
    let added = false;
    for (const id of ids) {
      const hit = this.cache.get(id);
      if (hit !== undefined) {
        // Touch: the Map keeps insertion order, so this makes eviction least-recently-wanted.
        this.cache.delete(id);
        this.cache.set(id, hit);
        if (!this.old.has(id)) continue;
      }
      if (this.inflight.has(id) || this.queued.has(id)) continue;
      this.queued.add(id);
      added = true;
    }
    if (added && !this.cancelFrame) this.cancelFrame = this.schedule(() => this.flush());
  }

  /**
   * These records changed, or with `all` any of them may have: the next request fetches them again,
   * and until then they are the old ones. A card on screen keeps its picture, and what it shows can
   * be opened at once; a save that has gone is forgotten when the answer lacks it.
   */
  invalidate(ids: Iterable<Id> | "all"): void {
    for (const id of ids === "all" ? new Set([...this.cache.keys(), ...this.inflight]) : ids) {
      if (this.cache.has(id)) this.old.add(id);
      if (this.inflight.has(id)) this.stale.add(id);
    }
  }

  private flush(): void {
    this.cancelFrame = null;
    if (this.queued.size === 0 || this.abort.signal.aborted) return;
    const batch = [...this.queued];
    this.queued.clear();
    for (const id of batch) this.inflight.add(id);
    this.batches++;
    this.source.records(batch, this.abort.signal).then(
      (recs) => {
        if (this.abort.signal.aborted) return;
        const again: Id[] = [];
        for (const id of batch) {
          this.inflight.delete(id);
          if (this.stale.delete(id)) {
            again.push(id);
            continue;
          }
          this.old.delete(id);
          this.cache.delete(id);
          const r = recs.get(id);
          if (r !== undefined) this.cache.set(id, r);
        }
        this.evict(batch);
        this.onChange();
        if (again.length > 0) this.request(again);
      },
      (err) => {
        for (const id of batch) {
          this.inflight.delete(id);
          this.stale.delete(id);
        }
        if (!this.abort.signal.aborted) this.onError(err);
      },
    );
  }

  private evict(keep: readonly Id[]): void {
    let over = this.cache.size - this.capacity;
    if (over <= 0) return;
    const keepSet = new Set(keep);
    for (const id of this.cache.keys()) {
      if (over <= 0) break;
      if (keepSet.has(id)) continue;
      this.cache.delete(id);
      this.old.delete(id);
      over--;
    }
  }

  dispose(): void {
    this.abort.abort();
    this.cancelFrame?.();
    this.cancelFrame = null;
  }
}
