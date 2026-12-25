// One windowed `items.query` as a live list of layout rows. The grid pulls the first load page by
// page (it lays out as pages arrive); after that the query follows what the core says has changed
// (`changed`): it reads the saves named, where nothing but their own rows can be different or where
// their records say what became of them (`plainList.ts`), or else its pages again. Optimistic
// removals (trash, hide) are applied on top until the core confirms or refuses them.
import { isPage } from "@squurl/api/page-card";
import type {
  ChangeEntity,
  ClosestAnswer,
  Item,
  ItemFilter,
  ItemID,
  ItemSort,
  ItemsQueryResult,
  LayoutRow,
} from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { PartialChangeError } from "./actions.ts";
import { Calm } from "./calm.ts";
import { typedForm } from "./conditions.ts";
import type { ItemChange } from "./library.ts";
import { chunk, LIMITS } from "./limits.ts";
import { type Followed, follow, isPlain } from "./plainList.ts";
import { type Clock, systemClock } from "./reading.ts";

/**
 * After a refresh fails the rows are read again this much later, twice as long after each failure
 * in a row, up to the most. A change heard meanwhile brings the next read forward, but never
 * closer than this to the failure. The first is the grid's own wait after a page that failed.
 */
export const REFRESH_RETRY_MS = 1000;
export const REFRESH_RETRY_MOST_MS = 30_000;

/**
 * How long a save named by an event waits for the grid to ask for its record, whose answer holds its
 * row too. Those the grid does not ask for (they are off screen) are then read together.
 */
export const ROWS_WAIT_MS = 50;

/** So many saves changed at once are more work to read one by one than the pages of the list. */
export const FOLLOWED_MOST = 2000;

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

/** The row of a save as its record gives it, the same as `rowsOf` gives it. */
export function rowOf(item: Item): ViewRow {
  const row: LayoutRow = [item.id, item.width, item.height, item.color ?? null];
  if (isPage(item)) return [...row, 0, true];
  return item.textAmount ? [...row, item.textAmount] : row;
}

/** Shaped like the grid's `LayoutPage`. */
export interface RowPage {
  total: number;
  rows: readonly ViewRow[];
  nextCursor: string | null;
}

/**
 * `only`: nothing but these rows is different, each where it was. Without it anything may be.
 * `reordered`: these are the rows in another order than the last (`ItemQuery.orderBy`).
 */
export type RowsListener = (
  rows: readonly ViewRow[],
  total: number,
  only?: readonly ViewRow[],
  reordered?: boolean,
) => void;

export interface ItemQueryOptions {
  /** Rows per `items.query` page. Default 2,000 (the contract's default). */
  pageSize?: number;
  /** Time for the wait after a failed refresh. Default the system's. */
  clock?: Clock;
}

const sameRow = (x: ViewRow, y: ViewRow): boolean =>
  x[0] === y[0] &&
  x[1] === y[1] &&
  x[2] === y[2] &&
  x[3] === y[3] &&
  x[4] === y[4] &&
  x[5] === y[5];

const sameRows = (a: readonly ViewRow[], b: readonly ViewRow[]): boolean =>
  a.length === b.length && a.every((row, i) => sameRow(row, b[i] as ViewRow));

/**
 * The rows of a page whose saves are not in `had`, which they join. Where the order follows what can
 * change (the best match, the closest color), a save changed between two pages can come again on the
 * later one. The read that its change brings puts it in its place.
 */
function notHad(page: readonly ViewRow[], had: Set<ItemID>): ViewRow[] {
  return page.filter(([id]) => {
    if (had.has(id)) return false;
    had.add(id);
    return true;
  });
}

/**
 * What is read from a save's own file: its size, kind and colors (`media.ready`), then its palette
 * and words (`analysis.ready`). It is not in the change feed, and events for it come in bursts.
 */
const FROM_FILES: ReadonlySet<ChangeEntity> = new Set(["item_media", "item_color", "item_text"]);

