// Rediscover's live state: up to seven old saves a day, each like the one before it. chain.ts holds
// the rule and the words; this asks the core, keeps the day's set and follows what changes.
//
// The whole set is worked out when the day's first look begins, one save after another in the
// background, and written down as it grows (`RediscoverMemory`), so leaving half way and coming back
// finds the same place, and nothing is chosen while someone waits. The day is the person's own.
//
// What was met: until the contract records views (`items.markViewed`, `ItemFilter.notViewedSince`,
// planned for 1.1.0), a set remembers what it showed itself. `Met` is the one place that knows.
import type { Item, ItemFilter, ItemID, ItemKind } from "@squurl/api/types";
import {
  isPicture,
  lookOf,
  type Near,
  PICTURE_KINDS,
  type Place,
  placeOf,
  recordsOf,
  WORD_KINDS,
} from "./alike.ts";
import {
  awayDays,
  type Candidate,
  COPY_WITHIN,
  countWord,
  type Followed,
  follow,
  lineOf,
  NEW_DAYS,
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
import { addDays, type Day, isDay, type SearchClock, spanBounds, today } from "./conditions.ts";
import type { ItemChange, LibraryStore } from "./library.ts";
import { chunk } from "./limits.ts";
import { REFRESH_RETRY_MOST_MS, REFRESH_RETRY_MS } from "./query.ts";
import { type Clock, systemClock } from "./reading.ts";

/** Saves remembered as met: two months of a set a day, within a preference's 16 KB. */
export const MET_KEPT = 420;
/** New pictures remembered as the start of a set, so each starts one set only. */
const STARTS_KEPT = 20;
const NEAREST = 200;
const RECORDS = 40;
/** Asked for when only near-copies matter. */
const COPIES = 20;

/** One save of a set, as kept. */
export interface KeptSave {
  id: ItemID;
  why: Why | null;
  /** Trashed, hidden or deleted after it was shown: skipped, but the one after it followed it. */
  gone?: true;
}

/** Everything Rediscover keeps between visits, as plain JSON. */
export interface RediscoverKept {
  /** The day the set is for, by the person's calendar. */
  day: Day;
  /** How many it holds once whole. */
  of: number;
  /** The place in `set` of the one on the stage; past the last one, the end. */
  at: number;
  set: KeptSave[];
  /** New pictures that started a set, the latest first. */
  starts: ItemID[];
  /** What was met on which day, the latest day first. */
  met: [day: Day, ids: ItemID[]][];
}

/** Where it is kept: one value per library (the app: a preference, `perLibrary`). */
export interface RediscoverMemory {
  /** What was written last, as parsed JSON; anything unreadable counts as nothing. */
  read(): unknown;
  write(kept: RediscoverKept): void;
}

const isId = (v: unknown): v is ItemID => typeof v === "string" && /^itm_[0-9A-Z]{26}$/.test(v);
const ids = (v: unknown): ItemID[] => (Array.isArray(v) ? v.filter(isId) : []);
const whole = (v: unknown): number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : 0;

function readWhy(v: unknown): Why | null {
  if (typeof v !== "object" || v === null) return null;
  const { by, to, years } = v as Record<string, unknown>;
  if (by === "date") return whole(years) > 0 ? { by, years: whole(years) } : null;
  if ((by === "new" || by === "look" || by === "week") && isId(to)) return { by, to };
  return null;
}

/** A stored value as Rediscover uses it. A part that cannot be read is dropped, the rest is kept. */
export function readKept(value: unknown): RediscoverKept {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const set = (Array.isArray(v.set) ? v.set : []).flatMap((s): KeptSave[] => {
    const { id, why, gone } = (s ?? {}) as Record<string, unknown>;
    return isId(id) ? [{ id, why: readWhy(why), ...(gone === true ? { gone } : {}) }] : [];
  });
  const met = (Array.isArray(v.met) ? v.met : []).flatMap((m): [Day, ItemID[]][] =>
    Array.isArray(m) && typeof m[0] === "string" && isDay(m[0]) ? [[m[0], ids(m[1])]] : [],
  );
  return {
    day: typeof v.day === "string" && isDay(v.day) ? v.day : "",
    of: whole(v.of),
    at: Math.min(whole(v.at), set.length),
    set,
    starts: ids(v.starts).slice(0, STARTS_KEPT),
    met,
  };
}

/**
 * What was met, and when: the seam for the contract's record of views. With it, `on` reads
 * `lastViewedAt` from the record, `mark` calls `items.markViewed`, and `unmet` gives the filter
 * that leaves out what was viewed lately, so the core skips it instead of this list.
 */
class Met {
  private readonly days = new Map<ItemID, Day>();

  constructor(kept: RediscoverKept["met"]) {
    for (const [day, list] of kept)
      for (const id of list) if (!this.days.has(id)) this.days.set(id, day);
  }

  /** The day it was last met, as far as is remembered. */
  on(id: ItemID): Day | undefined {
    return this.days.get(id);
  }

  mark(id: ItemID, day: Day): void {
    this.days.delete(id);
    this.days.set(id, day);
  }

  /** What a query can leave out by itself: nothing yet. */
  unmet(_since: Day): ItemFilter {
    return {};
  }

  /** How many were met on or after a day. */
  since(day: Day): number {
    let n = 0;
    for (const d of this.days.values()) if (d >= day) n++;
    return n;
  }

  get size(): number {
    return this.days.size;
  }

  /** As kept: the latest first, the oldest let go. */
  kept(): RediscoverKept["met"] {
    const latest = [...this.days].sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
    const out = new Map<Day, ItemID[]>();
    for (const [id, day] of latest.slice(0, MET_KEPT)) out.set(day, [...(out.get(day) ?? []), id]);
    return [...out];
  }
}

export interface RediscoverSave {
  id: ItemID;
  /** The record; null while it is read. */
  item: Item | null;
  /** Where it is now: `trashed`, `hidden` or `deleted` when someone took it away meanwhile. */
  place: Place;
  /** When it was added and why it is here: "From June 2025, like the last one". Holds now. */
  line: string;
  /** The one the line speaks of, for the small picture beside it; null when it speaks of none. */
  from: ItemID | null;
  /** Its place among those shown, from 1. */
  number: number;
}

export interface RediscoverSnapshot {
  status: "loading" | "ready" | "error";
  error: unknown;
  /** The day of this set. */
  day: Day | null;
  /** Nothing is old enough yet: what the place says instead, else null. */
  young: string | null;
  /** How many this set holds ("1 of 7"). */
  of: number;
  /** Null while it is looked for, at the end, and in a young library. */
  current: RediscoverSave | null;
  /** The next ones, as far as they are known: load their pictures. */
  ahead: readonly ItemID[];
  canGoBack: boolean;
  /** Past the last one. */
  finished: boolean;
  /** Every one of the set that is still in the library, for the end. */
  shown: readonly ItemID[];
  /** "Seven from your library"; "" before the end. */
  endTitle: string;
  /** "Tomorrow there are seven others."; null when that would not be so. */
  endLine: string | null;
  /** How many another set today would hold ("Another Seven"); 0 for none. */
  another: number;
}

export interface RediscoverOptions {
  memory: RediscoverMemory;
  /** Now, the time zone and the locale. Default the system's. */
  now?: () => SearchClock;
  /** What the app calls an item, cleaned; "" for none. */
  nameOf?: (item: Item) => string;
  clock?: Clock;
}

const PICTURES = [...PICTURE_KINDS];
const WORDS = [...WORD_KINDS];

export class Rediscover {
  private kept: RediscoverKept;
  private met: Met;
  private readonly records = new Map<ItemID, Item | null>();
  /** The counts the day's set was made from. */
  private counts = { old: 0, pictures: 0, tomorrow: 0 };
  private ready: Day | null = null;
  private status: RediscoverSnapshot["status"] = "loading";
  private error: unknown = null;
  /** Nearly the same as one in the set, and the ones asked about: never beside it. */
  private readonly copies = new Set<ItemID>();
  private readonly copiesOf = new Set<ItemID>();
  /** A change made here that the core has not answered: what it says of these is old. */
  private readonly asked = new Set<ItemID>();
  /** The save that stood on the stage before the one there now. */
  private came: ItemID | null = null;
  /** Counts the sets begun, so work for an earlier one stops. */
  private run = 0;
  private building = false;
  private stale = false;
  private failures = 0;
  private cancelRetry: (() => void) | null = null;
  private entered = false;
  /** The person has just come back: nothing is before their eyes yet. */
  private arriving = false;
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
    this.met = new Met(this.kept.met);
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
    if (this.disposed) return;
    this.entered = true;
    if (this.kept.day === this.today() && this.kept.of > 0) {
      this.came = null;
      this.arriving = true;
      this.stale = true;
      this.emit();
      this.work();
    } else this.begin();
  }

  /**
   * The window is active again with the place still open: after midnight a set that was finished
   * makes way for the new day's. One half way stays until the person comes back to the place.
   */
  wake(): void {
    if (!this.entered || this.disposed) return;
    if (this.kept.day !== this.today() && (this.snap.finished || this.snap.young !== null)) {
      this.begin();
    } else this.emit();
  }

  /** "Another Seven": a further set on the same day. */
  another(): void {
    if (this.snap.another > 0) this.begin();
  }

  dispose(): void {
    this.disposed = true;
    this.run++;
    this.cancelRetry?.();
    this.off();
    this.listeners.clear();
  }

  // ------------------------------------------------------------------ steps

  next(): void {
    const { set, of } = this.kept;
    let to = this.kept.at + 1;
    while (set[to]?.gone) to++;
    // Not past what is known while more is on its way.
    if (to > set.length && set.length < of) return;
    this.go(to);
  }

  back(): void {
    let to = this.kept.at - 1;
    while (this.kept.set[to]?.gone) to--;
    if (to >= 0) this.go(to);
  }

  /** Trashes or hides the one on the stage and goes on at once; it returns if the core refuses. */
  async settle<T>(change: (id: ItemID) => Promise<T>): Promise<T | undefined> {
    const save = this.kept.set[this.kept.at];
    if (!save) return undefined;
    save.gone = true;
    this.asked.add(save.id);
    this.next();
    try {
      return await change(save.id);
    } catch (error) {
      delete save.gone;
      this.write();
      this.emit();
      throw error;
    } finally {
      this.asked.delete(save.id);
    }
  }

  /** Puts one back on the stage at once, then runs `change` (`undo` of what was done with it). */
  async undo<T>(id: ItemID, change: () => Promise<T>): Promise<T> {
    const at = this.kept.set.findIndex((s) => s.id === id);
    if (at >= 0) {
      delete this.kept.set[at]?.gone;
      this.go(at);
    }
    this.asked.add(id);
    try {
      return await change();
    } finally {
      this.asked.delete(id);
      this.stale = true;
      this.work();
    }
  }

  private go(at: number): void {
    this.came = this.kept.set[this.kept.at]?.id ?? this.came;
    this.kept.at = Math.min(at, this.kept.set.length);
    this.meet();
    this.write();
    this.emit();
    this.work();
  }

  /** The one on the stage is met now. */
  private meet(): void {
    const save = this.kept.set[this.kept.at];
    if (this.entered && save && !save.gone) this.met.mark(save.id, this.today());
  }

  // ------------------------------------------------------------------- a set

  private today(): Day {
    return today(this.now());
  }

  /** A new set, for today. */
  private begin(): void {
    this.run++;
    this.kept = { ...this.kept, day: this.today(), of: 0, at: 0, set: [] };
    this.copies.clear();
    this.copiesOf.clear();
    this.came = null;
    this.stale = false;
    this.status = "loading";
    this.emit();
    this.work();
  }

  private work(): void {
    if (this.building || this.disposed || this.cancelRetry || this.kept.day === "") return;
    this.building = true;
    void (async () => {
      try {
        for (;;) {
          const run = this.run;
          const more = await this.step(run);
          this.failures = 0;
          if (this.disposed) return;
          if (run !== this.run) continue;
          this.emit();
          if (!more) return;
        }
      } catch (error) {
        this.fail(error);
      } finally {
        this.building = false;
      }
    })();
  }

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

  /** One thing: what is kept is checked, or counted, or grows by one. False when nothing is left. */
  private async step(run: number): Promise<boolean> {
    const { kept } = this;
    if (this.stale) {
      this.stale = false;
      try {
        await this.check(run);
      } catch (error) {
        this.stale = true;
        throw error;
      }
      return true;
    }
    if (this.counts.old === 0 || kept.of === 0) {
      await this.count(run);
      if (run !== this.run) return true;
      if (kept.of === 0) return false;
    }
    if (kept.set.length >= kept.of) {
      this.settled();
      return false;
    }
    const save = await this.choose();
    if (run !== this.run) return true;
    // Something it follows from was taken away while the core answered: look again.
    if (this.stale) return true;
    if (!save) {
      kept.of = kept.set.length;
      this.settled();
      this.write();
      return false;
    }
    kept.set.push(save);
    this.settled();
    this.meet();
    this.write();
    return true;
  }

  private settled(): void {
    this.status = "ready";
    this.error = null;
  }

  /** How much is old today, and so how many the set holds. */
  private async count(run: number): Promise<void> {
    const until = oldUntil(this.kept.day);
    const count = async (filter: ItemFilter) =>
      (await this.library.client.call("items.query", { filter, limit: 1 })).total;
    const [old, pictures, tomorrow] = await Promise.all([
      count(this.before(until)),
      count({ ...this.before(until), kinds: PICTURES }),
      count(this.before(addDays(until, 1))),
    ]);
    let ready: Day | null = null;
    if (setSize(old) === 0) {
      const res = await this.library.client.call("items.query", {
        sort: "oldest",
        limit: SET_LEAST,
      });
      const id = res.rows[SET_LEAST - 1]?.[0];
      const third = id && (await recordsOf(this.library.client, [id])).get(id);
      if (third) ready = oldOn(this.dayOf(third));
    }
    if (run !== this.run) return;
    this.counts = { old, pictures, tomorrow };
    this.ready = ready;
    if (this.kept.of > 0) return;
    const size = setSize(old);
    // A further set on the same day holds only what was not met lately.
    this.kept.of = this.met.since(this.kept.day) > 0 ? Math.min(size, this.unmet(old)) : size;
    if (this.kept.of === 0) this.settled();
  }

  private before(until: Day): ItemFilter {
    return { scope: "library", ...spanBounds({ to: until }, this.now()) };
  }

  /**
   * The first day still "lately" for something met. Pictures and words (notes, links, files) come
   * round each in their own time: a set takes one word, unless there are too few pictures.
   */
  private lately(words: boolean): Day {
    const { old, pictures } = this.counts;
    const size = setSize(old);
    const filled = pictures >= size;
    const away = words
      ? awayDays(old - pictures, filled ? 1 : size)
      : awayDays(filled ? pictures : old, size);
    return addDays(this.kept.day, -away);
  }

  /** How many of `old` were not met lately; `ahead` days from now. Never too many. */
  private unmet(old: number, ahead = 0): number {
    return Math.max(0, old - this.met.since(addDays(this.lately(false), ahead)));
  }

  private dayOf(item: Item): Day {
    return today({ ...this.now(), now: new Date(item.addedAt) });
  }

  // -------------------------------------------------------------- the choice

  private async choose(): Promise<KeptSave | null> {
    const alive = this.kept.set.filter((s) => !s.gone);
    const items = alive.flatMap((s) => this.records.get(s.id) ?? []);
    const pictures = items.filter(isPicture);
    const last = items.at(-1);
    if (!last) return (await this.first()) ?? this.longest();
    const words = items.length - pictures.length;
    // One note, link or file; more only where there are too few pictures to fill the set.
    const room = Math.max(1, this.kept.of - this.counts.pictures);
    if (words < room && (items.length >= WORDS_FROM || pictures.length === 0)) {
      if (isPicture(last) || pictures.length === 0) {
        const near = await this.sameWeek(last);
        if (near) return near;
      }
    }
    const picture = pictures.at(-1);
    // A set begun before the app was closed: what is nearly the same as its first ones.
    for (const id of [alive[0] && why(alive[0]), ...pictures.slice(0, -1).map((p) => p.id)]) {
      if (!id || this.copiesOf.has(id)) continue;
      const look = await lookOf(this.library.client, id, { kinds: PICTURES }, COPIES);
      if (look.state === "ready") this.noteCopies(look.near);
      this.copiesOf.add(id);
    }
    if (picture) {
      const next = await this.alike(picture, pictures);
      if (next) return { id: next, why: { by: "look", to: picture.id } };
    }
    return this.longest();
  }

  /** The first: like the newest picture that has not started a set; else added on this date. */
  private async first(): Promise<KeptSave | null> {
    const { client } = this.library;
    const { day } = this.kept;
    const fresh = await client.call("items.query", {
      filter: {
        scope: "library",
        kinds: PICTURES,
        ...spanBounds({ from: addDays(day, -NEW_DAYS) }, this.now()),
      },
      sort: "newest",
      limit: STARTS_KEPT * 2,
    });
    const starts = fresh.rows.map((r) => r[0]).filter((id) => !this.kept.starts.includes(id));
    const items = starts.length > 0 ? await recordsOf(client, starts) : new Map<ItemID, Item>();
    // The newest three that are read: one with nothing like it among the old ones gives its turn.
    for (const start of starts
      .flatMap((id) => items.get(id) ?? [])
      .filter(isRead)
      .slice(0, 3)) {
      this.records.set(start.id, start);
      this.kept.starts = [start.id, ...this.kept.starts].slice(0, STARTS_KEPT);
      const next = await this.alike(start, []);
      if (next) return { id: next, why: { by: "new", to: start.id } };
    }
    const oldest = (await client.call("items.query", { sort: "oldest", limit: 1 })).rows[0]?.[0];
    const since = oldest && (await recordsOf(client, [oldest])).get(oldest);
    if (!since) return null;
    const kinds = this.counts.pictures > 0 ? PICTURES : WORDS;
    for (const { day: then, years } of sameDateBefore(day, this.dayOf(since))) {
      const res = await client.call("items.query", {
        filter: { scope: "library", kinds, ...spanBounds({ from: then, to: then }, this.now()) },
        limit: this.met.size + 1,
      });
      const found = await this.take(
        res.rows.map((r) => r[0]),
        kinds === WORDS,
      );
      if (found) return { id: found, why: { by: "date", years } };
    }
    return null;
  }

  private noteCopies(near: readonly Near[]): void {
    for (const n of near) if (n.distance < COPY_WITHIN) this.copies.add(n.id);
  }

  /** The next picture after one, by `follow`; null when nothing old is like it. */
  private async alike(after: Item, shown: readonly Item[]): Promise<ItemID | null> {
    const filter = {
      ...this.before(oldUntil(this.kept.day)),
      ...this.met.unmet(this.lately(false)),
      kinds: PICTURES,
    };
    const look = await lookOf(this.library.client, after.id, filter, NEAREST);
    this.copiesOf.add(after.id);
    if (look.state !== "ready") return null;
    this.noteCopies(look.near);
    const before = {
      added: shown.length === 0 ? null : this.dayOf(after),
      collections: shown.map((i) => i.collectionIds).reverse(),
      not: (id: ItemID) => this.left(id, false),
    };
    const open = look.near.filter((n) => !this.left(n.id, false));
    const parts = chunk(open, RECORDS);
    const candidates: Candidate[] = [];
    const read = new Map<ItemID, Item>();
    for (const [i, part] of parts.entries()) {
      const items = await recordsOf(
        this.library.client,
        part.map((n) => n.id),
      );
      for (const n of part) {
        const item = items.get(n.id);
        if (!item || !isStill(item)) continue;
        read.set(item.id, item);
        candidates.push({ ...n, added: this.dayOf(item), collectionIds: item.collectionIds });
      }
      const next = follow(candidates, before, i < parts.length - 1);
      if (next === "more") continue;
      const found = next && read.get(next.id);
      if (!found) return null;
      this.records.set(found.id, found);
      return found.id;
    }
    return null;
  }

  /** A note, link or file added in the same calendar week, the nearest in time. */
  private async sameWeek(last: Item): Promise<KeptSave | null> {
    const added = this.dayOf(last);
    const week = weekOf(added, this.now());
    const until = oldUntil(this.kept.day);
    let to = until;
    if (week.to < until) to = week.to;
    if (to < week.from) return null;
    const res = await this.library.client.call("items.query", {
      filter: {
        scope: "library",
        kinds: WORDS,
        ...spanBounds({ from: week.from, to }, this.now()),
      },
      limit: this.met.size + RECORDS,
    });
    const open = res.rows
      .map((r) => r[0])
      .filter((id) => !this.left(id, true))
      .slice(0, RECORDS);
    if (open.length === 0) return null;
    const at = Date.parse(last.addedAt);
    const near = [...(await recordsOf(this.library.client, open)).values()]
      .filter(isStill)
      .sort(
        (a, b) => Math.abs(Date.parse(a.addedAt) - at) - Math.abs(Date.parse(b.addedAt) - at),
      )[0];
    if (!near) return null;
    this.records.set(near.id, near);
    return { id: near.id, why: { by: "week", to: last.id } };
  }

  /** The one not met for longest: the oldest never met, else the one met longest ago. */
  private async longest(): Promise<KeptSave | null> {
    const left = this.kept.set.length + this.met.size + this.copies.size;
    const pictures = this.kept.set.filter((s) => {
      const item = this.records.get(s.id);
      return !s.gone && item != null && isPicture(item);
    }).length;
    const order = pictures < this.counts.pictures ? [PICTURES, WORDS] : [WORDS, PICTURES];
    const met: ItemID[] = [];
    for (const kinds of order) {
      const res = await this.library.client.call("items.query", {
        filter: { ...this.before(oldUntil(this.kept.day)), kinds },
        sort: "oldest",
        limit: Math.min(5000, left + 1),
      });
      const rows = res.rows.map((r) => r[0]);
      const found = await this.take(rows, kinds === WORDS);
      if (found) return { id: found, why: null };
      met.push(...rows.filter((id) => !this.kept.set.some((s) => s.id === id)));
    }
    met.sort((a, b) => ((this.met.on(a) ?? "") < (this.met.on(b) ?? "") ? -1 : 1));
    const [again] = met;
    if (!again) return null;
    const item = (await recordsOf(this.library.client, [again])).get(again);
    if (!item) return null;
    this.records.set(again, item);
    return { id: again, why: null };
  }

  /** The first of these that is free, its record read. */
  private async take(rows: readonly ItemID[], words: boolean): Promise<ItemID | null> {
    const id = rows.find((r) => !this.left(r, words));
    if (id === undefined) return null;
    const item = (await recordsOf(this.library.client, [id])).get(id);
    if (!item || !isStill(item)) return null;
    this.records.set(id, item);
    return id;
  }

  /** Never this one: in the set, nearly the same as one in it, or met lately. */
  private left(id: ItemID, words: boolean): boolean {
    if (this.copies.has(id) || this.kept.set.some((s) => s.id === id)) return true;
    const met = this.met.on(id);
    return met !== undefined && met >= this.lately(words);
  }

  // ---------------------------------------------------------------- changes

  private onChange(change: ItemChange): void {
    if (this.kept.day === "" || !this.entered) return;
    const named = new Set(change.itemIds);
    const ours = this.kept.set.some(
      (s) => named.has(s.id) || (why(s) && named.has(why(s) as ItemID)),
    );
    if (!change.truncated && !ours) return;
    if (change.truncated) {
      this.cancelRetry?.();
      this.cancelRetry = null;
    }
    this.stale = true;
    this.work();
  }

  /** Reads the set's records again: what is gone leaves it, and what followed it is chosen anew. */
  private async check(run: number): Promise<void> {
    const { set } = this.kept;
    const wanted = new Set(set.flatMap((s) => [s.id, why(s) ?? s.id]));
    const items = wanted.size > 0 ? await recordsOf(this.library.client, [...wanted]) : new Map();
    if (run !== this.run) return;
    for (const id of wanted) this.records.set(id, items.get(id) ?? null);
    const seen = this.arriving ? this.kept.at - 1 : this.kept.at;
    this.arriving = false;
    for (const [i, save] of set.entries()) {
      if (this.asked.has(save.id)) continue;
      const item = items.get(save.id);
      if (item && isStill(item)) {
        delete save.gone;
        continue;
      }
      if (i > seen) {
        // Not before their eyes yet: it and all that follow from it are chosen again.
        set.length = i;
        break;
      }
      // On the stage it stays, with its place said; the person moves on.
      if (i < this.kept.at) save.gone = true;
    }
    this.write();
    this.settled();
  }

  private write(): void {
    this.kept.met = this.met.kept();
    this.memory.write(structuredClone(this.kept));
  }

  // --------------------------------------------------------------- snapshot

  private emit(): void {
    if (this.disposed) return;
    this.snap = this.build();
    for (const l of [...this.listeners]) l();
  }

  private build(): RediscoverSnapshot {
    const { set, at, of, day } = this.kept;
    const open = this.entered && this.status === "ready";
    const save = this.entered ? set[at] : undefined;
    const alive = set.filter((s) => !s.gone);
    const finished = open && of > 0 && at >= set.length && set.length >= of;
    const { old, tomorrow } = this.counts;
    const next = setSize(tomorrow);
    const others = this.unmet(tomorrow, 1) >= next ? next : 0;
    const again = this.unmet(old);
    return {
      status: this.status,
      error: this.error,
      day: day || null,
      young: open && of === 0 ? youngLine(this.ready, this.now()) : null,
      of: of - (set.length - alive.length),
      current: save ? this.save(save, at) : null,
      ahead: set.slice(at + 1).flatMap((s) => (s.gone ? [] : [s.id])),
      canGoBack: set.slice(0, at).some((s) => !s.gone),
      finished,
      shown: alive.map((s) => s.id),
      endTitle: finished ? `${countWord(alive.length)} from your library` : "",
      endLine: finished ? tomorrowLine(others) : null,
      another: finished && again >= SET_LEAST ? Math.min(setSize(old), again) : 0,
    };
  }

  private save(save: KeptSave, at: number): RediscoverSave {
    const item = this.records.get(save.id) ?? null;
    const clock = this.now();
    const followed = this.followed(save, at);
    const start = save.why?.by === "new" ? this.records.get(save.why.to) : undefined;
    const from = start && isStill(start) ? start.id : followed ? why(save) : null;
    const line = item
      ? lineOf(
          {
            added: this.dayOf(item),
            why: save.why,
            followed,
            start:
              start && isStill(start)
                ? { name: this.nameOf(start), kind: start.kind, added: this.dayOf(start) }
                : null,
            today: today(clock),
          },
          clock,
        )
      : "";
    return {
      id: save.id,
      item,
      place: this.records.has(save.id) ? placeOf(item ?? undefined) : "inbox",
      line,
      from,
      number: this.kept.set.slice(0, at).filter((s) => !s.gone).length + 1,
    };
  }

  /** What a save follows, if it can still be said of it. */
  private followed(save: KeptSave, at: number): Followed | null {
    const to = why(save);
    if (to === null || save.why?.by === "new") return null;
    const { set } = this.kept;
    const prev = set[at - 1];
    // One taken away while on the stage was still the last one the person saw.
    const there = (s: KeptSave | undefined) => s !== undefined && (!s.gone || s.id === this.came);
    if (!prev || !there(prev)) return null;
    if (prev.id === to) return { place: "last" };
    const between: ItemKind | undefined = this.records.get(prev.id)?.kind;
    if (set[at - 2]?.id === to && there(set[at - 2]) && between) {
      return { place: "beforeWords", words: between };
    }
    return null;
  }
}

/** The item a save follows, or null. */
const why = (save: KeptSave): ItemID | null =>
  save.why && save.why.by !== "date" ? save.why.to : null;
/** Still in the library: not trashed, hidden or deleted. */
const isStill = (item: Item): boolean => ["inbox", "filed"].includes(placeOf(item));
const isRead = (item: Item): boolean => item.analysis === "done";
