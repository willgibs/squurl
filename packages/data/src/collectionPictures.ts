// The one picture that stands for a collection in the sidebar and wherever else its mark is drawn:
// the cover the person chose while it can still be shown there, else the first picture in it that is
// recognized at the size of an icon (markPick.ts). Once a collection holds a few items its picture
// stays, whatever comes, for as long as it is in it: a person finds the collection by it. Those
// picks are kept from one launch to the next (`remember`), and reading them again asks no queries.
//
// Two collections that hold the same picture do not both choose it while the later one has another
// with clear color: the marks are there to tell them apart. A cover, and a picture already shown or
// kept, is never given up for this.
//
// Only marks in sight ask for one (`want`), so a library of hundreds of collections costs the
// queries of a screenful, and none of them hold up the list of collections itself. After a change
// the pictures in sight are read again, at most once in `PICTURES_GAP_MS`: an import says that
// media is ready several times a second.
import type { Collection, CollectionID, Item, ItemID, ItemKind } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";
import { CLEAR, PICTURE_KINDS, recognized, strong } from "./markPick.ts";
import { type Clock, systemClock } from "./reading.ts";

/** The least time between two readings of pictures already shown. */
export const PICTURES_GAP_MS = 1000;

/** Kinds that may hold a picture, asked for only when no picture proper reads (a PDF is a file). */
const PAGES: ItemKind[] = ["url", "post", "file"];
/** Rows asked for: the first saves, among which one that is recognized is looked for. */
const ROWS = 24;
/** Of `recognized`: some color, on something else than white or black. */
const SOME = 0.002;
/** With this many items a collection's picture stays. */
export const STAYS_FROM = 5;
/** Picks kept between launches: a preference holds 16 KB, and one takes 68 bytes of it. */
export const PICKS_MOST = 200;
/** What is known of a collection: not read yet; its picture; nothing to show, for it is empty or its
 * pictures are still being read; only items without a picture (notes, links). */
export type CollectionPicture = Item | "empty" | "words" | undefined;

/** Whether an item can stand for `id`: in it, in sight in the library, its picture ready. */
export function standsFor(item: Item, id: CollectionID): boolean {
  return (
    item.trashedAt === undefined &&
    item.hiddenAt === undefined &&
    item.collectionIds.includes(id) &&
    // The core says a color once it has made the smallest thumbnail, which it reads after that.
    (item.color !== undefined || item.analysis === "done")
  );
}

/** Each collection and the picture it stays with. */
export type Picks = readonly (readonly [CollectionID, ItemID])[];