/**
 * Whether what was read from a file can put its save in or out of a query, or in another place.
 * By the contract and the core only one order and four conditions ask for any of it:
 * - the order `by_color`: goes by the palette, which counts once the picture has been read.
 * - `kinds`: a save's kind is taken from its name until its file is read.
 * - `picture`: so is whether it has a picture of its own.
 * - `color`: found by the palette, and ordered by it (`nearest_color` exists only beside a color).
 * - `text`: finds the words in a picture and what it shows, and orders by them (`best_match`, which
 *   exists only beside words); they come with `item_text` alone.
 * Everything else is a person's or an app's doing and in the change feed: where a save is filed, its
 * tags, its batch, and what the other orders go by (`addedAt`, `viewCount`). The size, which changes
 * how a row is laid out, orders and filters nothing.
 */
export function filesDecide(
  filter: ItemFilter,
  entities: readonly ChangeEntity[],
  sort?: ItemSort,
): boolean {
  const read = entities.filter((e) => FROM_FILES.has(e));
  if (read.length === 0) return false;
  if (filter.color !== undefined || sort === "by_color") return true;
  if (read.includes("item_text") && filter.text) return true;
  const media = read.some((e) => e !== "item_text");
  return media && (Boolean(filter.kinds?.length) || filter.picture !== undefined);
}

/** Which change entities can alter the rows of a query with this filter, in this order. */
export function affectsQuery(
  filter: ItemFilter,
  entities: readonly ChangeEntity[],
  sort?: ItemSort,
): boolean {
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
    // Words match those of a detail, and a batch may point at a part of an item it did not add.
    if (e === "item_detail" && (filter.text || filter.batchId)) return true;
    // Words match tag names, and a renamed tag changes only its own row.
    if ((e === "item_text" || e === "tag") && filter.text) return true;
    // A picture's reading (`analysis.ready`) comes as its text, its colors with it: until then the
    // core finds it by none, so a search by color gains it now. (0 is a color: black.) And in the
    // order by color it stood at the end.
    if (e === "item_text" && (filter.color !== undefined || sort === "by_color")) return true;
  }
  return false;
}

/**
 * Where no save has every word, what comes closest is shown, and said to be that. Not for a typed
 * form that names nothing ("color:reddish"): it was not meant as words, and the page says so.
 */
const asksForClosest = ({ text }: ItemFilter): boolean => !!text && typedForm(text) === null;

/** The core does not know a cursor any more: the query has to start again. */
const expired = (error: unknown): boolean =>
  error instanceof CoreError && error.code === "CURSOR_EXPIRED";

export class ItemQuery {
  private base: ViewRow[] = [];
  private baseTotal = 0;
  private loaded = false;
  /** The saves on the pages of the first load so far. */
  private had = new Set<ItemID>();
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
  private readonly closestListeners = new Set<() => void>();
  /** Undefined until the first answer, which is always told. */
  private nearest: ClosestAnswer | null | undefined;
  private disposed = false;
  /** Saves named by an event whose rows wait to be read. */
  private readonly due = new Set<ItemID>();
  private cancelDue: (() => void) | null = null;
  /** Saves a change named that may have come, gone or changed, and wait to be read (`follow`). */
  private readonly named = new Set<ItemID>();
  private following = false;
  /** Those are to be read as soon as what is being read is here. */
  private again = false;
  /** Something changed that only the list's pages can tell. */
  private pagesOnly = false;
  /** Where each save stands in `base`; made when first asked for, and good until rows move. */
  private places: Map<ItemID, number> | null = null;
  /** When every page is read again for what others do. */
  private readonly calm: Calm;
  private readonly pageSize: number;
  private readonly clock: Clock;
  /** Counts first-page loads, so a refresh that overlaps a reload is not applied. */
  private generation = 0;
  private asked: ViewQuery;
  /** The order of the rows in `base`. */
  private inOrder: ItemSort;

