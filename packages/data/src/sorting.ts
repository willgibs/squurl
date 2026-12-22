// Sort's live state: the save on the stage, the collection offered for it or the short list, and
// the saves that come next, worked out one step ahead so a key press never waits for the core.
//
// What decides: offers.ts says what to offer; the next save is the one in the Inbox that looks most
// like the last (pictures first, then links site by site, then notes, then files). What a page must
// know:
//
// - A step (`next`, `settle`, `stay`, `back`, `undo`) moves the stage before it returns. The
//   caller's change runs after that, as with `withOptimisticRemoval`.
// - What was offered for the save on the stage does not change under the person's finger. It is
//   worked out again only when its collection is removed, when a filing it counted is refused, or
//   when its picture is read late.
// - A save on the stage that someone else files, trashes, hides or deletes meanwhile stays there,
//   with `place` saying so and no offer. The stage moves only when the person moves it.
import type {
  ChangeEntity,
  Collection,
  CollectionID,
  Item,
  ItemFilter,
  ItemID,
  ItemKind,
} from "@squurl/api/types";
import {
  isPicture,
  LINK_KINDS,
  lookOf,
  type Near,
  PICTURE_KINDS,
  type Place,
  placeOf,
  recordsOf,
  siteOf,
} from "./alike.ts";
import type { ItemChange, LibraryStore } from "./library.ts";
import { chunk } from "./limits.ts";
import {
  type FiledNear,
  NO_SUGGESTION,
  OFFER,
  type Suggestion,
  suggestByLook,
  suggestBySite,
} from "./offers.ts";
import { REFRESH_RETRY_MOST_MS, REFRESH_RETRY_MS } from "./query.ts";
import { type Clock, systemClock } from "./reading.ts";

/** How many saves are kept ready behind the one on the stage. */
export const AHEAD = 2;
/** Inbox rows read at a time: enough for an exact count while a count is shown, and for a spare. */
const INBOX_ROWS = 500;
/** The nearest pictures asked for: the most the core answers in one call. */
const NEAREST = 200;
/** Records read at a time while looking for the nearest filed pictures. */
const RECORDS = 50;
/** Asked one by one when the nearest 200 hold too few filed pictures; more collections are not. */
const COLLECTIONS_ASKED = 40;
const ASKED_AT_ONCE = 4;
/** The newest links of a site that say where the site's links go. */
const SITE_LINKS = 200;
/** Cards kept behind the stage, so a step back needs no new answer. */
const KEPT_BEHIND = 10;
/** Above this many left no number is shown: a countdown from thousands is a chore. */
export const COUNTED_TO = 100;

export interface NamedCollection {
  id: CollectionID;
  /** As it is now. Untrusted. */
  name: string;
}

export interface SortingSave {
  id: ItemID;
  /** The record; null for the moment after a step the core has not caught up with. */
  item: Item | null;
  place: Place;
  /** The collections it is in now, in the rail's order: `stay` changes them. */
  collections: readonly CollectionID[];
  /** The collection Return takes, or null. Only for a save in the Inbox. */
  offer: NamedCollection | null;
  /** The list's first group: where similar ones are, at most three, the likeliest first. */
  likely: readonly NamedCollection[];
  /** That group's heading, true of `likely`; null when it is empty. */
  likelyHeading: string | null;
  /** False while the offer is still being worked out (the picture is unread, or keys came fast). */
  settled: boolean;
}

export interface SortingSnapshot {
  /** `error`: the core did not answer at the start; it is asked again by itself. */
  status: "loading" | "ready" | "error";
  error: unknown;
  /** Null while the first is looked for, and once `finished`. */
  current: SortingSave | null;
  /** The next saves in order, as far as they are known: load their pictures. */
  ahead: readonly ItemID[];
  /** Saves in the Inbox now, those passed over included; null until counted. */
  left: number | null;
  /** The count beside the arrows: "38 left", or "Inbox" above 100. */
  leftText: string;
  /** Passed over this time and still in the Inbox, in that order. */
  passed: readonly ItemID[];
  canGoBack: boolean;
  /** Nothing is left but what was passed over. */
  finished: boolean;
}

export interface SortingOptions {
  clock?: Clock;
}

