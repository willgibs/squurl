// Rediscover's live state: up to seven old saves a day, each like the one before it. chain.ts holds
// the rule and the words; this asks the core, keeps the day's set and follows what changes.
//
// The whole set is worked out when the day's first look begins, one save after another in the
// background, and written down as it grows (rediscoverKept.ts), so leaving half way and coming back
// finds the same place, and nothing is chosen while someone waits. The day is the person's own.
import type { Item, ItemFilter, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { isPicture, lookOf, type Near, PICTURES, placeOf, recordsOf, WORDS } from "./alike.ts";
import {
  ALIKE_WITHIN,
  awayDays,
  COPY_WITHIN,
  endTitle,
  type Followed,
  follow,
  lineOf,
  type NamedLine,
  NEW_DAYS,
  namedLine,
  oldOn,
  oldUntil,
  SET_LEAST,
  sameDateBefore,
  setSize,
  tomorrowLine,
  type Why,
  WORDS_FROM,
  weekOf,
  youngLine,
} from "./chain.ts";
import { spanBounds } from "./conditions.ts";
import { addDays, type Day, type SearchClock, today } from "./days.ts";
import type { ItemChange, LibraryStore } from "./library.ts";
import { type Clock, systemClock } from "./reading.ts";
import {
  type KeptSave,
  MET_KEPT,
  type RediscoverKept,
  readKept,
  STARTS_KEPT,
} from "./rediscoverKept.ts";
import { retryWait } from "./retry.ts";

/** The nearest pictures looked at for the next one. */
const NEAREST = 200;
/** The notes, links and files of one week looked at. */
const WEEK_MOST = 40;

/** Where the set is kept: one value per library (the app: a preference, `perLibrary`). */
export interface RediscoverMemory {
  /** What was written last, as parsed JSON; anything unreadable counts as nothing. */
  read(): unknown;
  write(kept: RediscoverKept): void;
}

export interface RediscoverSave {
  id: ItemID;
  /** The record; null once it is deleted. */
  item: Item | null;
  /** When it was added and why it is here: "From June 2025, like the last one". Holds now. */
  line: string;
  /** The same in parts, when it names another save: where it does not fit, that name gives way. */
  named: NamedLine | null;
  /** The one the line speaks of, for the small picture beside it; null when it speaks of none. */
  from: Item | null;
  /** Its place among those shown, from 1. */
  number: number;
}

export interface RediscoverEnd {
  /** Every one of the set that is still in the library. */
  items: readonly Item[];
  /** "Seven from your library". */
  title: string;
  /** "Tomorrow there are seven others."; null when that would not be so. */
  line: string | null;
  /** How many another set today would hold ("Another Seven"); 0 for none. */
  another: number;
}

export interface RediscoverSnapshot {
  /** Null while it is looked for, at the end, and in a young library. */
  current: RediscoverSave | null;
  /** How many this set holds ("1 of 7"). */
  of: number;
  canGoBack: boolean;
  /** The next ones, as far as they are known: load their pictures. */
  ahead: readonly Item[];
  /** Past the last one. */
  end: RediscoverEnd | null;
  /** Nothing is old enough yet: what the place says instead. */
  young: string | null;
  /** What the core last failed with; it is asked again by itself. Null once it has answered. */
  error: unknown;
}

export interface RediscoverOptions {
  memory: RediscoverMemory;
  /** Now, the time zone and the locale. Default the system's. */
  now?: () => SearchClock;
  /** What the app calls an item, cleaned; "" for none. */
  nameOf?: (item: Item) => string;
  clock?: Clock;
}

/** What the library holds that is old today, and what the size and the pace of the sets follow. */
interface Counts {
  old: number;
  pictures: number;
  /** How much is old tomorrow. */
  tomorrow: number;
  /** With nothing old enough: the day there is, when that can be said. */
  ready: Day | null;
}

/** Everything of the library that is old on a day: nothing hidden, nothing in the Trash. */
const oldOf = (until: Day, clock: SearchClock): ItemFilter => ({
  scope: "library",
  ...spanBounds({ to: until }, clock),
});

/** Whether a library holds enough that is old for a set. */
export async function holdsOld(client: CoreClient, clock: SearchClock): Promise<boolean> {
  const filter = oldOf(oldUntil(today(clock)), clock);
  return setSize((await client.call("items.query", { filter, limit: 1 })).total) > 0;
}

export class Rediscover {
  private kept: RediscoverKept;
  /** The day each was last met: the latest is written down, the oldest let go. */
  private readonly met = new Map<ItemID, Day>();
  /** The records of the set and of what started it; null once deleted. */
  private readonly records = new Map<ItemID, Item | null>();
  private counts: Counts | null = null;
  /** What is nearest to each picture of the set, asked once. */
  private readonly nearest = new Map<ItemID, readonly Near[]>();
  /** Nearly the same as one of them: never in the same set. */
  private readonly copies = new Set<ItemID>();
  /** The save that stood on the stage before the one there now. */
  private came: ItemID | null = null;
  /** The person has just come to the place: nothing is before their eyes yet. */
  private arriving = false;
  private entered = false;
  /** The records may be old. */
  private stale = false;
  private working = false;
  /** More was asked for while it worked. */
  private again = false;
  private error: unknown = null;
  private failures = 0;
  private cancelRetry: (() => void) | null = null;
  private disposed = false;
  private readonly off: () => void;
  private readonly memory: RediscoverMemory;
  private readonly now: () => SearchClock;
  private readonly nameOf: (item: Item) => string;
  private readonly clock: Clock;
  private snap: RediscoverSnapshot;
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly library: LibraryStore,
    options: RediscoverOptions,
  ) {
    this.memory = options.memory;
    this.now = options.now ?? (() => ({ now: new Date() }));
    this.nameOf = options.nameOf ?? (() => "");
    this.clock = options.clock ?? systemClock;
    this.kept = readKept(this.memory.read());
    for (const [day, ids] of this.kept.met)
      for (const id of ids) if (!this.met.has(id)) this.met.set(id, day);
    this.off = library.onItemsChanged((change) => this.onChange(change));
    this.snap = this.build();
  }

  // useSyncExternalStore
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): RediscoverSnapshot => this.snap;

  /** The person came to the place: today's set where they left it, or a new one on a new day. */
  open(): void {
    this.entered = true;
    if (this.kept.day !== this.today() || this.kept.of === 0) {
      this.begin();
      return;
    }
    this.came = null;
    this.arriving = true;
    this.stale = true;
    this.emit();
    this.work();
  }

  /**
   * The window is active again with the place still open: after midnight a set that was finished
   * makes way for the new day's. One half way stays until the person comes back to the place.
   */
  wake(): void {
    if (!this.entered) return;
    const over = this.snap.end !== null || this.snap.young !== null;
    if (over && this.kept.day !== this.today()) this.begin();
    else this.emit();
  }

  /** "Another Seven": a further set on the same day. */
  another(): void {
    const { end } = this.snap;
    if (end && end.another > 0) this.begin(end.another);
  }

  next(): void {
    const { set } = this.kept;
    let to = this.kept.at + 1;
    while (set[to] && !this.stays(set[to])) to++;
    // No farther than the one being looked for, or the end.
    if (to <= set.length) this.go(to);
  }

  back(): void {
    let to = this.kept.at - 1;
    while (this.kept.set[to] && !this.stays(this.kept.set[to])) to--;
    if (to >= 0) this.go(to);
  }

  dispose(): void {
    this.disposed = true;
    this.cancelRetry?.();
    this.off();
    this.listeners.clear();
  }

  private go(at: number): void {
    const left = this.kept.set[this.kept.at];
    if (left) this.came = left.id;
    this.kept.at = at;
    this.meet();
    this.write();
    this.emit();
    this.work();
  }

  /** The one on the stage is met now. */
  private meet(): void {
    const save = this.kept.set[this.kept.at];
    if (save && this.stays(save)) this.met.set(save.id, this.today());
  }

  private today(): Day {
    return today(this.now());
  }

  /** Still in the library, as far as is known. */
  private stays(save: KeptSave | undefined): boolean {
    const item = save && this.records.get(save.id);
    return item === undefined ? save !== undefined : item !== null && isStill(item);
  }

  // ------------------------------------------------------------------- a set

  /** A new set, for today; `of` when its size is known. */
  private begin(of = 0): void {
    this.kept = { ...this.kept, day: this.today(), of, at: 0, set: [] };
    this.counts = null;
    this.nearest.clear();
    this.copies.clear();
    this.came = null;
    this.arriving = false;
    this.stale = false;
    this.emit();
    this.work();
  }

  /** Does what is left to do, one thing after another, until nothing is. */
  private work(): void {
    this.again = true;
    if (this.working || this.cancelRetry) return;
    this.working = true;
    void (async () => {
      try {
        while (this.again && !this.disposed) {
          this.again = false;
          if (!(await this.step())) continue;
          this.again = true;
          this.failures = 0;
          this.error = null;
          this.emit();
        }
      } catch (error) {
        this.fail(error);
      }
      this.working = false;
    })();
  }

  private fail(error: unknown): void {
    if (this.disposed) return;
    this.error = error;
    const wait = retryWait(this.failures++);
    this.cancelRetry = this.clock.after(wait, () => {
      this.cancelRetry = null;
      this.work();
    });
    this.emit();
  }

  /** One thing: what is kept is checked, or counted, or grows by one. False when nothing is left. */
  private async step(): Promise<boolean> {
    // Another set begun while the core answers replaces it: what was asked for this one is dropped.
    const { kept } = this;
    if (this.stale) {
      await this.check(kept);
      return true;
    }
    if (!this.counts) {
      const counts = await this.count(kept.day);
      if (kept !== this.kept) return true;
      this.counts = counts;
      if (kept.of === 0) kept.of = setSize(counts.old);
      return true;
    }
    if (kept.set.length >= kept.of) return false;
    const save = await this.choose(this.counts);
    // Something it follows from was taken away meanwhile: look again.
    if (kept !== this.kept || this.stale) return true;
    if (save) kept.set.push(save);
    // Nothing is left to show: the set is smaller than it might have been.
    else kept.of = kept.set.length;
    this.meet();
    this.write();
    return true;
  }

  private async count(day: Day): Promise<Counts> {
    const { client } = this.library;
    const until = oldUntil(day);
    const total = async (filter: ItemFilter) =>
      (await client.call("items.query", { filter, limit: 1 })).total;
    const [old, pictures, tomorrow] = await Promise.all([
      total(this.before(until)),
      total({ ...this.before(until), ...PICTURES }),
      total(this.before(addDays(until, 1))),
    ]);
    if (setSize(old) > 0) return { old, pictures, tomorrow, ready: null };
    const { rows } = await client.call("items.query", { sort: "oldest", limit: SET_LEAST });
    const id = rows[SET_LEAST - 1]?.[0];
    const last = id && (await recordsOf(client, [id])).get(id);
    return { old, pictures, tomorrow, ready: last ? oldOn(this.dayOf(last)) : null };
  }

  private before(until: Day): ItemFilter {
    return oldOf(until, this.now());
  }

  private dayOf(item: Item): Day {
    return today({ ...this.now(), now: new Date(item.addedAt) });
  }

  /**
   * The first day still "lately" for something met. Pictures and words (notes, links, files) come
   * round each in their own time: a set takes one word, unless there are too few pictures.
   */
  private lately({ old, pictures }: Counts, words: boolean): Day {
    const size = setSize(old);
    const filled = pictures >= size;
    const away = words
      ? awayDays(old - pictures, filled ? 1 : size)
      : awayDays(filled ? pictures : old, size);
    return addDays(this.kept.day, -away);
  }

  /** How many of `old` were not met lately, `ahead` days from now. Never too many. */
  private unmet(counts: Counts, old: number, ahead = 0): number {
    const since = addDays(this.lately(counts, false), ahead);
    return Math.max(0, old - [...this.met.values()].filter((day) => day >= since).length);
  }

  // -------------------------------------------------------------- the choice

  private async choose(counts: Counts): Promise<KeptSave | null> {
    const items = this.kept.set.flatMap((s) => (this.stays(s) && this.records.get(s.id)) || []);
    const last = items.at(-1);
    if (!last) return (await this.first(counts)) ?? this.longest(counts);
    const pictures = items.filter(isPicture);
    const words = items.length - pictures.length;
    // One note, link or file; more only where there are too few pictures to fill the set.
    const room = Math.max(1, this.kept.of - counts.pictures);
    const turn = pictures.length === 0 || (items.length >= WORDS_FROM && isPicture(last));
    const near = words < room && turn ? await this.sameWeek(counts, last) : null;
    if (near) return near;
    const next = await this.alike(counts, pictures);
    if (next) return next;
    return this.longest(counts);
  }

  /** The first: like the newest picture that has not started a set; else added on this date. */
  private async first(counts: Counts): Promise<KeptSave | null> {
    const { client } = this.library;
    const { day } = this.kept;
    const lately = await client.call("items.query", {
      filter: {
        scope: "library",
        ...PICTURES,
        ...spanBounds({ from: addDays(day, -NEW_DAYS) }, this.now()),
      },
      sort: "newest",
      limit: STARTS_KEPT * 2,
    });
    const unused = lately.rows.map((r) => r[0]).filter((id) => !this.kept.starts.includes(id));
    const items = await recordsOf(client, unused);
    // The newest three that are read: one with nothing like it among the old ones gives its turn.
    const starts = unused.flatMap((id) => items.get(id) ?? []).filter(isRead);
    for (const start of starts.slice(0, 3)) {
      this.records.set(start.id, start);
      this.kept.starts = [start.id, ...this.kept.starts].slice(0, STARTS_KEPT);
      const next = await this.alike(counts, [], start);
      if (next) return next;
    }
    const oldest = (await client.call("items.query", { sort: "oldest", limit: 1 })).rows[0]?.[0];
    const since = oldest && (await recordsOf(client, [oldest])).get(oldest);
    if (!since) return null;
    const words = counts.pictures === 0;
    const which = words ? WORDS : PICTURES;
    for (const { day: then, years } of sameDateBefore(day, this.dayOf(since))) {
      const { rows } = await client.call("items.query", {
        filter: { scope: "library", ...which, ...spanBounds({ from: then, to: then }, this.now()) },
        limit: this.met.size + 1,
      });
      const id = rows.map((r) => r[0]).find((r) => !this.left(counts, r, words));
      const found = await this.take(id, { by: "date", years });
      if (found) return found;
    }
    return null;
  }

  /** The next picture after the last of `shown`, or the first after `start`, by `follow`. */
  private async alike(
    counts: Counts,
    shown: readonly Item[],
    start?: Item,
  ): Promise<KeptSave | null> {
    const after = shown.at(-1) ?? start;
    if (!after) return null;
    // Each was asked about when it was the last one; after a restart, now.
    const began = this.kept.set[0]?.why;
    if (began?.by === "new") await this.near(began.to);
    for (const item of shown) await this.near(item.id);
    const near = (await this.near(after.id)).filter(
      (n) => n.distance <= ALIKE_WITHIN && !this.left(counts, n.id, false),
    );
    const items = await recordsOf(
      this.library.client,
      near.map((n) => n.id),
    );
    const next = follow(
      near.flatMap((n) => {
        const item = items.get(n.id);
        if (!item || !isStill(item)) return [];
        return [{ ...n, added: this.dayOf(item), collectionIds: item.collectionIds }];
      }),
      {
        added: shown.length === 0 ? null : this.dayOf(after),
        collections: shown.map((i) => i.collectionIds).reverse(),
      },
    );
    if (!next) return null;
    this.records.set(next.id, items.get(next.id) ?? null);
    return { id: next.id, why: { by: shown.length === 0 ? "new" : "look", to: after.id } };
  }

  /** The old pictures nearest to one, nearest first. */
  private async near(id: ItemID): Promise<readonly Near[]> {
    const known = this.nearest.get(id);
    if (known) return known;
    const filter = { ...this.before(oldUntil(this.kept.day)), ...PICTURES };
    const look = await lookOf(this.library.client, id, filter, NEAREST);
    const near = look.state === "ready" ? look.near : [];
    this.nearest.set(id, near);
    for (const n of near) if (n.distance < COPY_WITHIN) this.copies.add(n.id);
    return near;
  }

  /** A note, link or file added in the same calendar week, the nearest in time. */
  private async sameWeek(counts: Counts, last: Item): Promise<KeptSave | null> {
    const week = weekOf(this.dayOf(last), this.now());
    let to = oldUntil(this.kept.day);
    if (week.to < to) to = week.to;
    if (to < week.from) return null;
    const { rows } = await this.library.client.call("items.query", {
      filter: {
        scope: "library",
        ...WORDS,
        ...spanBounds({ from: week.from, to }, this.now()),
      },
      limit: this.met.size + WEEK_MOST,
    });
    const free = rows.map((r) => r[0]).filter((id) => !this.left(counts, id, true));
    const items = await recordsOf(this.library.client, free.slice(0, WEEK_MOST));
    const away = (i: Item) => Math.abs(Date.parse(i.addedAt) - Date.parse(last.addedAt));
    const [near] = [...items.values()].sort((a, b) => away(a) - away(b));
    return this.take(near?.id, { by: "week", to: last.id });
  }

  /** The one not met for longest: the oldest never met, else the one met longest ago. */
  private async longest(counts: Counts): Promise<KeptSave | null> {
    const { set } = this.kept;
    const pictures = set.filter((s) => {
      const item = this.stays(s) && this.records.get(s.id);
      return item && isPicture(item);
    });
    const met: ItemID[] = [];
    for (const words of pictures.length < counts.pictures ? [false, true] : [true, false]) {
      const { rows } = await this.library.client.call("items.query", {
        filter: { ...this.before(oldUntil(this.kept.day)), ...(words ? WORDS : PICTURES) },
        sort: "oldest",
        // Enough to hold one that is free, if there is any.
        limit: set.length + this.met.size + this.copies.size + 1,
      });
      const ids = rows.map((r) => r[0]).filter((id) => !set.some((s) => s.id === id));
      const free = ids.find((id) => !this.left(counts, id, words));
      if (free) return this.take(free, null);
      met.push(...ids);
    }
    met.sort((a, b) => ((this.met.get(a) ?? "") < (this.met.get(b) ?? "") ? -1 : 1));
    return this.take(met[0], null);
  }

  /** A choice, its record read; null when there is none, or it went meanwhile. */
  private async take(id: ItemID | undefined, why: Why | null): Promise<KeptSave | null> {
    const item = id && (await recordsOf(this.library.client, [id])).get(id);
    if (!item || !isStill(item)) return null;
    this.records.set(item.id, item);
    return { id: item.id, why };
  }

  /** Never this one: in the set, nearly the same as one in it, or met lately. */
  private left(counts: Counts, id: ItemID, words: boolean): boolean {
    if (this.copies.has(id) || this.kept.set.some((s) => s.id === id)) return true;
    return (this.met.get(id) ?? "") >= this.lately(counts, words);
  }

  // ---------------------------------------------------------------- changes

  private onChange(change: ItemChange): void {
    if (!this.entered) return;
    if (!change.truncated && !change.itemIds.some((id) => this.records.has(id))) return;
    this.stale = true;
    this.work();
  }

  /** Reads the set's records again: what is gone leaves it, and what followed it is chosen anew. */
  private async check(kept: RediscoverKept): Promise<void> {
    // At once, so that what changes while this reads is read again.
    this.stale = false;
    const wanted = [...new Set(kept.set.flatMap((s) => [s.id, whom(s) ?? s.id]))];
    let items: Map<ItemID, Item>;
    try {
      items = await recordsOf(this.library.client, wanted);
    } catch (error) {
      this.stale = true;
      throw error;
    }
    if (kept !== this.kept) return;
    const away = new Set(kept.set.filter((s) => !this.stays(s)));
    for (const id of wanted) this.records.set(id, items.get(id) ?? null);
    // One that was taken away and is back (Undo) stands on the stage again; at the end, only if it
    // was the last one there.
    const back = kept.set.findIndex((s) => away.has(s) && this.stays(s));
    const last = kept.at === kept.set.length && kept.set[back]?.id !== this.came;
    if (back >= 0 && back < kept.at && !last && !this.arriving) kept.at = back;
    // One before the person's eyes stays there, and they move on. One that is not yet goes, with
    // all that follow from it.
    const seen = this.arriving ? kept.at - 1 : kept.at;
    const gone = kept.set.findIndex((s, i) => i > seen && !this.stays(s));
    if (gone >= 0) kept.set.length = gone;
    this.arriving = false;
    this.write();
  }

  private write(): void {
    const latest = [...this.met].sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
    const days = new Map<Day, ItemID[]>();
    for (const [id, day] of latest.slice(0, MET_KEPT))
      days.set(day, [...(days.get(day) ?? []), id]);
    this.kept.met = [...days];
    this.memory.write(structuredClone(this.kept));
  }

  // --------------------------------------------------------------- snapshot

  private emit(): void {
    if (this.disposed) return;
    this.snap = this.build();
    for (const l of [...this.listeners]) l();
  }

  private build(): RediscoverSnapshot {
    const { set, at, of } = this.kept;
    const { counts } = this;
    const here = this.entered && !this.arriving;
    const save = here ? set[at] : undefined;
    const there = (from: number, to?: number): Item[] =>
      set.slice(from, to).flatMap((s) => (this.stays(s) && this.records.get(s.id)) || []);
    const gone = set.filter((s, i) => i !== at && !this.stays(s)).length;
    const over = here && counts !== null && at >= set.length && set.length >= of;
    return {
      current: save ? this.save(save) : null,
      of: of - gone,
      canGoBack: here && set.slice(0, at).some((s) => this.stays(s)),
      ahead: here ? there(at + 1) : [],
      end: over && of > 0 ? this.end(there(0), counts) : null,
      young: over && of === 0 ? youngLine(counts.ready, this.now()) : null,
      error: this.error,
    };
  }

  private end(items: readonly Item[], counts: Counts): RediscoverEnd {
    const next = setSize(counts.tomorrow);
    const again = this.unmet(counts, counts.old);
    return {
      items,
      title: endTitle(items.length),
      line: tomorrowLine(this.unmet(counts, counts.tomorrow, 1) >= next ? next : 0),
      another: again >= SET_LEAST ? Math.min(setSize(counts.old), again) : 0,
    };
  }

  private save(save: KeptSave): RediscoverSave {
    const { set, at } = this.kept;
    const item = this.records.get(save.id) ?? null;
    const clock = this.now();
    const followed = this.followed(save, at);
    const to = whom(save);
    const other = (to && this.records.get(to)) || null;
    const start = save.why?.by === "new" && other && isStill(other) ? other : null;
    const facts = item && {
      added: this.dayOf(item),
      why: save.why,
      followed,
      start: start && { name: this.nameOf(start), kind: start.kind, added: this.dayOf(start) },
      today: today(clock),
    };
    const named = facts && namedLine(facts, clock);
    return {
      id: save.id,
      item,
      from: start ?? (followed ? other : null),
      line: facts ? lineOf(facts, clock) : "",
      named: named?.name ? named : null,
      number: set.slice(0, at).filter((s) => this.stays(s)).length + 1,
    };
  }

  /** What a save follows, if it can still be said of it. */
  private followed(save: KeptSave, at: number): Followed | null {
    const to = whom(save);
    if (to === null || save.why?.by === "new") return null;
    const { set } = this.kept;
    // One taken away while on the stage was still the last one the person saw.
    const there = (s: KeptSave | undefined) => this.stays(s) || (!!s && s.id === this.came);
    const prev = set[at - 1];
    if (!prev || !there(prev)) return null;
    if (prev.id === to) return { place: "last" };
    const between = this.records.get(prev.id)?.kind;
    return set[at - 2]?.id === to && there(set[at - 2]) && between
      ? { place: "beforeWords", words: between }
      : null;
  }
}

/** The item a save follows, or null. */
const whom = (save: KeptSave): ItemID | null =>
  save.why && save.why.by !== "date" ? save.why.to : null;
/** Still in the library: not trashed, hidden or deleted. */
const isStill = (item: Item): boolean => ["inbox", "filed"].includes(placeOf(item));
const isRead = (item: Item): boolean => item.analysis === "done";