  constructor(
    readonly client: CoreClient,
    query: ViewQuery,
    options: ItemQueryOptions = {},
  ) {
    this.asked = query;
    this.inOrder = query.sort;
    this.pageSize = options.pageSize ?? LIMITS.pageSize;
    this.clock = options.clock ?? systemClock;
    this.calm = new Calm(this.clock, () => this.catchUp());
  }

  get query(): ViewQuery {
    return this.asked;
  }

  /**
   * The same saves in another order: the rows stay as they are until all of them are here in it,
   * so whoever shows them can move them to their new places.
   */
  orderBy(sort: ItemSort): Promise<void> {
    if (sort === this.asked.sort) return Promise.resolve();
    this.asked = { ...this.asked, sort };
    return this.refresh();
  }

  /** Another list of the same saves with the rows this one has; null while they are not all here. */
  copy(): ItemQuery | null {
    if (!this.loaded || this.running || this.disposed) return null;
    const made = new ItemQuery(this.client, this.asked);
    made.base = [...this.base];
    made.baseTotal = this.baseTotal;
    made.loaded = true;
    return made;
  }

  /**
   * The order of another list of the same saves, whose rows are all here already: these take them at
   * once and nothing is read. False when they could not be taken, and `orderBy` has to read them.
   */
  takeOrder(other: ItemQuery): boolean {
    const { filter, sort } = other.query;
    const same = JSON.stringify(filter) === JSON.stringify(this.asked.filter);
    if (!same || sort === this.asked.sort || this.disposed) return false;
    if (!this.loaded || this.running || !other.loaded || other.running) return false;
    this.asked = { ...this.asked, sort };
    this.inOrder = sort;
    this.base = [...other.base];
    this.baseTotal = other.baseTotal;
    this.places = null;
    this.emit(undefined, true);
    return true;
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
      this.had = new Set();
      this.inOrder = this.asked.sort;
    }
    let res: Pick<ItemsQueryResult, "total" | "cursor">;
    let rows: readonly ViewRow[];
    try {
      const answer = await this.fetchPage(cursor);
      res = answer;
      signal.throwIfAborted();
      rows = notHad(rowsOf(answer), this.had);
    } catch (error) {
      // The core was replaced, or its feed restarted, between two pages: it knows none of the
      // cursors given out before. Everything is read again and the load ends with what is left.
      if (cursor === null || !expired(error)) throw error;
      const fresh = await this.fetchAll();
      signal.throwIfAborted();
      this.say(fresh.closest);
      const had = this.base;
      // The pages the grid has came from the core before: it gets every row again if they differ.
      if (!sameRows(fresh.rows.slice(0, had.length), had)) this.unsaid = true;
      this.base = fresh.rows.slice(0, had.length);
      rows = fresh.rows.slice(had.length);
      res = { total: fresh.total, cursor: null };
    }
    signal.throwIfAborted();
    if (cursor === null) {
      this.say((res as ItemsQueryResult).closest);
      this.base = [];
      this.unsaid = false;
    }
    for (const row of rows) this.base.push(row);
    this.places = null;
    this.baseTotal = res.total;
    this.failures = 0;
    const page = { total: this.total, rows: this.shown(rows), nextCursor: res.cursor };
    if (res.cursor === null) {
      this.loaded = true;
      this.had.clear();
      // Earlier pages were handed over with other removals: say the rows again as they are now.
      if (this.unsaid) this.emit();
      void this.run();
      this.goOn();
    }
    return page;
  }

  /**
   * Full records for what is on screen, 500 per call. An answer holds the rows too: a save an event
   * named is not read a second time for its row.
   */
  async records(ids: readonly ItemID[], signal: AbortSignal): Promise<Map<ItemID, Item>> {
    const rows = this.takeDue((id) => ids.includes(id));
    const out = await this.readRecords(ids, rows);
    signal.throwIfAborted();
    return out;
  }

  /** Reads the records of `ids` and puts what they say of the saves in `rows` in their rows. */
  private async readRecords(
    ids: readonly ItemID[],
    rows: readonly ItemID[],
  ): Promise<Map<ItemID, Item>> {
    const { generation, refreshSeq } = this;
    const out = new Map<ItemID, Item>();
    try {
      const calls = chunk(ids, LIMITS.getIds).map((part) =>
        this.client.call("items.get", { ids: part }),
      );
      for (const res of await Promise.all(calls)) {
        for (const item of res.items) out.set(item.id, item);
      }
    } catch (error) {
      // Every page is read instead, which has a rule for a core that goes on failing.
      if (rows.length > 0) void this.refresh();
      throw error;
    }
    // Beside a read of every page it cannot be told which of the two is newer.
    if (generation === this.generation && refreshSeq === this.refreshSeq) this.putRows(rows, out);
    else this.addDue(rows);
    return out;
  }

  /** One page from the core; `cursor` null asks from the start. Another list overrides it. */
  protected fetchPage(cursor: string | null): Promise<ItemsQueryResult> {
    return this.client.call(
      "items.query",
      cursor === null
        ? {
            filter: this.query.filter,
            sort: this.query.sort,
            limit: this.pageSize,
            ...(asksForClosest(this.query.filter) ? { closest: true } : {}),
          }
        : { cursor, limit: this.pageSize },
    );
  }

  /** How the words were taken where no save has them all as they are; null for matches. */
  get closest(): ClosestAnswer | null {
    return this.nearest ?? null;
  }

  /** Called with the first answer and when `closest` is another, before its rows are handed over. */
  subscribeClosest(listener: () => void): () => void {
    this.closestListeners.add(listener);
    return () => this.closestListeners.delete(listener);
  }

  private say(closest: ClosestAnswer | null = null): void {
    if (JSON.stringify(closest) === JSON.stringify(this.nearest)) return;
    this.nearest = closest;
    for (const l of this.closestListeners) l();
  }

  /** Whether a change of these entities can alter the rows. */
  affectedBy(entities: readonly ChangeEntity[]): boolean {
    return affectsQuery(this.query.filter, entities, this.query.sort);
  }

  /** Whether the records of saves say if they are in this list, and where. */
  protected get isPlain(): boolean {
    return isPlain(this.query);
  }

  /** Whether what was read from a file can alter which saves the rows are, or their order. */
  protected decidedBy(entities: readonly ChangeEntity[]): boolean {
    return filesDecide(this.query.filter, entities, this.query.sort);
  }

  // ------------------------------------------------------------ what changed

  /**
   * Something changed in the library: reads again what that can have altered here, and no more, at
   * once for what this window did or missed, calmly for what others do.
   * - What was read from a file alters its save's own row only, unless it can decide the answer.
   * - What was changed in the feed can alter which saves these are. A plain list reads the saves
   *   named, and their records say it; any other reads every page.
   * - Where not all are named, or none is (a gap in which any change may have been missed), it is
   *   every page.
   */
  changed(change: Pick<ItemChange, "itemIds" | "truncated" | "entities" | "atOnce">): void {
    const { entities, itemIds } = change;
    if (!this.affectedBy(entities)) return;
    const files = entities.every((e) => FROM_FILES.has(e));
    if (files && !change.truncated && !this.decidedBy(entities)) {
      this.addDue(itemIds);
      return;
    }
    if (this.isPlain && !change.truncated && itemIds.length > 0) {
      for (const id of itemIds) this.named.add(id);
    } else this.pagesOnly = true;
    if (change.atOnce) this.catchUp();
    else this.calm.ask();
  }

  /** Reads what the changes heard so far can have altered. */
  private catchUp(): void {
    if (this.pagesOnly || this.named.size > FOLLOWED_MOST) void this.refresh();
    else if (!this.loaded || this.running || this.following) this.again = true;
    else void this.follow();
  }

  /** A read has ended: what had to wait for it is read now. */
  private goOn(): void {
    this.readRowsSoon();
    if (!this.again) return;
    this.again = false;
    this.catchUp();
  }

  /** Reads the saves a change named and puts them in the list where they belong, or takes them out. */
  private async follow(): Promise<void> {
    if (this.named.size === 0 || this.disposed) return;
    const named = [...this.named];
    const pages = Math.ceil(this.base.length / this.pageSize);
    if (named.length / LIMITS.getIds > Math.max(1, pages)) return this.refresh();
    this.named.clear();
    for (const id of named) this.due.delete(id);
    const { generation, refreshSeq } = this;
    // The core did these before it is asked, so its answer holds them.
    const confirmed = [...this.removals.values()].filter((r) => r.committedAt > 0);
    const isStill = () =>
      generation === this.generation && refreshSeq === this.refreshSeq && !this.disposed;
    this.following = true;
    const ended = this.calm.begin();
    let found: Followed | null = null;
    try {
      found = await follow(this.query, this.base, named, pages, async (some) => {
        const out = new Map<ItemID, Item>();
        const calls = isStill() ? chunk(some, LIMITS.getIds) : [];
        const answers = calls.map((part) => this.client.call("items.get", { ids: part }));
        for (const res of await Promise.all(answers))
          for (const item of res.items) out.set(item.id, item);
        return out;
      });
    } catch {
      // Every page is read instead, which has a rule for a core that goes on failing.
    } finally {
      ended();
      this.following = false;
    }
    if (this.disposed) return;
    if (!isStill()) {
      // Every page was asked for meanwhile, and it cannot be told which of the two is newer.
      for (const id of named) this.named.add(id);
      this.again = true;
    } else if (found) this.put(found, named, confirmed);
    else this.pagesOnly = this.again = true;
    this.goOn();
  }

  /** Takes what came and went into the rows. */
  private put(
    { stay, gone, come }: Followed,
    named: readonly ItemID[],
    confirmed: readonly { ids: Set<ItemID> }[],
  ): void {
    const was = this.removals.size > 0 ? this.rows() : null;
    const moved = come.length > 0 || gone.size > 0;
    const only: ViewRow[] = [];
    const rows = [...this.base];
    for (const { item, at } of stay) {
      const row = rowOf(item);
      if (sameRow(row, rows[at] as ViewRow)) continue;
      rows[at] = row;
      only.push(row);
    }
    if (moved) {
      this.base = [];
      let next = 0;
      for (let at = 0; at <= rows.length; at++) {
        for (; come[next]?.at === at; next++)
          this.base.push(rowOf((come[next] as Followed["come"][number]).item));
        if (at < rows.length && !gone.has(at)) this.base.push(rows[at] as ViewRow);
      }
      this.places = null;
    } else this.base = rows;
    // Every row is here, also where the last page's total was of another moment than the first's rows.
    this.baseTotal = this.base.length;
    // Of what the core confirmed the rows tell now, also of a save it left where it was.
    for (const [token, r] of this.removals) {
      if (!confirmed.includes(r)) continue;
      for (const id of named) r.ids.delete(id);
      if (r.ids.size === 0) this.removals.delete(token);
    }
    // What was hidden here already and has gone now is nothing new to draw.
    if (was ? !sameRows(this.rows(), was) : moved || only.length > 0)
      this.emit(moved || was ? undefined : only);
  }

  private addDue(ids: readonly ItemID[]): void {
    for (const id of ids) this.due.add(id);
    this.readRowsSoon();
  }

  /** Takes saves whose rows wait off the list, those that have a row here. */
  private takeDue(wanted: (id: ItemID) => boolean = () => true): ItemID[] {
    if (this.due.size === 0 || !this.loaded || this.running) return [];
    this.places ??= new Map(this.base.map((row, i) => [row[0], i]));
    const taken: ItemID[] = [];
    for (const id of this.due) {
      if (!wanted(id)) continue;
      this.due.delete(id);
      if (this.places.has(id)) taken.push(id);
    }
    return taken;
  }

  /** The rows that wait are read soon; after the first load or a read of every page, if one runs. */
  private readRowsSoon(): void {
    if (this.due.size === 0 || this.cancelDue || this.disposed) return;
    this.cancelDue = this.clock.after(ROWS_WAIT_MS, () => {
      this.cancelDue = null;
      const ids = this.takeDue();
      if (ids.length === 0) return;
      // So many that every page is fewer calls (a small library, or a great import).
      if (ids.length / LIMITS.getIds > Math.ceil(this.base.length / this.pageSize)) {
        this.calm.ask();
      } else void this.readRecords(ids, ids).catch(() => {});
    });
  }

  /** Puts what the records say in the rows of `ids`, and says which rows are different now. */
  private putRows(ids: readonly ItemID[], items: ReadonlyMap<ItemID, Item>): void {
    if (this.disposed) return;
    const only: ViewRow[] = [];
    let base: ViewRow[] | null = null;
    for (const id of ids) {
      const at = this.places?.get(id);
      const item = items.get(id);
      if (at === undefined || !item) continue;
      const row = rowOf(item);
      if (sameRow(row, this.base[at] as ViewRow)) continue;
      base ??= [...this.base];
      base[at] = row;
      only.push(row);
    }
    if (!base) return;
    this.base = base;
    this.emit(only);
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

  /** Called with the rows as they are now after the first load: a read, an optimistic change. */
  subscribe(listener: RowsListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(only?: readonly ViewRow[], reordered = false): void {
    if (this.disposed) return;
    this.unsaid = !this.loaded;
    if (this.unsaid) return;
    const rows = this.rows();
    const total = this.total;
    for (const l of this.listeners) l(rows, total, only, reordered);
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
        this.goOn();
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
    // It answers what was asked for before it: the calm read and the rows that wait.
    const ended = this.calm.begin();
    const answered = [...this.due];
    this.due.clear();
    this.named.clear();
    this.pagesOnly = false;
    const { sort } = this.query;
    let fresh: Awaited<ReturnType<ItemQuery["fetchAll"]>>;
    try {
      fresh = await this.fetchAll();
    } catch {
      for (const id of answered) this.due.add(id);
      return false;
    } finally {
      ended();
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
    this.places = null;
    this.baseTotal = fresh.total;
    const reordered = sort !== this.inOrder;
    this.inOrder = sort;
    this.say(fresh.closest);
    if (changed || dropped) this.emit(undefined, reordered);
    return true;
  }

  private async fetchAll(): Promise<{
    rows: ViewRow[];
    total: number;
    closest: ClosestAnswer | undefined;
  }> {
    for (let attempt = 0; ; attempt++) {
      try {
        const rows: ViewRow[] = [];
        const had = new Set<ItemID>();
        let total = 0;
        let closest: ClosestAnswer | undefined;
        let cursor: string | null = null;
        do {
          const res: ItemsQueryResult = await this.fetchPage(cursor);
          for (const row of notHad(rowsOf(res), had)) rows.push(row);
          total = res.total;
          closest = res.closest;
          cursor = res.cursor;
        } while (cursor !== null && !this.disposed);
        return { rows, total, closest };
      } catch (error) {
        // The feed restarted under us: start the query again, once.
        if (expired(error) && attempt === 0) continue;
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
   * The core confirmed the change: keep hiding the ids until a read shows them gone. `only`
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
    if (this.isPlain && r.ids.size > 0) {
      for (const id of r.ids) this.named.add(id);
      this.catchUp();
    } else void this.refresh();
  }

  /** The core refused the change: show the ids again. */
  rollback(token: number): void {
    if (this.removals.delete(token)) this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.calm.stop();
    for (const cancel of [this.cancelRetry, this.cancelDue]) cancel?.();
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
