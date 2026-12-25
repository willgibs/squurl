// The shelves of the Collections page: the first items of each collection and of each kept search.
// Only the shelves near the view are read, a few at a time from the top, and one is read again only
// when a change touches it: its own count or cover, or an item standing on it. So an import costs
// the shelves it fills and no others, and a page of hundreds of collections costs a screenful of
// reads. What a change brings into a search nobody says: the searches in view are asked again after
// any, at a calm pace.
import { isPage } from "@squurl/api/page-card";
import type {
  Collection,
  CollectionID,
  Item,
  ItemID,
  ItemSort,
  KeptSearch,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Calm } from "./calm.ts";
import type { SearchClock } from "./days.ts";
import type { ItemChange } from "./library.ts";
import { rowsOf, type ViewRow } from "./query.ts";
import { type Clock, systemClock } from "./reading.ts";
import { goneFrom, isSearchShelf, type ShelfID, type Shelved } from "./searches.ts";
import { searchQuery } from "./searchQuery.ts";

/** The most items on a shelf; the rest are inside the collection. */
export const SHELF_ITEMS = 60;
/** Shelves read at once. */
const READS = 4;
/** A shelf that keeps changing (items arriving in it) is read at most this often. */
const AGAIN_MS = 250;
/** After a read that failed, twice as long after each failure in a row, up to the most. */
const RETRY_MS = 1000;
const RETRY_MOST_MS = 30_000;

export interface Shelf {
  /** The chosen cover first, then the collection's own order. */
  readonly rows: readonly ViewRow[];
  /** Items in the page, beyond `rows` too. */
  readonly total: number;
}

interface Entry {
  shelf: Shelf;
  ids: ReadonlySet<ItemID>;
  /** What the shelf was read for: another count, cover or order asks again. */
  key: string;
  /** A change named one of its items since. */
  changed: boolean;
}

/** The part of the library store the shelves follow. */
export interface ShelfEvents {
  onItemsChanged(fn: (change: ItemChange) => void): () => void;
}

export class ShelfStore {
  private readonly entries = new Map<ShelfID, Entry>();
  private readonly listeners = new Set<() => void>();
  private byId: ReadonlyMap<ShelfID, Shelved> = new Map();
  private wanted: readonly ShelfID[] = [];
  private order: ItemSort = "newest";
  private hidden: number | undefined;
  /** Shelves being read, and whether a change touched one meanwhile. */
  private readonly reading = new Map<ShelfID, { touched: boolean }>();
  /** When a shelf may be read again, and its failures in a row. */
  private readonly waits = new Map<ShelfID, { until: number; failures: number }>();
  private cancelWake: (() => void) | null = null;
  /** Reads the searches again as items change, and every shelf in the order by color. */
  private readonly calm: Calm;
  /** What `calm` is to read: "all" as pictures are read in the order by color. */
  private again: "searches" | "all" = "searches";
  private roundEnded: (() => void) | null = null;
  private readonly off: () => void;
  private disposed = false;
  private version = 0;

  constructor(
    private readonly client: CoreClient,
    events: ShelfEvents | null,
    private readonly clock: Clock = systemClock,
    /** By which a search's days are reckoned. */
    private readonly today: () => SearchClock = () => ({ now: new Date() }),
  ) {
    this.off = events?.onItemsChanged((change) => this.onChange(change)) ?? (() => {});
    this.calm = new Calm(clock, () => this.readAgain());
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): number => this.version;

  get(id: ShelfID): Shelf | undefined {
    return this.entries.get(id)?.shelf;
  }

  /**
   * The collections and the kept searches as they are now, the order their pages show, and how many
   * items are hidden (an item hidden or shown again changes a shelf and no collection's count).
   */
  follow(
    collections: readonly Collection[],
    order: ItemSort,
    hidden?: number,
    searches: readonly KeptSearch[] = [],
  ): void {
    this.byId = new Map<ShelfID, Shelved>([...collections, ...searches].map((s) => [s.id, s]));
    this.order = order;
    for (const id of this.entries.keys()) if (!this.byId.has(id)) this.entries.delete(id);
    if (hidden !== undefined && this.hidden !== undefined && hidden !== this.hidden) this.touch();
    if (hidden !== undefined) this.hidden = hidden;
    this.pump();
  }

  /** The shelves near the view, from the top; the rest are not read. */
  want(ids: readonly ShelfID[]): void {
    this.wanted = ids;
    this.pump();
  }

  /** Every wanted shelf has been read once. */
  get ready(): boolean {
    return this.wanted.every((id) => this.entries.has(id) || !this.byId.has(id));
  }

  /** What a shelf is read for. A search's days are in it: past midnight it is another search. */
  private keyOf(c: Shelved): string {
    if (isSearchShelf(c)) return JSON.stringify([searchQuery(c, this.today()), this.order]);
    return `${c.itemCount}:${c.coverItemId ?? ""}:${this.order}`;
  }

  private touch(ids?: readonly ItemID[]): void {
    for (const [id, e] of this.entries) {
      if (ids && !ids.some((x) => e.ids.has(x))) continue;
      e.changed = true;
      const r = this.reading.get(id);
      if (r) r.touched = true;
    }
    // A first read under way holds no ids yet to compare.
    for (const [id, r] of this.reading) if (!this.entries.has(id)) r.touched = true;
  }

