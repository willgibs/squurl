// Sort's live state: the save on the stage, the collection offered for it or the short list, and
// the saves that come next, worked out one step ahead so a key press never waits for the core.
//
// What decides: offers.ts says what to offer; the next save is the one in the Inbox that looks most
// like the last (pictures first, then links site by site, then notes, then files). What a page must
// know:
//
// - A step (`next`, `settle`, `stay`, `back`, `undo`) moves the stage before it returns. The
//   caller's change runs after that; when the core refuses it, the save comes next again and the
//   step throws.
// - What was offered for the save on the stage does not change under the person's finger. It is
//   worked out again only when its collection is removed, when a filing it counted is refused, or
//   when its picture is read late.
// - A save on the stage that someone else files, trashes, hides or deletes meanwhile stays there,
//   with `place` saying so and no offer. The stage moves only when the person moves it.
// - A run of screenshots (packages/api/README.md) comes as one save: the first of it is on the stage,
//   every step takes all of it, and `takeApart` has its pictures come one by one. What someone else
//   takes out of the Inbox meanwhile is out of it. The counts go on being of items.
import type { Collection, CollectionID, Item, ItemFilter, ItemID } from "@squurl/api/types";
import {
  isPicture,
  LINK_KINDS,
  lookOf,
  type Near,
  PICTURES,
  type Place,
  placeOf,
  recordsOf,
  siteOf,
  WORDS,
} from "./alike.ts";
import type { ItemChange, LibraryStore } from "./library.ts";
import { chunk } from "./limits.ts";
import { ByLook, NO_SUGGESTION, OFFER, type Suggestion, suggestBySite } from "./offers.ts";
import { type Clock, systemClock } from "./reading.ts";
import { retryWait } from "./retry.ts";

/** How many saves are kept ready behind the one on the stage. */
const AHEAD = 2;
/** Inbox rows read at a time: enough for an exact count while a count is shown, and for a spare. */
const INBOX_ROWS = 500;
/** The nearest pictures asked for: the most the core answers in one call. */
const NEAREST = 200;
/** Records read at a time while looking for the nearest filed pictures. */
const RECORDS = 50;
/** Asked one by one when the nearest 200 do not say enough; more collections than this are not. */
const COLLECTIONS_ASKED = 40;
const ASKED_AT_ONCE = 4;
/** The newest links of a site that say where the site's links go. */
const SITE_LINKS = 200;
/** How far back a person can step. */
const TRAIL = 100;
/** Above this many left no number is shown: a countdown from thousands is a chore. */
const COUNTED_TO = 100;

export interface NamedCollection {
  id: CollectionID;
  /** As it is now. Untrusted. */
  name: string;
}

export interface SortingSave {
  id: ItemID;
  /** What a step takes: all of a run in the order it was taken, `id` first; else `id` alone. */
  ids: readonly ItemID[];
  /** The app a run shows; undefined where nobody knows, and for a save by itself. */
  app: string | undefined;
  /** The record; null once it is deleted, and for the moment before a spare one's has been read. */
  item: Item | null;
  place: Place;
  /** The collections it is in now: `stay` changes them. */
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
  /** Null while the first is looked for, when keys outran the core, and once `finished`. */
  current: SortingSave | null;
  /** The next saves in order, as far as they are known: load their pictures. */
  ahead: readonly Item[];
  /** Saves in the Inbox now, those passed over included; null until counted. */
  left: number | null;
  /** The count beside the arrows: "38 left", or "Inbox" above 100. */
  leftText: string;
  /** Passed over this time and still in the Inbox, in that order. */
  passed: readonly ItemID[];
  /** What `start` takes as `later` the next time: `passed`, and those it was given and never reached. */
  kept: readonly ItemID[];
  canGoBack: boolean;
  /** Nothing is left but what was passed over. */
  finished: boolean;
}

/** What a card's suggestion rests on. */
type Basis =
  /**
   * `reach`: of the filed pictures, those farther than this may be missing from `near`. `asked`:
   * no more can be learned.
   */
  | { by: "look"; near: readonly Near[]; reach: number; asked: boolean }
  | { by: "site"; site: string; ids: readonly ItemID[] }
  | { by: "unread" }
  | { by: "nothing" };