export interface SortingStart {
  /** The save to begin with; the newest picture when absent. */
  first?: ItemID;
  /** Passed over last time (`snapshot.passed` then): these come after everything else. */
  later?: readonly ItemID[];
}

/** How a card's suggestion is worked out. */
type Basis =
  | { by: "look"; near: readonly Near[]; whole: boolean }
  | { by: "site"; site: string; ids: readonly ItemID[] }
  | { by: "unread" }
  | { by: "nothing" };

interface Card {
  id: ItemID;
  /** Undefined until read; null once the core says it is gone. */
  item: Item | null | undefined;
  basis: Basis | null;
  /** What the stage shows: fixed while it stands there. */
  given: Suggestion | null;
}

type Job = () => Promise<void>;

/** Where a filed neighbour is, and for a link its site. */
interface Fact {
  /** It is in the Inbox. */
  waiting: boolean;
  collectionIds: readonly CollectionID[];
  site: string | null;
}

/** What the person did with a save here. */
interface Mark {
  /** `gone`: filed or trashed. `passed`: this time. `later`: last time. */
  as: "gone" | "passed" | "later";
  /** The core has not confirmed it yet. */
  asked: boolean;
}

/** Collections put on or taken off here that the record does not show yet. */
interface Own {
  added: Set<CollectionID>;
  removed: Set<CollectionID>;
  /** Changes the core has not answered. The next record read after that is the truth. */
  asked: number;
}

const INBOX_ENTITIES: ReadonlySet<ChangeEntity> = new Set(["item", "collection_item"]);

/** "38 left", or "Inbox" above 100 and while uncounted. */
export function leftText(left: number | null): string {
  return left === null || left > COUNTED_TO ? "Inbox" : `${left.toLocaleString("en-US")} left`;
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);
const sameNamed = (a: readonly NamedCollection[], b: readonly NamedCollection[]): boolean =>
  a.length === b.length && a.every((c, i) => c.id === b[i]?.id && c.name === b[i]?.name);

/** Most answers of the core change nothing that is shown: then nobody is told. */
function sameSnapshot(a: SortingSnapshot, b: SortingSnapshot): boolean {
  const [x, y] = [a.current, b.current];
  return (
    a.status === b.status &&
    a.error === b.error &&
    a.left === b.left &&
    a.canGoBack === b.canGoBack &&
    a.finished === b.finished &&
    sameIds(a.ahead, b.ahead) &&
    sameIds(a.passed, b.passed) &&
    (x === y ||
      (x !== null &&
        y !== null &&
        x.item === y.item &&
        x.id === y.id &&
        x.place === y.place &&
        x.settled === y.settled &&
        x.likelyHeading === y.likelyHeading &&
        sameIds(x.collections, y.collections) &&
        sameNamed(x.offer ? [x.offer] : [], y.offer ? [y.offer] : []) &&
        sameNamed(x.likely, y.likely)))
  );
}

export class Sorting {
  private stage: Card | null = null;
  private queue: Card[] = [];
  /** Saves that stood on the stage before, the last one last. */
  private trail: ItemID[] = [];
  private readonly cards = new Map<ItemID, Card>();
  private readonly marks = new Map<ItemID, Mark>();
  private readonly own = new Map<ItemID, Own>();
  private readonly facts = new Map<ItemID, Fact>();
  /** Items a change named while a read was under way: that read's answer for them is old. */
  private touched: { all: boolean; ids: Set<ItemID> } = { all: false, ids: new Set() };
  /** Stage and queue records to read again. */
  private readonly stale = new Set<ItemID>();
  /** The last answer about the Inbox: its newest rows, and how many there are. */
  private inbox: { rows: readonly ItemID[]; ids: ReadonlySet<ItemID>; total: number } | null = null;
  private inboxDue = true;
  /** Nothing follows the last save in the queue. */
  private ended = false;
  private status: SortingSnapshot["status"] = "loading";
  private error: unknown = null;
  private working = false;
  private failures = 0;
  private cancelRetry: (() => void) | null = null;
  private started = false;
  private disposed = false;
  private snap: SortingSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly offs: (() => void)[] = [];
  private readonly clock: Clock;
  private collections: readonly Collection[] = [];