  private onChange(change: ItemChange): void {
    this.touch(change.truncated ? undefined : change.itemIds);
    this.pump();
    // In the order by color a picture just read can come onto a shelf it did not stand on, and which
    // one is not said. Pictures are read several times a second, so all are asked again calmly.
    const all = this.order === "by_color" && change.entities.includes("item_text");
    if (all) this.again = "all";
    if (all || this.wanted.some((id) => this.entries.has(id) && this.isSearch(id)))
      this.calm[change.atOnce ? "soon" : "ask"](0);
  }

  private isSearch(id: ShelfID): boolean {
    const s = this.byId.get(id);
    return s !== undefined && isSearchShelf(s);
  }

  private readAgain(): void {
    this.roundEnded?.();
    this.roundEnded = this.calm.begin();
    if (this.again === "all") this.touch();
    else for (const [id, e] of this.entries) if (this.isSearch(id)) e.changed = true;
    this.again = "searches";
    this.pump();
    this.endRound();
  }

  /** The round is over once nothing is being read. */
  private endRound(): void {
    if (this.reading.size > 0) return;
    this.roundEnded?.();
    this.roundEnded = null;
  }

  private pump(): void {
    if (this.disposed) return;
    this.cancelWake?.();
    this.cancelWake = null;
    let wake = Number.POSITIVE_INFINITY;
    const now = this.clock.now();
    for (const id of this.wanted) {
      if (this.reading.size >= READS) break;
      const c = this.byId.get(id);
      if (!c || this.reading.has(id)) continue;
      const e = this.entries.get(id);
      if (e && !e.changed && e.key === this.keyOf(c)) continue;
      const wait = this.waits.get(id);
      if (wait && wait.until > now) wake = Math.min(wake, wait.until);
      else void this.read(c);
    }
    if (wake !== Number.POSITIVE_INFINITY) {
      this.cancelWake = this.clock.after(wake - now, () => {
        this.cancelWake = null;
        this.pump();
      });
    }
  }

  /** What a shelf holds, its first rows and how many there are. */
  private async holds(c: Shelved): Promise<Shelf> {
    if (isSearchShelf(c)) {
      // What it asks for is deleted: nothing can have it, and the core knows no such picture.
      if (goneFrom(c).size > 0) return { rows: [], total: 0 };
      const { filter, sort, like } = searchQuery(c, this.today());
      if (like) {
        const res = await this.client.call("items.similar", { id: like, filter });
        const rows = rowsOf(res);
        return { rows, total: rows.length };
      }
      const res = await this.client.call("items.query", {
        filter,
        sort: sort ?? this.order,
        limit: SHELF_ITEMS,
      });
      return { rows: rowsOf(res), total: res.total };
    }
    const res = await this.client.call("items.query", {
      filter: { collectionIds: [c.id] },
      sort: this.order,
      limit: SHELF_ITEMS,
    });
    const all = rowsOf(res);
    return { rows: c.coverItemId ? await this.coverFirst(c, all) : all, total: res.total };
  }

  private async read(c: Shelved): Promise<void> {
    const run = { touched: false };
    this.reading.set(c.id, run);
    const key = this.keyOf(c);
    try {
      const { rows, total } = await this.holds(c);
      this.waits.set(c.id, { until: this.clock.now() + AGAIN_MS, failures: 0 });
      if (this.byId.has(c.id)) {
        this.entries.set(c.id, {
          shelf: { rows: rows.slice(0, SHELF_ITEMS), total },
          ids: new Set(rows.map((r) => r[0])),
          key,
          changed: run.touched,
        });
      }
    } catch {
      const failures = (this.waits.get(c.id)?.failures ?? 0) + 1;
      const wait = Math.min(RETRY_MOST_MS, RETRY_MS * 2 ** (failures - 1));
      this.waits.set(c.id, { until: this.clock.now() + wait, failures });
    }
    this.reading.delete(c.id);
    if (this.disposed) return;
    this.version++;
    for (const l of this.listeners) l();
    this.pump();
    this.endRound();
  }

  /** The chosen cover leads its shelf, also when it stands further in than a shelf goes. */
  private async coverFirst(c: Collection, rows: readonly ViewRow[]): Promise<ViewRow[]> {
    const cover = c.coverItemId;
    const at = rows.findIndex((r) => r[0] === cover);
    if (at >= 0) return [rows[at] as ViewRow, ...rows.slice(0, at), ...rows.slice(at + 1)];
    if (!cover || rows.length < SHELF_ITEMS) return [...rows];
    const item = (await this.client.call("items.get", { ids: [cover] })).items[0];
    return item && standsIn(item, c.id) ? [rowOf(item), ...rows] : [...rows];
  }

  dispose(): void {
    this.disposed = true;
    this.cancelWake?.();
    this.calm.stop();
    this.off();
    this.listeners.clear();
  }
}

const standsIn = (item: Item, id: CollectionID): boolean =>
  !item.trashedAt && !item.hiddenAt && item.collectionIds.includes(id);
const rowOf = (item: Item): ViewRow => {
  const row = [item.id, item.width, item.height, item.color ?? null] as const;
  return isPage(item) ? [...row, 0, true] : row;
};