interface Card {
  id: ItemID;
  /** With the others of its run that go where it goes. */
  ids: readonly ItemID[];
  app: string | undefined;
  /** It was put somewhere with `stay`, so being filed is no other hand's doing. */
  kept: boolean;
  /** Undefined until read; null once the core says it is gone. */
  item: Item | null | undefined;
  basis: Basis | null;
  /** What the stage shows: fixed while it stands there. */
  given: Suggestion | null;
}

/** What was done with a save here, as far as the core's answers do not show it yet. */
interface Done {
  /** `gone`: filed or trashed. `passed`: this time. `later`: last time. Null: none of these. */
  as: "gone" | "passed" | "later" | null;
  added: Set<CollectionID>;
  removed: Set<CollectionID>;
  /** Changes the core has not answered. The next record read after that is the truth. */
  asked: number;
}

/** Where a filed neighbor is, and for a link its site. */
interface Fact {
  collectionIds: readonly CollectionID[];
  site: string | null;
}

/** Screenshots that were taken one after another, those that are in the Inbox. */
interface Run {
  ids: readonly ItemID[];
  app: string | undefined;
}

type Job = () => Promise<void>;

const cardOf = (id: ItemID, ids: readonly ItemID[] = [id], app?: string): Card => ({
  id,
  ids,
  app,
  kept: false,
  item: undefined,
  basis: null,
  given: null,
});

