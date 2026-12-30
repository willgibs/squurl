// Rediscover's rule: how many old saves a day holds, which one follows another, and the line that
// says why each is there. Pure: candidates and dates go in. rediscover.ts asks the core for them.
import { dateLocale } from "@squurl/api/date-locale";
import type { CollectionID, ItemID, ItemKind } from "@squurl/api/types";
import { firstWeekday, monthTitle } from "./calendar.ts";
import { addDays, type Day, dayOf, dayParts, type SearchClock, today } from "./days.ts";

/** A save is old once it was added more than this many days ago. */
export const OLD_DAYS = 30;
/** A set may start from a picture added in this many days. */
export const NEW_DAYS = 14;
/**
 * The farthest apart (`items.similar`'s distance) two pictures may be for a line to say "like the
 * last one". On the sample pictures a sixth of all pairs are within it, and all but 4 of 177 have
 * one that near; scripts/choosing.ts says it for another set.
 */
export const ALIKE_WITHIN = 0.4;
/** Two pictures nearer than this are nearly the same one: they never share a set. */
export const COPY_WITHIN = 0.13;
/** A picture and the one before it were added at least this many days apart, when that can be. */
export const APART_DAYS = 21;
/** No third in a row from one collection. */
export const RUN_MOST = 2;
/** Nothing met in this many days, or in fewer when the library is too small for that. */
export const MET_DAYS = 60;
export const SET_MOST = 7;
export const SET_LEAST = 3;
/** The first place in a set (from 0) where the one note, link or file may stand. */
export const WORDS_FROM = 2;

/** How many a day holds: a seventh of the old ones, 3 to 7; none when there are under 3. */
export function setSize(old: number): number {
  if (old < SET_LEAST) return 0;
  return Math.min(SET_MOST, Math.max(SET_LEAST, Math.round(old / 7)));
}

/**
 * How many days a save stays away once met. At most two months; in a small library as many as
 * leave a whole set of others for the next day, so 20 old saves come round in about a week.
 */
export function awayDays(old: number, size: number): number {
  if (size === 0) return 0;
  return Math.min(MET_DAYS, Math.max(0, Math.floor(old / size) - 1));
}

/** The last day an old save was added on, seen from `day`. */
export const oldUntil = (day: Day): Day => addDays(day, -OLD_DAYS - 1);
/** The day a save added on `added` becomes old. */
export const oldOn = (added: Day): Day => addDays(added, OLD_DAYS + 1);

const dayNumber = (day: Day): number => Date.UTC(...dayParts(day)) / 86_400_000;
export const daysBetween = (a: Day, b: Day): number => Math.round(dayNumber(b) - dayNumber(a));

/** The same date in each earlier year back to `oldest`, the latest first (29 February only in leap years). */
export function sameDateBefore(day: Day, oldest: Day): { day: Day; years: number }[] {
  const [y, m, d] = dayParts(day);
  const out: { day: Day; years: number }[] = [];
  for (let years = 1; y - years >= dayParts(oldest)[0]; years++) {
    const then = dayOf(y - years, m, d);
    if (dayParts(then)[1] === m) out.push({ day: then, years });
  }
  return out;
}

/** The calendar week around a day, by the locale's first weekday. */
export function weekOf(day: Day, clock: SearchClock): { from: Day; to: Day } {
  const weekday = new Date(Date.UTC(...dayParts(day))).getUTCDay();
  const from = addDays(day, -((weekday - firstWeekday(clock) + 7) % 7));
  return { from, to: addDays(from, 6) };
}

export interface Candidate {
  id: ItemID;
  distance: number;
  added: Day;
  collectionIds: readonly CollectionID[];
}

/** What a set already holds, as the next choice needs it. */
export interface Before {
  /** The day the picture before was added; null for the first of a set, which follows a new one. */
  added: Day | null;
  /** The collections of the pictures shown last, the latest first. */
  collections: readonly (readonly CollectionID[])[];
}

/** The collections a next one must keep out of: the last `RUN_MOST` were all in them. */
function fullRuns(before: Before): ReadonlySet<CollectionID> {
  const last = before.collections.slice(0, RUN_MOST);
  if (last.length < RUN_MOST) return new Set();
  return new Set(last[0]?.filter((id) => last.every((ids) => ids.includes(id))));
}

/**
 * The next picture: the nearest that keeps every rule. When none does, the time between the two
 * goes first (a library imported in one day has only one day), then the run of a collection;
 * never likeness, never a near-copy. Null when nothing is alike: the chain breaks there, and no
 * line claims otherwise. `candidates` come nearest first.
 */