  constructor(
    readonly library: LibraryStore,
    options: SortingOptions = {},
  ) {
    this.clock = options.clock ?? systemClock;
    this.snap = this.build();
  }

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): SortingSnapshot => this.snap;

  /** Begins. The first save shows as soon as the core has named it. */
  start(from: SortingStart = {}): void {
    if (this.started || this.disposed) return;
    this.started = true;
    this.offs.push(
      this.library.onItemsChanged((change) => this.onChange(change)),
      this.library.subscribe(() => this.onLibrary()),
    );
    this.collections = this.library.getSnapshot().collections;
    for (const id of from.later ?? []) this.marks.set(id, { as: "later", asked: false });
    if (from.first !== undefined) {
      this.marks.delete(from.first);
      this.stage = this.card(from.first);
    }
    this.emit();
    this.work();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelRetry?.();
    for (const off of this.offs) off();
    this.listeners.clear();
  }

  // ------------------------------------------------------------------ steps

  /** Goes on. A save still in the Inbox is passed over; one that was added with `stay` is done. */
  next(): void {
    const card = this.stage;
    if (!card) return;
    const mark = this.marks.get(card.id);
    if (mark?.as !== "gone") {
      const filed = this.placeNow(card) !== "inbox";
      this.marks.set(card.id, { as: filed ? "gone" : "passed", asked: false });
    }
    this.leave(card);
  }

  /**
   * Takes the save off the stage at once (added to a collection, or trashed), then runs `change`.
   * If the core refuses, the save is next again and the error is thrown.
   */
  async settle<T>(
    to: { collectionId: CollectionID } | "trash",
    change: (id: ItemID) => Promise<T>,
  ): Promise<T | undefined> {
    const card = this.stage;
    if (!card) return undefined;
    const own = this.ownOf(card.id);
    if (to !== "trash") {
      own.added.add(to.collectionId);
      own.removed.delete(to.collectionId);
    }
    const mark: Mark = { as: "gone", asked: true };
    this.marks.set(card.id, mark);
    this.leave(card);
    try {
      const result = await this.asked(card.id, () => change(card.id));
      mark.asked = false;
      return result;
    } catch (error) {
      if (to !== "trash") own.added.delete(to.collectionId);
      this.offerAgain(card, mark);
      // The save on the stage may have been shown a list this filing was part of.
      if (this.stage) this.stage.given = null;
      this.emit();
      throw error;
    }
  }

  /** Adds the save on the stage to a collection, or takes it out, and stays (Shift and a digit). */
  async stay<T>(
    collectionId: CollectionID,
    on: boolean,
    change: (id: ItemID) => Promise<T>,
  ): Promise<T | undefined> {
    const card = this.stage;
    if (!card) return undefined;
    const own = this.ownOf(card.id);
    const [to, from] = on ? [own.added, own.removed] : [own.removed, own.added];
    to.add(collectionId);
    from.delete(collectionId);
    this.emit();
    try {
      return await this.asked(card.id, () => change(card.id));
    } catch (error) {
      to.delete(collectionId);
      this.emit();
      throw error;
    }
  }

  /** The save before, whatever became of it; the one on the stage comes after it again. */
  back(): void {
    const id = this.trail.pop();
    if (id === undefined) return;
    if (this.marks.get(id)?.as === "passed") this.marks.delete(id);
    this.bring(id);
  }

  /** Puts a save on the stage again at once, then runs `change` (`undo` of what was done with it). */
  async undo<T>(id: ItemID, change: () => Promise<T>): Promise<T> {
    const at = this.trail.lastIndexOf(id);
    if (at >= 0) this.trail.splice(at, 1);
    this.marks.delete(id);
    this.own.delete(id);
    this.facts.delete(id);
    this.bring(id);
    try {
      return await change();
    } finally {
      // Undone or refused, the record says where it is now.
      this.stale.add(id);
      this.inboxDue = true;
      this.work();
    }
  }

  /** "Sort the Rest": those passed over come again. */
  again(): void {
    for (const [id, mark] of this.marks) if (mark.as === "passed") this.marks.delete(id);
    this.ended = false;
    this.emit();
    this.work();
  }

  private leave(card: Card): void {
    this.trail.push(card.id);
    this.stage = this.queue.shift() ?? this.spare();
    this.emit();
    this.work();
  }

  private bring(id: ItemID): void {
    if (this.stage?.id === id) {
      this.emit();
      return;
    }
    this.queue = this.queue.filter((c) => c.id !== id);
    const left = this.stage;
    if (left && this.placeNow(left) === "inbox") this.queue.unshift(left);
    if (left) left.given = null;
    this.stage = this.card(id);
    this.stale.add(id);
    this.emit();
    this.work();
  }

  /** The core refused: the save is still in the Inbox, so it comes next, never onto the stage. */
  private offerAgain(card: Card, mark: Mark): void {
    if (this.marks.get(card.id) === mark) {
      this.marks.delete(card.id);
      this.cards.set(card.id, card);
      if (this.stage?.id !== card.id && !this.queue.includes(card)) {
        const at = this.trail.lastIndexOf(card.id);
        if (at >= 0) this.trail.splice(at, 1);
        if (this.stage) this.queue.unshift(card);
        else this.stage = card;
      }
    }
    this.stale.add(card.id);
    this.work();
  }

  /** Runs a change and, once the core has answered, has the save's record read again. */
  private async asked<T>(id: ItemID, change: () => Promise<T>): Promise<T> {
    const own = this.ownOf(id);
    own.asked++;
    try {
      return await change();
    } finally {
      own.asked--;
      this.touch(id);
      // The record says it from here on.
      if (this.stage?.id === id) this.stale.add(id);
      else if (own.asked === 0) this.own.delete(id);
      this.inboxDue = true;
      this.work();
    }
  }

  /** Keys came faster than the core: the newest in the Inbox that was not seen, if one is known. */
  private spare(): Card | null {
    const id = this.ended ? undefined : this.inbox?.rows.find((r) => !this.taken(r));
    return id === undefined ? null : this.card(id);
  }

  // ---------------------------------------------------------------- the work

  /** One loop does everything the core is asked, the most urgent first. */
  private work(): void {
    if (this.working || this.disposed || !this.started || this.cancelRetry) return;
    this.working = true;
    void (async () => {
      try {
        for (let job = this.job(); job && !this.disposed; job = this.job()) {
          this.touched = { all: false, ids: new Set() };
          await job();
          this.failures = 0;
          this.error = null;
          if (this.stage || this.ended) this.status = "ready";
          this.emit();
        }
      } catch (error) {
        this.fail(error);
      } finally {
        this.working = false;
      }
    })();
  }

  /** What is shown stays; the core is asked again later, twice as long after each failure. */
  private fail(error: unknown): void {
    if (this.disposed) return;
    if (this.status === "loading") this.status = "error";
    this.error = error;
    const wait = Math.min(REFRESH_RETRY_MS * 2 ** this.failures++, REFRESH_RETRY_MOST_MS);
    this.cancelRetry = this.clock.after(wait, () => {
      this.cancelRetry = null;
      this.work();
    });
    this.emit();
  }

  private job(): Job | null {
    if (this.stale.size > 0) return () => this.readRecords([...this.stale]);
    const { stage, queue } = this;
    const [next] = queue;
    const more = !this.ended && queue.length < AHEAD ? () => this.findNext() : null;
    const first = (stage && this.needs(stage)) ?? (next ? this.needs(next) : more);
    if (first) return first;
    // The count can wait until the next save is whole.
    if (this.inboxDue) return () => this.readInbox();
    if (more) return more;
    // Asking every collection takes longest, so what comes next is known before that.
    for (const card of [stage, ...queue]) {
      const need = card && this.needs(card, true);
      if (need) return need;
    }
    return null;
  }

  /**
   * What a card still lacks before its suggestion can be said, or null; with `every`, also asking
   * each collection.
   */
  private needs(card: Card, every = false): Job | null {
    if (card.item === undefined) return () => this.readRecords([card.id]);
    if (card.given || card.item === null) return null;
    const { basis, item } = card;
    if (!basis) return () => this.ask(card, item);
    const answer = this.weigh(card, basis);
    if (Array.isArray(answer)) return () => this.readFacts(answer);
    if (every && answer === "more" && basis.by === "look") {
      return () => this.askCollections(card, basis);
    }
    return null;
  }

  private async readRecords(ids: readonly ItemID[]): Promise<void> {
    for (const id of ids) this.stale.delete(id);
    let records: ReadonlyMap<ItemID, Item>;
    try {
      records = await recordsOf(this.library.client, ids);
    } catch (error) {
      for (const id of ids) this.stale.add(id);
      throw error;
    }
    for (const id of ids) {
      const card = this.cards.get(id);
      if (!card) continue;
      card.item = records.get(id) ?? null;
      // What was done here shows in the record now, unless more was done meanwhile.
      const own = this.own.get(id);
      if (own?.asked === 0 && !this.changed(id)) this.own.delete(id);
      // Read late: now it can be compared.
      if (card.basis?.by === "unread" && card.item?.analysis !== "pending") {
        card.basis = null;
        card.given = null;
      }
    }
    // A save filed, trashed, hidden or deleted by someone else before its turn is not sorted.
    this.queue = this.queue.filter((c) => c.item === undefined || this.placeNow(c) === "inbox");
  }

  private async readInbox(): Promise<void> {
    this.inboxDue = false;
    let passed = 0;
    for (const m of this.marks.values()) if (m.as !== "gone") passed++;
    // What the core has confirmed before this read is in its answer; what it has not may not be.
    const before = new Map(
      [...this.marks].filter(([id, m]) => !m.asked && !this.own.get(id)?.asked),
    );
    try {
      const res = await this.library.client.call("items.query", {
        filter: { scope: "unsorted" },
        sort: "newest",
        limit: Math.min(5000, INBOX_ROWS + passed),
      });
      const rows = res.rows.map((r) => r[0]);
      const ids = new Set(rows);
      this.inbox = { rows, ids, total: res.total };
      for (const [id, mark] of before) {
        if (this.marks.get(id) !== mark) continue;
        // Back in the Inbox by another hand (its collection was removed, an undo elsewhere): it
        // is to be sorted again. And one passed over that has left the Inbox is no longer here.
        if (mark.as === "gone" ? ids.has(id) : res.cursor === null && !ids.has(id)) {
          if (this.stage?.id !== id) this.marks.delete(id);
        }
      }
      this.ended = false;
    } catch (error) {
      this.inboxDue = true;
      throw error;
    }
  }

  private async readFacts(ids: readonly ItemID[]): Promise<void> {
    const records = await recordsOf(this.library.client, ids);
    for (const id of ids) {
      if (this.changed(id)) continue;
      const item = records.get(id);
      const place = placeOf(item);
      this.facts.set(id, {
        waiting: place === "inbox",
        collectionIds: (place === "filed" && item?.collectionIds) || [],
        site: item ? siteOf(item) : null,
      });
    }
  }

  /** Asks the core what a card's suggestion rests on. */
  private async ask(card: Card, item: Item): Promise<void> {
    if (isPicture(item)) {
      if (item.analysis === "pending") {
        card.basis = { by: "unread" };
        return;
      }
      const look = await lookOf(
        this.library.client,
        card.id,
        { kinds: [...PICTURE_KINDS] },
        NEAREST,
      );
      if (look.state === "ready") {
        card.basis = { by: "look", near: look.near, whole: look.near.length < NEAREST };
      } else card.basis = { by: look.state === "unread" ? "unread" : "nothing" };
      return;
    }
    const site = siteOf(item);
    if (site === null) {
      card.basis = { by: "nothing" };
      return;
    }
    const ids = await this.linksOf(site, {}, SITE_LINKS);
    card.basis = { by: "site", site, ids: ids.filter((id) => id !== card.id) };
  }

  /** Links whose words hold the site's: a superset of the site's links, the newest first. */
  private async linksOf(site: string, filter: ItemFilter, limit: number): Promise<ItemID[]> {
    const res = await this.library.client.call("items.query", {
      filter: { ...filter, kinds: [...LINK_KINDS], text: site },
      sort: "newest",
      limit,
    });
    return res.rows.map((r) => r[0]);
  }

  /**
   * The nearest 200 are nearly all in the Inbox, as after a large import: each collection is asked
   * for its own nearest, which together hold the nearest filed ones.
   */
  private async askCollections(card: Card, basis: Extract<Basis, { by: "look" }>): Promise<void> {
    const asked = this.collections.filter((c) => c.itemCount > 0);
    if (asked.length > COLLECTIONS_ASKED) {
      card.basis = { ...basis, whole: true };
      return;
    }
    const near = new Map(basis.near.map((n) => [n.id, n]));
    for (const group of chunk(asked, ASKED_AT_ONCE)) {
      const looks = await Promise.all(
        group.map((c) =>
          lookOf(
            this.library.client,
            card.id,
            { kinds: [...PICTURE_KINDS], collectionIds: [c.id] },
            OFFER.nearest,
          ),
        ),
      );
      for (const look of looks) {
        if (look.state === "ready") for (const n of look.near) near.set(n.id, n);
      }
    }
    card.basis = {
      by: "look",
      near: [...near.values()].sort((a, b) => a.distance - b.distance),
      whole: true,
    };
  }

  /**
   * The suggestion, from what is known: or the ids whose collections must be read first, or
   * "more" when the pictures asked for hold too few filed ones.
   */
  private weigh(card: Card, basis: Basis): Suggestion | ItemID[] | "more" {
    if (basis.by === "nothing" || basis.by === "unread") return NO_SUGGESTION;
    const known = new Set(this.collections.map((c) => c.id));
    const live = (id: ItemID): Fact | undefined => {
      const fact = this.facts.get(id);
      const own = this.own.get(id);
      if (!fact) return undefined;
      const ids = [...fact.collectionIds, ...(own ? own.added : [])].filter(
        (c, i, all) => known.has(c) && !own?.removed.has(c) && all.indexOf(c) === i,
      );
      return { ...fact, collectionIds: ids };
    };
    if (basis.by === "site") {
      const filed: (readonly CollectionID[])[] = [];
      const missing = basis.ids.filter((id) => !this.facts.has(id));
      if (missing.length > 0) return missing;
      for (const id of basis.ids) {
        const fact = live(id);
        if (fact?.site === basis.site && fact.collectionIds.length > 0)
          filed.push(fact.collectionIds);
      }
      return suggestBySite(filed);
    }
    const filed: FiledNear[] = [];
    for (const [i, n] of basis.near.entries()) {
      if (n.id === card.id) continue;
      const fact = live(n.id);
      if (!fact) {
        const rest = basis.near.slice(i, i + RECORDS).map((m) => m.id);
        return rest.filter((id) => !this.facts.has(id));
      }
      if (fact.collectionIds.length > 0) {
        filed.push({ distance: n.distance, collectionIds: fact.collectionIds });
      }
      if (filed.length === OFFER.nearest) break;
    }
    if (filed.length < OFFER.least && !basis.whole) return "more";
    return suggestByLook(filed);
  }

  // ------------------------------------------------------------ what follows

  private async findNext(): Promise<void> {
    const tail = this.queue.at(-1) ?? this.stage;
    const found = await this.follower(tail);
    // The person moved on meanwhile: this follows another save, so it is asked again.
    if ((this.queue.at(-1) ?? this.stage) !== tail) return;
    if (!found) {
      this.ended = true;
      return;
    }
    if (this.taken(found.id)) return;
    const card = this.card(found.id);
    card.item = found;
    if (this.stage) this.queue.push(card);
    else this.stage = card;
  }

  /** The save that comes after `card`; null when nothing is left but what was passed over. */
  private async follower(card: Card | null): Promise<Item | null> {
    const { client } = this.library;
    const waiting = { scope: "unsorted" } as const;
    let skipped = this.queue.length + (this.stage ? 1 : 0);
    for (const m of this.marks.values()) if (m.as !== "gone" || m.asked) skipped++;
    /** The first few of these that may come next, in their order. */
    const open = async (ids: readonly ItemID[]) => {
      const free = ids.filter((id) => !this.taken(id)).slice(0, RECORDS);
      const records = await recordsOf(client, free);
      return free.flatMap((id) => records.get(id) ?? []).filter((i) => placeOf(i) === "inbox");
    };
    const newest = async (kinds: readonly ItemKind[]) => {
      const res = await client.call("items.query", {
        filter: { ...waiting, kinds: [...kinds] },
        sort: "newest",
        limit: Math.min(5000, skipped + RECORDS),
      });
      return open(res.rows.map((r) => r[0]));
    };
    const item = card?.item;
    if (card && item && isPicture(item)) {
      // In a large Inbox the nearest one stands among the pictures the offer was judged by.
      const near = await this.nearestWaiting(card);
      const [first] = near ? await open([near]) : [];
      if (first) return first;
      const look = await lookOf(
        client,
        card.id,
        { ...waiting, kinds: [...PICTURE_KINDS] },
        Math.min(NEAREST, skipped + 8),
      );
      if (look.state === "ready") {
        const [next] = await open(look.near.map((n) => n.id));
        if (next) return next;
      }
    }
    const site = item ? siteOf(item) : null;
    if (site !== null) {
      const ids = await this.linksOf(site, waiting, Math.min(5000, skipped + RECORDS));
      const same = (await open(ids)).find((i) => siteOf(i) === site);
      if (same) return same;
    }
    const pictures = await newest(PICTURE_KINDS);
    // One already read, so it can come with an offer; else the newest.
    const picture = pictures.find((i) => i.analysis === "done") ?? pictures[0];
    if (picture) return picture;
    for (const kinds of [LINK_KINDS, ["note"], ["file"]] as const) {
      const [next] = await newest(kinds);
      if (next) return next;
    }
    const later = [...this.marks].filter(([, m]) => m.as === "later").map(([id]) => id);
    for (const id of later) {
      if (this.stage?.id === id || this.queue.some((c) => c.id === id)) continue;
      this.marks.delete(id);
      const [back] = await open([id]);
      if (back) return back;
    }
    return null;
  }

  /**
   * The nearest picture that waits in the Inbox, if one is among the nearest hundred. Reading what
   * is not known of those costs far less than comparing every picture again.
   */
  private async nearestWaiting({ basis }: Card): Promise<ItemID | null> {
    if (basis?.by !== "look") return null;
    for (const part of chunk(basis.near.slice(0, 2 * RECORDS), RECORDS)) {
      const free = part.map((n) => n.id).filter((id) => !this.taken(id));
      const unknown = free.filter((id) => !this.facts.has(id));
      if (unknown.length > 0) await this.readFacts(unknown);
      for (const id of free) {
        const fact = this.facts.get(id);
        if (!fact) return null;
        if (fact.waiting) return id;
      }
    }
    return null;
  }

  /** On the stage, in the queue, or dealt with: never the next one. */
  private taken(id: ItemID): boolean {
    return this.marks.has(id) || this.stage?.id === id || this.queue.some((c) => c.id === id);
  }

  // ---------------------------------------------------------------- changes

  private onChange(change: ItemChange): void {
    const all = change.truncated;
    if (all) {
      this.touched.all = true;
      this.facts.clear();
      // The core may be back after a gap: no need to wait longer.
      this.cancelRetry?.();
      this.cancelRetry = null;
    }
    for (const id of change.itemIds) this.touch(id);
    for (const card of [this.stage, ...this.queue]) {
      if (!card || (!all && !change.itemIds.includes(card.id))) continue;
      this.stale.add(card.id);
      // After a gap anything may have been filed: what waits is worked out again.
      if (all && card !== this.stage) card.basis = null;
    }
    if (change.entities.some((e) => INBOX_ENTITIES.has(e))) this.inboxDue = true;
    this.work();
  }

  private touch(id: ItemID): void {
    this.touched.ids.add(id);
    this.facts.delete(id);
  }

  private changed(id: ItemID): boolean {
    return this.touched.all || this.touched.ids.has(id);
  }

  /** Collections were renamed, moved, made or removed. */
  private onLibrary(): void {
    const { collections } = this.library.getSnapshot();
    if (collections === this.collections) return;
    const known = new Set(collections.map((c) => c.id));
    // A removed collection puts its items back in the Inbox.
    if (this.collections.some((c) => !known.has(c.id))) this.inboxDue = true;
    this.collections = collections;
    const { stage } = this;
    if (stage?.given?.likely.some((id) => !known.has(id))) stage.given = null;
    this.emit();
    this.work();
  }

  // ------------------------------------------------------------------ cards

  private card(id: ItemID): Card {
    let card = this.cards.get(id);
    if (!card) {
      card = { id, item: undefined, basis: null, given: null };
      this.cards.set(id, card);
    }
    return card;
  }

  private ownOf(id: ItemID): Own {
    let own = this.own.get(id);
    if (!own) {
      own = { added: new Set(), removed: new Set(), asked: 0 };
      this.own.set(id, own);
    }
    return own;
  }

  /** The collections a save is in, with what was done here and is not in the record yet. */
  private collectionsNow(card: Card): CollectionID[] {
    const own = this.own.get(card.id);
    const ids = new Set(card.item?.collectionIds);
    for (const id of own?.added ?? []) ids.add(id);
    for (const id of own?.removed ?? []) ids.delete(id);
    return this.collections.filter((c) => ids.has(c.id)).map((c) => c.id);
  }

  private placeNow(card: Card): Place {
    if (card.item === undefined) return "inbox";
    const place = placeOf(card.item ?? undefined);
    if (place !== "inbox" && place !== "filed") return place;
    return this.collectionsNow(card).length > 0 ? "filed" : "inbox";
  }

  /** Keeps the stage, the queue and the last few before them; forgets the rest. */
  private prune(): void {
    const kept = new Set(this.trail.slice(-KEPT_BEHIND));
    if (this.stage) kept.add(this.stage.id);
    for (const card of this.queue) kept.add(card.id);
    for (const id of this.cards.keys()) if (!kept.has(id)) this.cards.delete(id);
  }

  private emit(): void {
    if (this.disposed) return;
    this.prune();
    const next = this.build();
    if (sameSnapshot(this.snap, next)) return;
    this.snap = next;
    for (const l of [...this.listeners]) l();
  }

  private build(): SortingSnapshot {
    const passed = [...this.marks].flatMap(([id, m]) => (m.as === "passed" ? [id] : []));
    let left = this.inbox?.total ?? null;
    if (left !== null) {
      for (const [id, m] of this.marks) if (m.as === "gone" && this.inbox?.ids.has(id)) left--;
      const { stage } = this;
      // Added with Shift and still on the stage: out of the Inbox already.
      if (stage && !this.marks.has(stage.id) && this.inbox?.ids.has(stage.id)) {
        if (this.placeNow(stage) !== "inbox") left--;
      }
    }
    return {
      status: this.status,
      error: this.error,
      current: this.stage ? this.save(this.stage) : null,
      ahead: this.queue.map((c) => c.id),
      left,
      leftText: leftText(left),
      passed,
      canGoBack: this.trail.length > 0,
      finished: this.stage === null && this.ended,
    };
  }

  private save(card: Card): SortingSave {
    const ready = card.item != null && card.basis !== null;
    if (!card.given && ready && card.basis && card.basis.by !== "unread") {
      const answer = this.weigh(card, card.basis);
      // From here on it stands: the person may be about to press Return.
      if (!Array.isArray(answer) && answer !== "more") card.given = answer;
    }
    const place = this.placeNow(card);
    const collections = this.collectionsNow(card);
    const names = new Map(this.collections.map((c) => [c.id, c.name]));
    const named = (id: CollectionID): NamedCollection[] => {
      const name = names.get(id);
      return name === undefined ? [] : [{ id, name }];
    };
    const { offer, likely } = card.given ?? NO_SUGGESTION;
    const shown = likely.filter((id) => !collections.includes(id)).flatMap(named);
    const site = card.basis?.by === "site" ? card.basis.site : null;
    const heading = site === null ? "Similar items are in" : `Links from ${site} are in`;
    return {
      id: card.id,
      item: card.item ?? null,
      place,
      collections,
      offer: (place === "inbox" && offer ? named(offer)[0] : undefined) ?? null,
      likely: shown,
      likelyHeading: shown.length > 0 ? heading : null,
      settled: place !== "inbox" || card.given !== null,
    };
  }
}