const sameIds = (a: readonly ItemID[], b: readonly ItemID[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/** "38 left", or "Inbox" above 100 and while uncounted. */
const leftText = (left: number | null): string =>
  left === null || left > COUNTED_TO ? "Inbox" : `${left.toLocaleString("en-US")} left`;

/** What a snapshot says, a record by its revision: most answers change nothing that is shown. */
const saying = (s: SortingSnapshot): string =>
  JSON.stringify(s, (_, value) =>
    "addedAt" in Object(value) ? [value.id, value.rev, value.analysis] : value,
  );

export class Sorting {
  private stage: Card | null = null;
  private queue: Card[] = [];
  /** What stood on the stage before, the last one last. */
  private trail: Card[] = [];
  private readonly done = new Map<ItemID, Done>();
  private readonly facts = new Map<ItemID, Fact>();
  /** Items a change named while a read was under way: that read's answer for them is old. */
  private touched = { all: false, ids: new Set<ItemID>() };
  /** Stage and queue records to read again. */
  private readonly stale = new Set<ItemID>();
  /** The last answer about the Inbox: its newest saves in order, and how many there are. */
  private inbox: { ids: ReadonlySet<ItemID>; total: number } | null = null;
  private inboxDue = true;
  /** The runs in the Inbox, by each of their pictures. */
  private runs = new Map<ItemID, Run>();
  private runsDue = true;
  /** Pictures of runs that were taken apart. */
  private readonly apart = new Set<ItemID>();
  /** Those of them that are still to come, in the order they were taken: before anything else. */
  private line: ItemID[] = [];
  /** Nothing follows the last save in the queue. */
  private ended = false;
  private working = false;
  private failures = 0;
  private cancelRetry: (() => void) | null = null;
  private started = false;
  private disposed = false;
  private collections: readonly Collection[] = [];
  private snap: SortingSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly library: LibraryStore,
    private readonly clock: Clock = systemClock,
  ) {
    this.snap = this.build();
  }

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): SortingSnapshot => this.snap;

  /**
   * Begins with the newest picture, as soon as the core has named it. `later` were passed over last
   * time (`kept` then): they come after everything else. The runs that `apart` are of come one by one.
   */
  start({
    later = [],
    apart = [],
  }: {
    later?: readonly ItemID[];
    apart?: Iterable<ItemID>;
  } = {}): void {
    if (this.started || this.disposed) return;
    this.started = true;
    for (const id of apart) this.apart.add(id);
    this.offs.push(
      this.library.onItemsChanged((change) => this.onChange(change)),
      this.library.subscribe(() => this.onLibrary()),
    );
    this.collections = this.library.getSnapshot().collections;
    for (const id of later) this.doneWith(id).as = "later";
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
    const as = this.placeNow(card) === "inbox" ? "passed" : "gone";
    for (const id of card.ids) {
      const done = this.doneWith(id);
      if (done.as !== "gone") done.as = as;
    }
    this.leave(card);
  }

  /** Has the pictures of the run on the stage come one by one, the first of them now. */
  takeApart(): void {
    const card = this.stage;
    if (!card || card.ids.length < 2) return;
    const [, ...rest] = card.ids;
    for (const id of card.ids) this.apart.add(id);
    this.stage = { ...card, ids: [card.id], app: undefined };
    this.line = [...rest, ...this.line];
    // What was to come next comes after them.
    this.queue = this.line.splice(0, AHEAD).map((id) => cardOf(id));
    this.ended = false;
    this.emit();
    this.work();
  }

  /**
   * Takes the save off the stage at once, then runs `change`: into a collection, or for null into
   * one still to be made or the Trash. If the core refuses, the save is next again.
   */
  async settle<T>(
    into: CollectionID | null,
    change: (ids: readonly ItemID[]) => Promise<T>,
  ): Promise<T | undefined> {
    const card = this.stage;
    if (!card) return undefined;
    const done = card.ids.map((id) => this.doneWith(id));
    for (const d of done) {
      d.as = "gone";
      if (into) this.put(d, into, true);
    }
    this.leave(card);
    try {
      return await this.asked(card.ids, change);
    } catch (error) {
      if (into) for (const d of done) d.added.delete(into);
      this.offerAgain(card, done);
      throw error;
    }
  }

  /** Adds the save on the stage to a collection, or takes it out, and stays (Shift and a digit). */
  async stay<T>(
    collectionId: CollectionID,
    on: boolean,
    change: (ids: readonly ItemID[]) => Promise<T>,
  ): Promise<T | undefined> {
    const card = this.stage;
    if (!card) return undefined;
    const done = card.ids.map((id) => this.doneWith(id));
    for (const d of done) this.put(d, collectionId, on);
    card.kept = true;
    this.emit();
    try {
      return await this.asked(card.ids, change);
    } catch (error) {
      for (const d of done) (on ? d.added : d.removed).delete(collectionId);
      this.emit();
      throw error;
    }
  }

  /** The save before, whatever became of it; the one on the stage comes after it again. */
  back(): void {
    const card = this.trail.pop();
    if (!card) return;
    for (const id of card.ids) {
      const done = this.done.get(id);
      if (done?.as === "passed") done.as = null;
    }
    this.bring(card);
  }

  /**
   * Puts a save on the stage again at once, then runs `change` (`undo` of what was done with it).
   * `ids` are those the step took: a run comes back whole.
   */
  async undo<T>(ids: readonly ItemID[], change: () => Promise<T>): Promise<T> {
    const [id] = ids;
    if (!id) return change();
    const at = this.trail.findLastIndex((c) => sameIds(c.ids, ids));
    const [card] = at >= 0 ? this.trail.splice(at, 1) : [];
    for (const each of ids) {
      this.done.delete(each);
      // Until the core has answered it is shown as it was before, not as its record is.
      this.doneWith(each).asked++;
    }
    const waiting = this.waiting(id);
    const same = waiting && sameIds(waiting.ids, ids) ? waiting : undefined;
    const app = ids.length > 1 ? this.runs.get(id)?.app : undefined;
    this.bring(card ?? same ?? cardOf(id, ids, app));
    try {
      return await change();
    } finally {
      // Undone or refused, the record says where it is now.
      for (const each of ids) {
        this.doneWith(each).asked--;
        this.touch(each);
      }
      this.stale.add(id);
      this.inboxDue = true;
      this.runsDue = true;
      this.work();
    }
  }

  /** "Sort the Rest": those passed over come again. */
  again(): void {
    for (const done of this.done.values()) if (done.as === "passed") done.as = null;
    this.ended = false;
    this.emit();
    this.work();
  }

  private leave(card: Card): void {
    this.trail = [...this.trail, card].slice(-TRAIL);
    this.stage = this.queue.shift() ?? this.spare();
    this.emit();
    this.work();
  }

  private bring(card: Card): void {
    const left = this.stage;
    if (left !== card) {
      // Nothing comes twice: not by itself while the run it is of is on the stage.
      this.queue = this.queue.filter(
        (c) => c !== card && !c.ids.some((id) => card.ids.includes(id)),
      );
      if (left) {
        left.given = null;
        const again = !left.ids.some((id) => card.ids.includes(id));
        if (again && this.placeNow(left) === "inbox") this.queue.unshift(left);
      }
      this.stage = card;
      this.stale.add(card.id);
    }
    this.emit();
    this.work();
  }

  /** The core refused: the save is still in the Inbox, so it comes next, never onto the stage. */
  private offerAgain(card: Card, done: readonly Done[]): void {
    const mine = done.filter((d, i) => this.done.get(card.ids[i] as ItemID) === d);
    if (mine.length > 0 && mine.every((d) => d.as === "gone")) {
      for (const d of mine) d.as = null;
      this.trail = this.trail.filter((c) => c !== card);
      if (!this.waiting(card.id)) {
        if (this.stage) this.queue.unshift(card);
        else this.stage = card;
      }
    }
    // The save on the stage may have been shown a list this filing was part of.
    if (this.stage) this.stage.given = null;
    this.stale.add(card.id);
    this.emit();
    this.work();
  }

  /** Runs a change and, once the core has answered, has the save's record read again. */
  private async asked<T>(
    ids: readonly ItemID[],
    change: (ids: readonly ItemID[]) => Promise<T>,
  ): Promise<T> {
    const done = ids.map((id) => [id, this.doneWith(id)] as const);
    for (const [, d] of done) d.asked++;
    try {
      return await change(ids);
    } finally {
      for (const [id, d] of done) {
        d.asked--;
        this.touch(id);
        // The record says it from here on.
        if (this.stage?.ids.includes(id)) this.stale.add(this.stage.id);
        else if (d.asked === 0) this.confirm(id);
      }
      this.inboxDue = true;
      this.work();
    }
  }

  /** Keys came faster than the core: the newest in the Inbox that was not seen, if one is known. */
  private spare(): Card | null {
    if (this.ended) return null;
    for (const id of [...this.line, ...(this.inbox?.ids ?? [])]) {
      if (!this.taken(id)) return this.due(this.whole(id));
    }
    return null;
  }

  /** Its turn has come, also where it was passed over last time. */
  private due(card: Card | null): Card | null {
    for (const id of card?.ids ?? []) {
      const done = this.done.get(id);
      if (done?.as === "later") done.as = null;
    }
    return card;
  }

  /** The save's card: with the rest of its run that is still to be sorted, the first of it in front. */
  private whole(id: ItemID, item?: Item, seen?: Card): Card {
    const run = this.apart.has(id) ? undefined : this.runs.get(id);
    // Of those passed over last time, the ones of a run that has come now come with it.
    const ids = run?.ids.filter((x) => this.done.get(x)?.as === "later" || !this.taken(x)) ?? [];
    const [first] = ids;
    if (!first || ids.length < 2) return { ...cardOf(id), item, basis: seen?.basis ?? null };
    return { ...cardOf(first, ids, run?.app), item: first === id ? item : undefined };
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
          this.emit();
        }
      } catch {
        // What is shown stays; the core is asked again later, twice as long after each failure.
        const wait = retryWait(this.failures++);
        if (this.disposed) return;
        this.cancelRetry = this.clock.after(wait, () => {
          this.cancelRetry = null;
          this.work();
        });
      } finally {
        this.working = false;
      }
    })();
  }

  private job(): Job | null {
    // While a change is on its way the save shows what was asked; its record is read after that.
    const stale = [...this.stale].filter((id) => !this.done.get(id)?.asked);
    if (stale.length > 0) return () => this.readRecords(stale);
    const { stage, queue } = this;
    const [next] = queue;
    // Which runs there are is asked before what comes next, which may be one of them.
    const follow = () => (this.runsDue ? this.readRuns() : this.findNext());
    const more = !this.ended && queue.length < AHEAD ? follow : null;
    const first = (stage && this.needs(stage)) ?? (next ? this.needs(next) : more);
    if (first) return first;
    // The count can wait until the next save is whole.
    if (this.inboxDue) return () => this.readInbox();
    if (more) return more;
    // Asking every collection takes longest, so what comes next is known before that.
    for (const card of [stage, ...queue.slice(0, AHEAD)]) {
      const need = card && this.needs(card, true);
      if (need) return need;
    }
    return null;
  }

  /** What a card lacks before its suggestion can be said; with `every`, asking each collection too. */
  private needs(card: Card, every = false): Job | null {
    if (card.item === undefined) return () => this.readRecords([card.id]);
    if (card.given || card.item === null) return null;
    const { basis, item } = card;
    if (!basis) {
      return async () => {
        card.basis = await this.basisOf(item);
      };
    }
    const answer = this.weigh(card, basis);
    if (Array.isArray(answer)) return () => this.readFacts(answer);
    if (every && answer === "more" && basis.by === "look") {
      return () => this.askCollections(card, basis);
    }
    return null;
  }

  private async readRecords(ids: readonly ItemID[]): Promise<void> {
    // Before the read: one that goes stale while it is under way is read again.
    for (const id of ids) this.stale.delete(id);
    const all = [...new Set(ids.flatMap((id) => this.waiting(id)?.ids ?? [id]))];
    const records = await recordsOf(this.library.client, all).catch((error: unknown) => {
      for (const id of ids) this.stale.add(id);
      throw error;
    });
    for (const id of ids) {
      const card = this.waiting(id);
      if (!card) continue;
      // Its run came back meanwhile, by an undo: nothing was asked of the others.
      if (card.ids.some((each) => !all.includes(each))) {
        this.stale.add(card.id);
        continue;
      }
      if (card.ids.length > 1) this.leaveOut(card, records);
      card.item = records.get(card.id) ?? null;
      // What was done here shows in the record now, unless more was done meanwhile.
      for (const each of card.ids)
        if (this.done.get(each)?.asked === 0 && !this.changed(each)) this.confirm(each);
      // Read late: now it can be compared.
      if (card.basis?.by === "unread" && card.item?.analysis !== "pending") {
        card.basis = null;
        card.given = null;
      }
    }
    // A save filed, trashed, hidden or deleted by someone else before its turn is not sorted.
    this.queue = this.queue.filter((c) => c.item === undefined || this.placeNow(c) === "inbox");
  }

  /** Out of a run goes what someone else took out of the Inbox; when that is all of it, it stays. */
  private leaveOut(card: Card, records: ReadonlyMap<ItemID, Item>): void {
    const here = card.ids.filter((id) => {
      const place = placeOf(records.get(id));
      const mine = (this.done.get(id)?.added.size ?? 0) > 0 || this.done.get(id)?.asked;
      return place === "inbox" || (place === "filed" && (card.kept || mine));
    });
    const [first] = here;
    if (!first || here.length === card.ids.length) return;
    card.ids = here;
    if (here.length < 2) card.app = undefined;
    if (first === card.id) return;
    card.id = first;
    card.basis = null;
    card.given = null;
  }

  private async readRuns(): Promise<void> {
    this.runsDue = false;
    const filter = { scope: "unsorted" } as const;
    // Without an answer every picture comes by itself, as it does where there are no runs.
    const answer = await this.library.client.call("items.runs", { filter }).catch(() => null);
    if (!answer) return;
    this.runs = new Map();
    for (const { rows, app } of answer.runs) {
      const run: Run = { ids: rows.map((r) => r[0]), app };
      for (const id of run.ids) this.runs.set(id, run);
      // One more of a run that was taken apart comes by itself too.
      if (run.ids.some((id) => this.apart.has(id))) for (const id of run.ids) this.apart.add(id);
    }
  }

  private async readInbox(): Promise<void> {
    // What the core has confirmed before this read is in its answer; what it has not may not be.
    const before = [...this.done].filter(([, d]) => d.as && !d.asked).map(([id, d]) => [id, d.as]);
    const passed = before.filter(([, as]) => as !== "gone").length;
    this.inboxDue = false;
    const res = await this.library.client
      .call("items.query", {
        filter: { scope: "unsorted" },
        sort: "newest",
        limit: Math.min(5000, INBOX_ROWS + passed),
      })
      .catch((error: unknown) => {
        this.inboxDue = true;
        throw error;
      });
    const ids = new Set(res.rows.map((r) => r[0]));
    this.inbox = { ids, total: res.total };
    for (const [id, as] of before as [ItemID, Done["as"]][]) {
      const done = this.done.get(id);
      if (!done || done.as !== as || done.asked || this.stage?.ids.includes(id)) continue;
      // Back in the Inbox by another hand (its collection was removed, an undo elsewhere): it is
      // to be sorted again. And one passed over that has left the Inbox is no longer here.
      if (as === "gone" ? ids.has(id) : res.cursor === null && !ids.has(id)) this.done.delete(id);
    }
    this.ended = false;
  }

  private async readFacts(ids: readonly ItemID[]): Promise<void> {
    const records = await recordsOf(this.library.client, ids);
    for (const id of ids) {
      if (this.changed(id)) continue;
      const item = records.get(id);
      this.facts.set(id, {
        collectionIds: (item && placeOf(item) === "filed" && item.collectionIds) || [],
        site: item ? siteOf(item) : null,
      });
    }
  }

  // ------------------------------------------------------------- what is offered

  /** Asks the core what a save's suggestion rests on. */
  private async basisOf(item: Item): Promise<Basis> {
    const site = siteOf(item);
    if (site !== null) {
      const ids = (await this.linksOf(site, {}, SITE_LINKS)).filter((id) => id !== item.id);
      // Where the others of its site are says more of a page than its look does.
      if (!isPicture(item) || (await this.anyFiled(site, ids))) return { by: "site", site, ids };
    }
    if (!isPicture(item)) return { by: "nothing" };
    if (item.analysis === "pending") return { by: "unread" };
    const look = await lookOf(this.library.client, item.id, PICTURES, NEAREST);
    if (look.state !== "ready") return { by: look.state === "unread" ? "unread" : "nothing" };
    const last = look.near.length < NEAREST ? undefined : look.near.at(-1);
    const reach = last?.distance ?? Number.POSITIVE_INFINITY;
    return { by: "look", near: look.near, reach, asked: false };
  }

  /** Whether one of these is a link of the site and in a collection. */
  private async anyFiled(site: string, ids: readonly ItemID[]): Promise<boolean> {
    await this.readFacts(ids.filter((id) => !this.facts.has(id)));
    return ids.some((id) => this.facts.get(id)?.site === site && this.filedIn(id).length > 0);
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
   * The nearest 200 are nearly all in the Inbox, as after a large import, or all in one
   * collection: each collection is asked for its own nearest, which say where it stands.
   */
  private async askCollections(card: Card, basis: Extract<Basis, { by: "look" }>): Promise<void> {
    const near = new Map(basis.near.map((n) => [n.id, n]));
    const full = this.inUse();
    const all = full.length <= COLLECTIONS_ASKED;
    for (const group of all ? chunk(full, ASKED_AT_ONCE) : []) {
      const asked = group.map((c) => {
        const filter = { ...PICTURES, collectionIds: [c.id] };
        return lookOf(this.library.client, card.id, filter, OFFER.backing);
      });
      for (const look of await Promise.all(asked)) {
        if (look.state === "ready") for (const n of look.near) near.set(n.id, n);
      }
    }
    const sorted = [...near.values()].sort((a, b) => a.distance - b.distance);
    const reach = all ? Number.POSITIVE_INFINITY : basis.reach;
    card.basis = { by: "look", near: sorted, reach, asked: true };
  }

  /** The collections that hold anything. */
  private inUse(): Collection[] {
    return this.collections.filter((c) => c.itemCount > 0);
  }

  /**
   * The suggestion, from what is known; or the ids whose collections must be read first; or "more"
   * when a filed picture that is not among those asked for could change it.
   */
  private weigh(card: Card, basis: Basis): Suggestion | ItemID[] | "more" {
    if (basis.by === "nothing" || basis.by === "unread") return NO_SUGGESTION;
    if (basis.by === "site") {
      const missing = basis.ids.filter((id) => !this.facts.has(id));
      if (missing.length > 0) return missing;
      const ofSite = basis.ids.filter((id) => this.facts.get(id)?.site === basis.site);
      return suggestBySite(ofSite.map((id) => this.filedIn(id)).filter((ids) => ids.length > 0));
    }
    const look = new ByLook(new Map(this.inUse().map((c) => [c.id, c.itemCount])));
    for (const [i, n] of basis.near.entries()) {
      if (n.distance > look.horizon) break;
      if (n.id === card.id) continue;
      if (!this.facts.has(n.id)) {
        const rest = basis.near.slice(i, i + RECORDS).map((m) => m.id);
        return rest.filter((id) => !this.facts.has(id));
      }
      const collectionIds = this.filedIn(n.id);
      if (collectionIds.length > 0) look.add({ distance: n.distance, collectionIds });
    }
    const known = look.horizon <= basis.reach;
    if (!known && !basis.asked) return "more";
    return known ? look.suggestion : { ...look.suggestion, offer: null };
  }

  /** The collections a neighbor is in, with what was done here a moment ago. */
  private filedIn(id: ItemID): CollectionID[] {
    return this.withDone(id, this.facts.get(id)?.collectionIds ?? []);
  }

  // ------------------------------------------------------------ what follows

  private async findNext(): Promise<void> {
    const tail = this.queue.at(-1) ?? this.stage;
    const item = await this.follower(tail?.item ?? null);
    // The person moved on meanwhile: this follows another save, so it is asked again.
    if ((this.queue.at(-1) ?? this.stage) !== tail) return;
    if (!item) {
      this.ended = true;
      return;
    }
    if (this.taken(item.id)) return;
    const seen = this.trail.find((c) => c.id === item.id);
    const card = this.whole(item.id, item, seen);
    // The first of a run may be another than the one that was found: it is shown whole or not yet.
    if (!card.item) {
      card.item = (await recordsOf(this.library.client, [card.id])).get(card.id);
      if ((this.queue.at(-1) ?? this.stage) !== tail) return;
    }
    this.due(card);
    if (this.stage) this.queue.push(card);
    else this.stage = card;
  }

  /** The save that comes after `last`; null when nothing is left but what was passed over. */
  private async follower(last: Item | null): Promise<Item | null> {
    const { client } = this.library;
    const inbox = { scope: "unsorted" } as const;
    // Those the core still counts in the Inbox and that are not to come: asked past, not for.
    let skipped = this.queue.reduce((n, c) => n + c.ids.length, this.stage?.ids.length ?? 0);
    for (const d of this.done.values()) if (d.as && (d.as !== "gone" || d.asked)) skipped++;
    /** The first few of these that may come next, in their order. */
    const open = async (ids: readonly ItemID[]) => {
      const free = ids.filter((id) => !this.taken(id)).slice(0, RECORDS);
      const records = await recordsOf(client, free);
      return free.flatMap((id) => records.get(id) ?? []).filter((i) => placeOf(i) === "inbox");
    };
    const newest = async (which: ItemFilter) => {
      const res = await client.call("items.query", {
        filter: { ...inbox, ...which },
        sort: "newest",
        limit: Math.min(5000, skipped + RECORDS),
      });
      return open(res.rows.map((r) => r[0]));
    };
    while (this.line.length > 0) {
      const part = this.line.splice(0, RECORDS);
      const [next, ...rest] = await open(part);
      this.line.unshift(...rest.map((i) => i.id));
      if (next) return next;
    }
    const site = last ? siteOf(last) : null;
    if (site !== null) {
      const ids = await this.linksOf(site, inbox, Math.min(5000, skipped + RECORDS));
      const same = (await open(ids)).find((i) => siteOf(i) === site);
      if (same) return same;
    }
    if (last && isPicture(last)) {
      const pictures = { ...inbox, ...PICTURES };
      const look = await lookOf(client, last.id, pictures, Math.min(NEAREST, skipped + 8));
      const [next] = look.state === "ready" ? await open(look.near.map((n) => n.id)) : [];
      if (next) return next;
    }
    const pictures = await newest(PICTURES);
    // One already read, so it can come with an offer; else the newest.
    const picture = pictures.find((i) => i.analysis === "done") ?? pictures[0];
    if (picture) return picture;
    // Last what is none of these: a file, or a picture that could not be read.
    for (const kinds of [LINK_KINDS, ["note"], null] as const) {
      const [next] = await newest(kinds ? { ...WORDS, kinds: [...kinds] } : WORDS);
      if (next) return next;
    }
    for (const [id, done] of this.done) {
      if (done.as !== "later" || this.waiting(id)) continue;
      done.as = null;
      const [next] = await open([id]);
      if (next) return next;
    }
    return null;
  }

  /** On the stage or in the queue: the card, if it is. */
  private waiting(id: ItemID): Card | undefined {
    return this.stage?.ids.includes(id) ? this.stage : this.queue.find((c) => c.ids.includes(id));
  }

  /** On the stage, in the queue, or dealt with: never the next one. */
  private taken(id: ItemID): boolean {
    return !!this.done.get(id)?.as || this.waiting(id) !== undefined;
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
    const named = new Set(change.itemIds);
    for (const id of named) this.touch(id);
    for (const card of [this.stage, ...this.queue]) {
      if (!card || (!all && !card.ids.some((id) => named.has(id)))) continue;
      this.stale.add(card.id);
      // After a gap anything may have been filed: what waits is worked out again.
      if (all && card !== this.stage) card.basis = null;
    }
    if (change.entities.some((e) => e === "item" || e === "collection_item")) {
      this.inboxDue = true;
      this.runsDue = true;
    }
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

  // ------------------------------------------------------------ what was done

  private doneWith(id: ItemID): Done {
    let done = this.done.get(id);
    if (!done) {
      done = { as: null, added: new Set(), removed: new Set(), asked: 0 };
      this.done.set(id, done);
    }
    return done;
  }

  private put(done: Done, id: CollectionID, on: boolean): void {
    const [to, from] = on ? [done.added, done.removed] : [done.removed, done.added];
    to.add(id);
    from.delete(id);
  }

  /** The core's own record shows it now. */
  private confirm(id: ItemID): void {
    const done = this.done.get(id);
    done?.added.clear();
    done?.removed.clear();
    if (done && !done.as) this.done.delete(id);
  }

  /** The collections a record names, with what was done here since; only those that exist. */
  private withDone(id: ItemID, ids: readonly CollectionID[]): CollectionID[] {
    const done = this.done.get(id);
    const now = new Set([...ids, ...(done?.added ?? [])]);
    return this.collections
      .filter((c) => now.has(c.id) && !done?.removed.has(c.id))
      .map((c) => c.id);
  }

  private placeNow(card: Card): Place {
    if (card.item === undefined) return "inbox";
    const place = placeOf(card.item ?? undefined);
    if (place !== "inbox" && place !== "filed") return place;
    const ids = this.withDone(card.id, card.item?.collectionIds ?? []);
    return ids.length > 0 ? "filed" : "inbox";
  }

  // ------------------------------------------------------------ the snapshot

  private emit(): void {
    if (this.disposed) return;
    const next = this.build();
    if (saying(next) === saying(this.snap)) return;
    this.snap = next;
    for (const l of [...this.listeners]) l();
  }

  private build(): SortingSnapshot {
    const as = (...kinds: Done["as"][]) =>
      [...this.done].flatMap(([id, d]) => (kinds.includes(d.as) ? [id] : []));
    const { stage, inbox } = this;
    let left = inbox?.total ?? null;
    if (inbox && left !== null) {
      // Done here since the last count; and one added with Shift that is still on the stage.
      const gone = new Set(as("gone"));
      for (const card of [stage, ...this.queue]) {
        if (!card) continue;
        const here = this.placeNow(card) === "inbox";
        for (const id of card.ids) {
          if (!here) gone.add(id);
          // One that came back by an undo, where every one that was counted is known.
          else if (inbox.ids.size === inbox.total && !inbox.ids.has(id)) left++;
        }
      }
      for (const id of gone) if (inbox.ids.has(id)) left--;
    }
    return {
      current: stage && this.save(stage),
      ahead: this.queue.slice(0, AHEAD).flatMap((c) => c.item ?? []),
      left,
      leftText: leftText(left),
      passed: as("passed"),
      kept: as("passed", "later"),
      canGoBack: this.trail.length > 0,
      finished: stage === null && this.ended,
    };
  }

  private save(card: Card): SortingSave {
    if (!card.given && card.item && card.basis && card.basis.by !== "unread") {
      const answer = this.weigh(card, card.basis);
      // From here on it stands: the person may be about to press Return.
      if (!Array.isArray(answer) && answer !== "more") card.given = answer;
    }
    const place = this.placeNow(card);
    const collections = this.withDone(card.id, card.item?.collectionIds ?? []);
    const named = (id: CollectionID): NamedCollection[] =>
      this.collections.filter((c) => c.id === id).map((c) => ({ id, name: c.name }));
    const { offer, likely } = card.given ?? NO_SUGGESTION;
    const shown = likely.filter((id) => !collections.includes(id)).flatMap(named);
    const site = card.basis?.by === "site" ? card.basis.site : null;
    const heading = site === null ? "Similar items are in" : `Links from ${site} are in`;
    return {
      id: card.id,
      ids: card.ids,
      app: card.app,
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