export function follow(candidates: readonly Candidate[], before: Before): Candidate | null {
  const runs = fullRuns(before);
  let samePart: Candidate | undefined;
  let sameRun: Candidate | undefined;
  for (const c of candidates) {
    if (c.distance < COPY_WITHIN || c.distance > ALIKE_WITHIN) continue;
    const run = c.collectionIds.some((id) => runs.has(id));
    const apart =
      before.added === null || Math.abs(daysBetween(before.added, c.added)) >= APART_DAYS;
    if (!run && apart) return c;
    if (!run) samePart ??= c;
    else sameRun ??= c;
  }
  return samePart ?? sameRun ?? null;
}

// --------------------------------------------------------------------- the line

/** Why a save is in the set. Each names what it follows, so the line can be checked when said. */
export type Why =
  /** Like a picture added lately, the first of a set. */
  | { by: "new"; to: ItemID }
  /** Like the picture before it. */
  | { by: "look"; to: ItemID }
  /** Added in the same calendar week as the one before it. */
  | { by: "week"; to: ItemID }
  /** Added on this date, this many years ago. */
  | { by: "date"; years: number };

/** The one a save follows, as the line needs it. */
export interface Followed {
  /**
   * `last`: it stood right before this one. `beforeWords`: the note, link or file between them
   * did (`words` is its kind).
   */
  place: "last" | "beforeWords";
  words?: ItemKind;
}

export interface LineFacts {
  /** The day the save was added. */
  added: Day;
  why: Why | null;
  /** Null when what it followed is gone, or no longer right before it. */
  followed: Followed | null;
  /** For `new`: the new picture's name (cleaned by the caller, "" for none), kind and day. */
  start?: { name: string; kind: ItemKind; added: Day } | null;
  /** Today, which may be later than the day the set was made for. */
  today: Day;
}

const NOUNS: Record<ItemKind, string> = {
  image: "picture",
  gif: "GIF",
  video: "video",
  url: "link",
  post: "post",
  note: "note",
  file: "file",
};

/** "today", "yesterday" or "5 days ago". */
export function ago(day: Day, today: Day): string {
  const n = daysBetween(day, today);
  if (n <= 0) return "today";
  return n === 1 ? "yesterday" : `${n} days ago`;
}

/**
 * The line of a day's first save, which names the new picture it is like: that name is the one part
 * a tight place may shorten, or leave out (`without`).
 */
export interface NamedLine {
  before: string;
  name: string;
  after: string;
  without: string;
}

export function namedLine(facts: LineFacts, clock: SearchClock): NamedLine | null {
  const { why, start } = facts;
  if (why?.by !== "new" || !start) return null;
  const before = `${fromMonth(facts.added, clock)}, like `;
  const added = `added ${ago(start.added, facts.today)}`;
  const without = `${before}a ${NOUNS[start.kind]} ${added}`;
  return { before, name: start.name, after: `, ${added}`, without };
}

const fromMonth = (day: Day, clock: SearchClock): string => {
  const [year, month] = dayParts(day);
  return `From ${monthTitle(year, month, clock)}`;
};

/** The line under a save: when it was added and why it is here. It claims only what holds now. */
export function lineOf(facts: LineFacts, clock: SearchClock): string {
  const { why, followed } = facts;
  if (why?.by === "date") {
    const [y, m, d] = dayParts(facts.today);
    if (dayOf(y - why.years, m, d) === facts.added) {
      return why.years === 1 ? "Added a year ago today" : `Added ${why.years} years ago today`;
    }
  }
  const from = fromMonth(facts.added, clock);
  if (why?.by === "week" && followed?.place === "last")
    return `${from}, the same week as the last one`;
  if (why?.by === "look" && followed) {
    if (followed.place === "last") return `${from}, like the last one`;
    return `${from}, like the one before the ${NOUNS[followed.words ?? "note"]}`;
  }
  const named = namedLine(facts, clock);
  if (named) return named.name ? `${named.before}${named.name}${named.after}` : named.without;
  return from;
}

const COUNTS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven"];
/** "Seven", for "Another Seven". */
export const countWord = (n: number): string => COUNTS[n] ?? String(n);

/** What the end says of a set, given how many of it are still in the library. */
export const endTitle = (n: number): string =>
  n === 0 ? "Nothing is left of this set" : `${countWord(n)} from your library`;

/** What stands under the end, given how many tomorrow holds that are not met lately. */
export function tomorrowLine(others: number): string | null {
  if (others < SET_LEAST) return null;
  return `Tomorrow there are ${countWord(others).toLowerCase()} others.`;
}

/** What a library too young says: the first day there is a set, or null when nothing can say. */
export function youngLine(ready: Day | null, clock: SearchClock): string {
  const rule = "Items come back here a month after they were added.";
  if (ready === null) return rule;
  const year = dayParts(ready)[0] === dayParts(today(clock))[0] ? undefined : "numeric";
  const on = new Intl.DateTimeFormat(clock.locale ?? dateLocale(), {
    month: "long",
    day: "numeric",
    year,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(...dayParts(ready))));
  return `${rule} The first are ready on ${on}.`;
}