/** What there is to know of its colors is known. */
const isRead = (item: Item) => item.analysis === "done" || item.analysis === "failed";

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
  /** The picture each collection stays with, the last to be picked at the end. */
  private picks = new Map<CollectionID, ItemID>();
  private save: (picks: Picks) => void = () => {};
  /** The picks as they were last kept. */
  private kept: Picks = [];
  /** The core's list of collections has come. */
  private listed = false;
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

  /** The picks of earlier launches, and where to keep those of this one. */
  remember(picks: Picks, save: (picks: Picks) => void): void {
    this.save = save;
    const news = picks.some(([c, id]) => this.picks.get(c) !== id);
    this.picks = new Map([...this.picks, ...picks]);
    this.kept = picks;
    this.keepPicks();
    // One already read without them is read again.
    if (news && this.read.size > 0) this.turn();
  }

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
    this.listed = true;
    this.keepPicks();
    for (const id of this.pictures.keys()) {
      if (this.collections.has(id)) continue;
      this.pictures.delete(id);
      this.versions.delete(id);
      this.read.delete(id);
    }
    // One not read before (a new collection, or the first list) waits for nothing.
    this.queue();
    this.soon();
  }

  /** Media is ready, which can give a collection its picture. No collection itself has changed. */
  mediaReady(): void {
    this.soon();
  }

  /** Reads the pictures in sight again, once the gap since the last time has passed. */
  private soon(): void {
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

  /** The picture a collection stays with, once it holds a few items. */
  private stay(c: Collection): ItemID | undefined {
    return c.itemCount >= STAYS_FROM ? this.picks.get(c.id) : undefined;
  }

  private async find(list: readonly Collection[]) {
    const found = new Map<CollectionID, Item | "empty" | "words">();
    const known = await this.items(
      list.flatMap((c) => [c.coverItemId ?? [], this.stay(c) ?? []].flat()),
    );
    let left: { c: Collection; best?: Item; settled?: boolean; coming?: boolean }[] = [];
    for (const c of list) {
      const item = [c.coverItemId, this.stay(c)]
        .map((id) => id && known.get(id))
        .find((x) => x && standsFor(x, c.id));
      if (item) found.set(c.id, item);
      else if (c.itemCount > 0) left.push({ c });
      else found.set(c.id, "empty");
    }
    if (left.length === 0) return found;
    // The first in the sidebar chooses first.
    const place = new Map([...this.collections.keys()].map((id, i) => [id, i]));
    left.sort((a, b) => (place.get(a.c.id) ?? 0) - (place.get(b.c.id) ?? 0));
    const marks = this.marks();
    const picks = new Map(this.picks);
    for (const kinds of [PICTURE_KINDS, PAGES]) {
      if (left.length === 0) break;
      const rows = await Promise.all(left.map(({ c }) => this.first(c.id, kinds)));
      // Each down to the first that is clear by its main color alone and that no mark before it can
      // take.
      const ahead = new Set<ItemID>();
      const here = left.map(({ c }, i) => {
        const of = rows[i] ?? [];
        const own = of.findIndex(
          ([id, , , color]) => strong(color) && !ahead.has(id) && marks.free(id, c.id),
        );
        const ids = of.slice(0, own < 0 ? ROWS : own + 1).map(([id]) => id);
        for (const id of ids) ahead.add(id);
        return ids;
      });
      const items = await this.items([...new Set(here.flat())]);
      left = left.filter((at, i) => {
        const { c } = at;
        const read = (here[i] ?? []).flatMap((id) => items.get(id) ?? []);
        const stands = read.filter((x) => standsFor(x, c.id));
        const clear = stands.filter((x) => recognized(x) >= CLEAR);
        const free = (x: Item) => marks.free(x.id, c.id);
        const most = (of: readonly Item[], or?: Item) =>
          of.reduce((a, x) => (a && recognized(a) >= recognized(x) ? a : x), or);
        // The first with clear color, else the one with the most; of either, one that no other mark
        // shows, if there is one.
        const some = stands.filter((x) => recognized(x) >= SOME && free(x));
        const best = clear.find(free) ?? clear[0] ?? most(some) ?? most(stands, at.best);
        at.settled = (at.settled ?? true) && read.every(isRead);
        at.coming ||= read.some((x) => x.analysis === "pending");
        // A page stands for it only where no picture has any color to speak of.
        if (!best || (recognized(best) < SOME && kinds !== PAGES)) {
          if (best) at.best = best;
          return true;
        }
        found.set(c.id, best);
        marks.set(c.id, best.id);
        // While some are still being read a better one may be among them.
        picks.delete(c.id);
        if (at.settled && c.itemCount >= STAYS_FROM) picks.set(c.id, best.id);
        return false;
      });
    }
    // That it holds only words is said once none of what is in it can still bring a picture.
    for (const { c, coming } of left) found.set(c.id, coming ? "empty" : "words");
    this.picks = picks;
    this.keepPicks();
    return found;
  }

  /** The picture each collection's mark shows, or will once it is in sight, as far as is known. */
  private marks() {
    const of = new Map<CollectionID, ItemID>();
    const uses = new Map<ItemID, number>();
    const count = (id: ItemID | undefined, by: number) =>
      id && uses.set(id, (uses.get(id) ?? 0) + by);
    const set = (c: CollectionID, id: ItemID) => {
      count(of.get(c), -1);
      of.set(c, id);
      count(id, 1);
    };
    for (const c of this.collections.values()) {
      const shown = this.pictures.get(c.id);
      const id = c.coverItemId ?? this.stay(c) ?? (typeof shown === "object" && shown.id);
      if (id) set(c.id, id);
    }
    /** No mark but `c`'s own has it. */
    const free = (id: ItemID, c: CollectionID) =>
      (uses.get(id) ?? 0) === (of.get(c) === id ? 1 : 0);
    return { set, free };
  }

  /**
   * Hands on the picks of the collections that are there, if they are not the ones handed on last.
   * One of a deleted collection is only left out: an undo can bring it back.
   */
  private keepPicks(): void {
    if (!this.listed) return;
    const now = [...this.picks].filter(([c]) => this.collections.has(c)).slice(-PICKS_MOST);
    const was = new Map(this.kept);
    if (now.length === was.size && now.every(([c, id]) => was.get(c) === id)) return;
    this.kept = now;
    this.save(now);
  }

  /** The first saves of a collection. */
  private async first(id: CollectionID, kinds: readonly ItemKind[]) {
    const { rows } = await this.client.call("items.query", {
      filter: { collectionIds: [id], kinds: [...kinds] },
      sort: "oldest",
      limit: ROWS,
    });
    return rows;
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
