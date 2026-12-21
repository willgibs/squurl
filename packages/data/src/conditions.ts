// A search is words plus conditions (round 11, board 3, A). This module reads the typed forms
// (`tag:`, `in:`, `kind:`, `added:`, `color:`, `untagged`), keeps the list of conditions and makes the
// core's filter from it. Plain functions, no page and no React: the search capsule and the
// command palette use the same ones. The core never sees a typed form, only the filter.
import type {
  BatchID,
  CollectionID,
  ItemFilter,
  ItemID,
  ItemKind,
  RGB24,
  TagID,
} from "@squurl/api/types";

export const DATE_RANGES = ["today", "last7", "last30", "thisYear", "beforeThisYear"] as const;
/** A range is kept as its name and worked out again each time the query runs. */
export type DateRange = (typeof DATE_RANGES)[number];
export const DATE_LABELS: Record<DateRange, string> = {
  today: "Today",
  last7: "Last 7 days",
  last30: "Last 30 days",
  thisYear: "This year",
  beforeThisYear: "Before this year",
};

/** A local calendar day as kept: "YYYY-MM-DD". */
export type Day = string;
/** Chosen dates (round 13): local days, To included; either end may be left open. */
export interface DateSpan {
  from?: Day;
  to?: Day;
}

export type Condition =
  | { type: "tag"; id: TagID }
  | { type: "collection"; id: CollectionID }
  | { type: "kinds"; kinds: ItemKind[] }
  | { type: "added"; range: DateRange }
  | ({ type: "added" } & DateSpan)
  | { type: "untagged" }
  /** A color (round 14, R14-1 A): pictures that hold it, the nearest first. One at a time. */
  | { type: "color"; color: RGB24 }
  /** More like this (round 14, R14-1 A): the pictures nearest to one, never typed. */
  | { type: "like"; id: ItemID }
  /**
   * "Show Only These" (round 14, R14-1 A): what one session of an app added or changed, by the
   * contract's `batchId`. Never typed, never kept; `clientName` is untrusted, `items` and `at`
   * (the store's clock) are the collection line's count and time, for the tooltip.
   */
  | { type: "batch"; batchId: BatchID; clientName: string; items: number; at: number };
export type ConditionType = Condition["type"];

/** What a recent search keeps: the words and the conditions, by id. */
export interface Search {
  words: string;
  conditions: Condition[];
}

/** The typed forms, in the order the footer and the buttons show them. */
export const FORMS = ["tag", "in", "kind", "added", "color", "untagged"] as const;
export type Form = (typeof FORMS)[number];
export const FORM_TEXT: Record<Form, string> = {
  tag: "tag:",
  in: "in:",
  kind: "kind:",
  added: "added:",
  color: "color:",
  untagged: "untagged",
};
/** The word for each condition: the buttons of an empty search and the start of a chip's name. */
export const FORM_LABELS: Record<Form, string> = {
  tag: "Tag",
  in: "Collection",
  kind: "Kind",
  added: "Added",
  color: "Color",
  untagged: "Untagged",
};
const FORM_OF: Record<Exclude<ConditionType, "like" | "batch">, Form> = {
  tag: "tag",
  collection: "in",
  kinds: "kind",
  added: "added",
  color: "color",
  untagged: "untagged",
};

/** A typed form being written at the end of the words: where it starts and what follows it. */
export interface Typed {
  form: Form;
  value: string;
  start: number;
}

/**
 * The typed form at the end of the words, or null. A form counts only at the start of a word
 * (`retag:x` is words), and the last one wins; its value runs to the end, spaces included, so a
 * name of two words can be typed. `untagged` is a form only as the whole last word.
 */
export function typedForm(words: string): Typed | null {
  const lower = words.toLowerCase();
  for (let i = lower.length - 1; i >= 0; i--) {
    if (i > 0 && !/\s/.test(lower[i - 1] as string)) continue;
    for (const form of FORMS) {
      const text = FORM_TEXT[form];
      if (!lower.startsWith(text, i)) continue;
      const value = words.slice(i + text.length);
      if (form === "untagged" && value !== "") continue;
      return { form, value, start: i };
    }
  }
  return null;
}

/** One name the person can choose: tags and collections with their counts. */
export interface Named<I extends string> {
  id: I;
  /** Already cleaned for display, as the selection bar cleans a tag's name. */
  name: string;
  count?: number;
}
export interface Catalog {
  tags: readonly Named<TagID>[];
  collections: readonly Named<CollectionID>[];
  kinds: readonly Named<ItemKind>[];
}
export interface Choice {
  condition: Condition;
  name: string;
  count?: number;
}

const MAX_CHOICES = 8;

/** The values a typed form offers, matched on the shown name; empty means it stays words. */
export function choices(typed: Typed, catalog: Catalog): Choice[] {
  const t = typed.value.trim().toLowerCase();
  const hit = (name: string) => !t || name.toLowerCase().includes(t);
  const named = <I extends string>(list: readonly Named<I>[], make: (id: I) => Condition) =>
    list
      .filter((n) => hit(n.name))
      .slice(0, MAX_CHOICES)
      .map((n) => ({
        condition: make(n.id),
        name: n.name,
        ...(n.count === undefined ? {} : { count: n.count }),
      }));
  switch (typed.form) {
    case "tag":
      return named(catalog.tags, (id) => ({ type: "tag", id }));
    case "in":
      return named(catalog.collections, (id) => ({ type: "collection", id }));
    case "kind":
      return named(catalog.kinds, (id) => ({ type: "kinds", kinds: [id] }));
    case "added":
      return DATE_RANGES.filter((r) => hit(DATE_LABELS[r])).map((range) => ({
        condition: { type: "added", range },
        name: DATE_LABELS[range],
      }));
    case "color": {
      const color = parseHex(t);
      if (color !== null) return [{ condition: { type: "color", color }, name: colorHex(color) }];
      // A color word, or the start of one: "gr" offers Green, Grey and Gray.
      return t
        ? COLOR_WORDS.filter(([word]) => word.startsWith(t))
            .slice(0, MAX_CHOICES)
            .map(([word, color]) => ({
              condition: { type: "color", color },
              name: word.charAt(0).toUpperCase() + word.slice(1),
            }))
        : [];
    }
    case "untagged":
      return [{ condition: { type: "untagged" }, name: FORM_LABELS.untagged }];
  }
}

/**
 * The color words a person types after `color:`, the common ones first (the order "b" offers
 * them in), each with the color the search sends for it: the core takes a color, never a word,
 * and finds the pictures holding one near it (`colorMatchDistance`), so each is a middle shade of
 * its word rather than the purest one.
 */
export const COLOR_WORDS: readonly (readonly [word: string, color: RGB24])[] = [
  ["red", 0xd32f2f],
  ["orange", 0xf28c28],
  ["yellow", 0xf2c230],
  ["green", 0x43a047],
  ["blue", 0x1e6fd9],
  ["purple", 0x7e3fa6],
  ["pink", 0xf08cb0],
  ["brown", 0x87573a],
  ["black", 0x141414],
  ["white", 0xf5f5f5],
  ["grey", 0x8a8a8a],
  ["gray", 0x8a8a8a],
  ["teal", 0x128c84],
  ["cyan", 0x22b8cf],
  ["navy", 0x1c2e5c],
  ["beige", 0xe3d5b8],
  ["cream", 0xf4ecd6],
  ["tan", 0xc9a47a],
  ["gold", 0xd4a72c],
  ["magenta", 0xc2268f],
  ["violet", 0x8a5cd6],
  ["lavender", 0xb8a6e0],
  ["indigo", 0x3f3fa8],
  ["turquoise", 0x2ec4b6],
  ["mint", 0x9ed9bf],
  ["lime", 0xa6d63a],
  ["olive", 0x7f7f2a],
  ["maroon", 0x7a1f2b],
  ["coral", 0xf2766b],
  ["salmon", 0xf59a85],
  ["peach", 0xf7c2a0],
  ["silver", 0xc0c0c0],
];

function parseHex(text: string): RGB24 | null {
  const t = text.trim();
  return /^#?[0-9a-f]{6}$/i.test(t) ? Number.parseInt(t.replace("#", ""), 16) : null;
}

/**
 * Six hex digits, either case, with or without "#", or a color word (`COLOR_WORDS`, either
 * case), as a color; anything else is null.
 */
export function parseColor(text: string): RGB24 | null {
  const word = text.trim().toLowerCase();
  return parseHex(text) ?? COLOR_WORDS.find(([w]) => w === word)?.[1] ?? null;
}

/**
 * The value of a typed `color:` that can be read neither as a color, nor as the start of one
 * (hex digits or a word), so it stays words and finds nothing: the empty result says what works.
 * Null when the words end in no such value.
 */
export function unreadColor(words: string, catalog: Catalog): string | null {
  const typed = typedForm(words);
  if (typed?.form !== "color" || typed.value.trim() === "") return null;
  return choices(typed, catalog).length > 0 || colorBegun(typed) ? null : typed.value.trim();
}

/** A color as its chip and the palette caption show it: six upper-case hex digits, no "#". */
export function colorHex(color: RGB24): string {
  return (Math.trunc(color) & 0xffffff).toString(16).padStart(6, "0").toUpperCase();
}

/**
 * A typed `color:` still on its way to six hex digits (nothing yet, or a beginning of them): the
 * list offers "Choose a Color…", last, and the form is not searched as words.
 */
export function colorBegun(typed: Typed): boolean {
  return typed.form === "color" && /^#?[0-9a-f]{0,6}$/i.test(typed.value.trim());
}

/**
 * The words the core searches for: without a typed form still being written, so the grid stays
 * as it was while a value is chosen. A form that matches nothing is words and is searched.
 */
export function searchWords(words: string, catalog: Catalog): string {
  const typed = typedForm(words);
  return typed && (choices(typed, catalog).length > 0 || colorBegun(typed))
    ? words.slice(0, typed.start)
    : words;
}

/** The words with the typed form's value completed to a name (Tab). */
export function complete(words: string, typed: Typed, name: string): string {
  return typed.form === "untagged"
    ? words
    : `${words.slice(0, typed.start)}${FORM_TEXT[typed.form]}${name}`;
}

/** The search after a choice (Return): the typed form leaves the words and becomes a condition. */
export function choose(search: Search, typed: Typed, condition: Condition): Search {
  return {
    words: search.words.slice(0, typed.start).trimEnd(),
    conditions: addCondition(search.conditions, condition),
  };
}

/** Each type's place in a row of chips; a type with no place does not compile. */
const PLACE: Record<ConditionType, number> = {
  like: 0,
  tag: 1,
  collection: 2,
  batch: 3,
  kinds: 4,
  added: 5,
  color: 6,
  untagged: 7,
};

/** The conditions in the order their chips are drawn; those of one type keep theirs. */
export function sortConditions(list: readonly Condition[]): Condition[] {
  return [...list].sort((a, b) => PLACE[a.type] - PLACE[b.type]);
}

/**
 * The conditions with one more, each kind of condition in its place: a tag or a collection once
 * each, kinds joined into the one kinds condition, one date range, one color and one "Like" (the
 * newest replaces it).
 */
export function addCondition(list: readonly Condition[], c: Condition): Condition[] {
  let out: Condition[];
  if (c.type === "kinds") {
    const old = list.find((x) => x.type === "kinds");
    const kinds = [...(old?.type === "kinds" ? old.kinds : [])];
    for (const k of c.kinds) if (!kinds.includes(k)) kinds.push(k);
    out = [...list.filter((x) => x.type !== "kinds"), { type: "kinds", kinds }];
  } else if (["added", "untagged", "like", "color", "batch"].includes(c.type)) {
    out = [...list.filter((x) => x.type !== c.type), c];
  } else if (list.some((x) => sameCondition(x, c))) return [...list];
  else out = [...list, c];
  return sortConditions(out);
}

export function removeCondition(list: readonly Condition[], c: Condition): Condition[] {
  return list.filter((x) => !sameCondition(x, c));
}

export function sameCondition(a: Condition, b: Condition): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case "tag":
    case "collection":
    case "like":
      return a.id === (b as typeof a).id;
    case "kinds": {
      const k = (b as typeof a).kinds;
      return a.kinds.length === k.length && a.kinds.every((x, i) => x === k[i]);
    }
    case "added": {
      const x = a as AddedFields;
      const y = b as AddedFields;
      return x.range === y.range && x.from === y.from && x.to === y.to;
    }
    case "color":
      return a.color === (b as typeof a).color;
    case "batch":
      return a.batchId === (b as typeof a).batchId;
    case "untagged":
      return true;
  }
}

type AddedFields = { range?: DateRange } & DateSpan;
/** The chosen dates of a date condition, or null for a preset or another condition. */
export function spanOf(c: Condition): DateSpan | null {
  return c.type === "added" && !("range" in c) ? c : null;
}

export function sameSearch(a: Search, b: Search): boolean {
  return (
    a.words.trim() === b.words.trim() &&
    a.conditions.length === b.conditions.length &&
    a.conditions.every((c, i) => sameCondition(c, b.conditions[i] as Condition))
  );
}

/** A condition's shown name, or null when its tag or collection no longer exists. */
export function conditionName(
  c: Condition,
  catalog: Catalog,
  clock: SearchClock = { now: new Date() },
): string | null {
  switch (c.type) {
    case "tag":
      return catalog.tags.find((t) => t.id === c.id)?.name ?? null;
    case "collection":
      return catalog.collections.find((t) => t.id === c.id)?.name ?? null;
    case "kinds":
      return c.kinds.map((k) => catalog.kinds.find((n) => n.id === k)?.name ?? k).join(", ");
    case "added":
      return "range" in c ? DATE_LABELS[c.range] : spanWords(c, clock);
    case "color":
      return colorHex(c.color);
    case "untagged":
      return FORM_LABELS.untagged;
    case "like":
      return LIKE_UNTITLED;
    case "batch":
      return c.clientName;
  }
}

/** The "Like" chip's name for a picture with no title (the capsule names it by its title). */
export const LIKE_UNTITLED = "this picture";

/** What a screen reader says for a chip's remove control: "Tag: poster. Remove". */
export function removeLabel(c: Condition, name: string): string {
  if (c.type === "untagged") return `${FORM_LABELS.untagged}. Remove`;
  if (c.type === "like") return `${name}. Remove`;
  if (c.type === "batch") return `From: ${name}. Remove`;
  return `${FORM_LABELS[FORM_OF[c.type]]}: ${name}. Remove`;
}

/** The picture a "Like" condition stands for, or null when the conditions have none. */
export function likeOf(list: readonly Condition[]): ItemID | null {
  const c = list.find((x) => x.type === "like");
  return c?.type === "like" ? c.id : null;
}

/** The clock a query is worked out by: now, the person's time zone and locale (the system's). */
export interface SearchClock {
  now: Date;
  timeZone?: string;
  locale?: string;
}

/** The wall clock at an instant in the time zone, as if it were UTC, to the second. */
function wallClock(t: number, timeZone: string | undefined): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(t));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = new Date(0);
  wall.setUTCFullYear(n("year"), n("month") - 1, n("day"));
  wall.setUTCHours(n("hour"), n("minute"), n("second"));
  return wall.getTime();
}

const HOUR = 3_600_000;
const utcDay = (y: number, m: number, d: number): Date => {
  const t = new Date(0);
  t.setUTCFullYear(y, m, d);
  return t;
};
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const dayOfDate = (t: Date): Day =>
  `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
/** A day from its year, month (0 to 11) and day; out-of-range parts roll over. */
export const dayOf = (y: number, m: number, d: number): Day => dayOfDate(utcDay(y, m, d));
/** A day's year, month (0 to 11) and day of the month. */
export function dayParts(day: Day): [number, number, number] {
  const [y, m, d] = day.split("-").map(Number);
  return [y ?? 0, (m ?? 1) - 1, d ?? 1];
}
export function addDays(day: Day, n: number): Day {
  const [y, m, d] = dayParts(day);
  return dayOf(y, m, d + n);
}
/** Today in the clock's time zone. */
export function today(clock: SearchClock): Day {
  return dayOfDate(new Date(wallClock(clock.now.getTime(), clock.timeZone)));
}

/**
 * The instant a local day starts, from the calendar (never by adding 24 hours). A day whose
 * midnight does not exist in the zone starts at its first local moment; one whose midnight
 * comes twice starts at the first.
 */
function dayStart(day: Day, timeZone: string | undefined): number {
  const [y, m, d] = dayParts(day);
  const wall = utcDay(y, m, d).getTime();
  let best = Number.POSITIVE_INFINITY;
  for (const probe of [wall - 36 * HOUR, wall, wall + 36 * HOUR]) {
    const offset = wallClock(probe, timeZone) - Math.floor(probe / 1000) * 1000;
    const t = wall - offset;
    if (wallClock(t, timeZone) >= wall && t < best) best = t;
  }
  return best;
}

/** The two ends in order: a To before the From is swapped with it. */
export function ordered(span: DateSpan): DateSpan {
  const { from, to } = span;
  if (from !== undefined && to !== undefined && to < from) return { from: to, to: from };
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
}

/**
 * Local days as the core's bounds, To included: `addedAfter` is the instant From starts less
 * 1 ms (the contract's bound is strict), `addedBefore` the instant the day after To starts.
 */
export function spanBounds(
  span: DateSpan,
  clock: Pick<SearchClock, "timeZone">,
): Pick<ItemFilter, "addedAfter" | "addedBefore"> {
  const { from, to } = ordered(span);
  const iso = (t: number) => new Date(t).toISOString();
  return {
    ...(from === undefined ? {} : { addedAfter: iso(dayStart(from, clock.timeZone) - 1) }),
    ...(to === undefined ? {} : { addedBefore: iso(dayStart(addDays(to, 1), clock.timeZone)) }),
  };
}

/** A preset's days, worked out from today. */
export function rangeSpan(range: DateRange, clock: SearchClock): DateSpan {
  const day = today(clock);
  const [y] = dayParts(day);
  switch (range) {
    case "today":
      return { from: day };
    case "last7":
      return { from: addDays(day, -6) };
    case "last30":
      return { from: addDays(day, -29) };
    case "thisYear":
      return { from: dayOf(y, 0, 1) };
    case "beforeThisYear":
      return { to: dayOf(y - 1, 11, 31) };
  }
}

/** A date range as the core's bounds, by whole days in the time zone. */
export function rangeBounds(
  range: DateRange,
  clock: SearchClock,
): Pick<ItemFilter, "addedAfter" | "addedBefore"> {
  return spanBounds(rangeSpan(range, clock), clock);
}

const format = (clock: SearchClock, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(clock.locale, { ...o, timeZone: "UTC" });
const SHORT: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" };
const NUMERIC: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric", year: "numeric" };
const dateOf = (day: Day) => utcDay(...dayParts(day));

/**
 * A day as a field shows it ("Mar 9, 2026"); without the year ("Mar 9"); or, with `dayOnly`,
 * without the month ("27", "27, 2025") for the second end of a range within one month.
 */
export function dayText(day: Day, clock: SearchClock, year = true, dayOnly = false): string {
  const parts = format(clock, year ? SHORT : { month: "short", day: "numeric" }).formatToParts(
    dateOf(day),
  );
  if (dayOnly) {
    const i = parts.findIndex((p) => p.type === "month");
    if (parts[i + 1]?.type === "literal") parts.splice(i, 2);
    else if (i > 0 && parts[i - 1]?.type === "literal") parts.splice(i - 1, 2);
    else parts.splice(i, 1);
  }
  return parts
    .map((p) => p.value)
    .join("")
    .trim();
}

/** The words of chosen dates (round 13): the chip's, or with `every` year the tooltip's. */
function rangeText(
  span: DateSpan,
  clock: SearchClock,
  every: boolean,
  since: string,
  until: string,
) {
  const { from, to } = ordered(span);
  const current = every ? Number.NaN : dayParts(today(clock))[0];
  const shown = (day: Day) => dayParts(day)[0] !== current;
  if (from !== undefined && to !== undefined && from !== to) {
    const [yf, mf] = dayParts(from);
    const [yt, mt] = dayParts(to);
    if (yf !== yt) return `${dayText(from, clock, shown(from))} – ${dayText(to, clock, shown(to))}`;
    return `${dayText(from, clock, false)} – ${dayText(to, clock, shown(to), mf === mt)}`;
  }
  if (from !== undefined && to !== undefined) return dayText(from, clock, shown(from));
  if (from !== undefined) return `${since}${dayText(from, clock, shown(from))}`;
  if (to !== undefined) return `${until}${dayText(to, clock, shown(to))}`;
  return "";
}

/** The chip's words: "Mar 9 – 27", "Since Mar 9", "Nov 3, 2025 – Feb 2". */
export function spanWords(span: DateSpan, clock: SearchClock): string {
  return rangeText(span, clock, false, "Since ", "Until ");
}

/** The chip's tooltip: "Added Mar 9 – 27, 2026. Click to change the dates." */
export function spanTip(span: DateSpan, clock: SearchClock): string {
  return `Added ${rangeText(span, clock, true, "since ", "until ")}. Click to change the dates.`;
}

/** The sentence that replaces the picker's hint after a date that cannot be read. */
export function dateMistake(clock: SearchClock): string {
  return `Type a date like ${dayText(today(clock), clock)}.`;
}

/** The order of the month, day and year in one of the locale's forms. */
function orderOf(clock: SearchClock, o: Intl.DateTimeFormatOptions) {
  const parts = format(clock, o).formatToParts(utcDay(2026, 10, 23));
  return {
    order: parts.map((p) => p.type).filter((t) => t === "month" || t === "day" || t === "year"),
    separators: parts.filter((p) => p.type === "literal").map((p) => p.value.trim()),
  };
}

/** Spaces as a person types them; an invisible or control character is not one. */
const spaces = (s: string) => s.replace(/^[\p{Zs}\t]+|[\p{Zs}\t]+$/gu, "");

/** A kept day that names a real date ("2026-03-09"); a stored one is checked by it. */
export function isDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m !== null && validDay(Number(m[1]), Number(m[2]), Number(m[3])) === s;
}

function validDay(y: number, m: number, d: number): Day | null {
  if (!(y >= 1 && y <= 9999 && m >= 1 && m <= 12 && d >= 1)) return null;
  const day = dayOf(y, m - 1, d);
  return dayParts(day)[2] === d ? day : null;
}

/**
 * A typed day (round 13): the form a field shows ("Mar 9, 2026"), the same without the year,
 * the locale's numeric form with or without the year ("3/9/2026", "3/9"; a two-digit year is
 * 20YY) and ISO "2026-03-09"; spaces at either end are ignored. Anything else is null.
 */
export function parseDay(text: string, clock: SearchClock): Day | null {
  const t = spaces(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (iso) return validDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const year = (s: string | undefined) =>
    s === undefined ? dayParts(today(clock))[0] : s.length === 2 ? 2000 + Number(s) : Number(s);
  const tokens = t.match(/\p{L}+\.?|\d+/gu) ?? [];
  // Between the tokens only spaces, commas, dots, slashes and dashes.
  if (t.replace(/\p{L}+\.?|\d+/gu, "").replace(/[\p{Zs}\t,./-]/gu, "") !== "") return null;
  if (tokens.some((x) => /^\d+$/.test(x) && x.length > 4)) return null;
  const words = tokens.filter((x) => !/^\d/.test(x));
  if (words.length === 1) {
    const { order } = orderOf(clock, SHORT);
    const have = tokens.length === 3 ? order : order.filter((x) => x !== "year");
    if (tokens.length !== have.length) return null;
    // Between the parts, the form's own marks ("Mar 9, 2026": a space, then a comma).
    const shown = format(clock, tokens.length === 3 ? SHORT : { month: "short", day: "numeric" })
      .formatToParts(utcDay(2026, 10, 23))
      .filter((x, i, all) => x.type === "literal" && i > 0 && i < all.length - 1)
      .map((x) => x.value);
    const pieces = t.split(/\p{L}+\.?|\d+/u);
    if (pieces[0] !== "" || pieces.at(-1) !== "") return null;
    const gaps = pieces.slice(1, -1);
    if (gaps.some((g, i) => spaces(g) !== spaces(shown[i] ?? "") || (shown[i] && !g))) return null;
    const at = (type: string) => tokens[have.indexOf(type as never)];
    const name = (at("month") ?? "").replace(/\.$/, "").toLowerCase();
    const month = Array.from({ length: 12 }, (_, m) =>
      (
        format(clock, SHORT)
          .formatToParts(utcDay(2026, m, 15))
          .find((p) => p.type === "month")?.value ?? ""
      )
        .replace(/\.$/, "")
        .toLowerCase(),
    ).indexOf(name);
    const y = at("year");
    if (month < 0 || (y !== undefined && y.length !== 4 && y.length !== 2)) return null;
    if (!/^\d{1,2}$/.test(at("day") ?? "")) return null;
    return validDay(year(y), month + 1, Number(at("day")));
  }
  if (words.length > 0 || tokens.length < 2 || tokens.length > 3) return null;
  const { order, separators } = orderOf(clock, NUMERIC);
  const pieces = t.split(/\d+/);
  if (pieces[0] !== "" || pieces.at(-1) !== "") return null;
  const between = pieces.slice(1, -1);
  const sep = separators.find((s) => s !== "") ?? "/";
  if (between.some((s) => spaces(s) !== sep)) return null;
  const have = tokens.length === 3 ? order : order.filter((x) => x !== "year");
  const at = (type: string) => tokens[have.indexOf(type as never)];
  const y = at("year");
  if (y !== undefined && y.length !== 4 && y.length !== 2) return null;
  if ((at("month") ?? "").length > 2 || (at("day") ?? "").length > 2) return null;
  return validDay(year(y), Number(at("month")), Number(at("day")));
}

/** "March 2026": the month's title. */
export function monthTitle(y: number, m: number, clock: SearchClock): string {
  return format(clock, { month: "long", year: "numeric" }).format(utcDay(y, m, 1));
}

/** A day's full name for a screen reader: "Monday, March 9, 2026". */
export function dayName(day: Day, clock: SearchClock): string {
  return format(clock, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(dateOf(day));
}

/** The locale's first day of the week, 0 for Sunday (Sunday when the engine cannot say). */
export function firstWeekday(clock: SearchClock): number {
  try {
    const locale = new Intl.Locale(
      clock.locale ?? new Intl.DateTimeFormat().resolvedOptions().locale,
    ) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    return info ? info.firstDay % 7 : 0;
  } catch {
    return 0;
  }
}

/** The weekday letters in the month's order: S M T W T F S in en-US. */
export function weekdayLetters(clock: SearchClock): string[] {
  const first = firstWeekday(clock);
  // 2026-03-01 is a Sunday.
  return Array.from({ length: 7 }, (_, i) =>
    format(clock, { weekday: "narrow" }).format(utcDay(2026, 2, 1 + ((first + i) % 7))),
  );
}

/** The month's days in weeks, null before the first day. */
export function monthDays(y: number, m: number, clock: SearchClock): (Day | null)[] {
  const start = (utcDay(y, m, 1).getUTCDay() - firstWeekday(clock) + 7) % 7;
  const count = dayParts(dayOf(y, m + 1, 0))[2];
  return [
    ...Array.from({ length: start }, () => null),
    ...Array.from({ length: count }, (_, i) => dayOf(y, m, i + 1)),
  ];
}

/** The contract allows at most this many tags and collections in one filter. */
export const MAX_IDS = 20;

/** The core's filter for the conditions: every one must hold ("Like" is the call, not a filter). */
export function conditionsFilter(list: readonly Condition[], clock: SearchClock): ItemFilter {
  const filter: ItemFilter = {};
  const tagIds: TagID[] = [];
  const collectionIds: CollectionID[] = [];
  for (const c of list) {
    if (c.type === "tag") tagIds.push(c.id);
    else if (c.type === "collection") collectionIds.push(c.id);
    else if (c.type === "kinds" && c.kinds.length > 0) filter.kinds = [...c.kinds];
    else if (c.type === "added")
      Object.assign(filter, "range" in c ? rangeBounds(c.range, clock) : spanBounds(c, clock));
    else if (c.type === "untagged") filter.untagged = true;
    else if (c.type === "color") filter.color = c.color;
    else if (c.type === "batch") filter.batchId = c.batchId;
  }
  if (tagIds.length > 0) filter.tagIds = tagIds.slice(0, MAX_IDS);
  if (collectionIds.length > 0) filter.collectionIds = collectionIds.slice(0, MAX_IDS);
  return filter;
}

/** At most this many recent searches. */
export const RECENT_MAX = 5;

/**
 * The recent searches with this one at the top: the same search again moves up. A search with a
 * "Like" chip is not kept (round 14 left it open; the brief chose the smallest).
 */
export function remember(list: readonly Search[], search: Search): Search[] {
  const s = { words: search.words.trim(), conditions: search.conditions };
  if (!s.words && s.conditions.length === 0) return [...list];
  if (likeOf(s.conditions) !== null || s.conditions.some((c) => c.type === "batch"))
    return [...list];
  return [s, ...list.filter((x) => !sameSearch(x, s))].slice(0, RECENT_MAX);
}

/** The batch of the conditions' "From" chip, or null when they have none. */
export function batchOf(list: readonly Condition[]): BatchID | null {
  const c = list.find((x) => x.type === "batch");
  return c?.type === "batch" ? c.batchId : null;
}

/** The color of the conditions' Color chip, or null when they have none. */
export function colorOf(list: readonly Condition[]): RGB24 | null {
  const c = list.find((x) => x.type === "color");
  return c?.type === "color" ? c.color : null;
}

/** At most this many recent colors (round 14's board draws three). */
export const RECENT_COLORS_MAX = 3;

/** The recent colors with this one first: the same color again moves up. */
export function rememberColor(list: readonly RGB24[], color: RGB24): RGB24[] {
  return [color, ...list.filter((x) => x !== color)].slice(0, RECENT_COLORS_MAX);
}

/** The recent searches whose tags and collections all still exist. */
export function liveSearches(list: readonly Search[], catalog: Catalog): Search[] {
  return list.filter((s) => s.conditions.every((c) => conditionName(c, catalog) !== null));
}

/** The list cut to fit `maxBytes` of UTF-8 as JSON: the oldest go first, then nothing is kept. */
export function fitSearches(list: readonly Search[], maxBytes: number): Search[] {
  const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
  // A search too long to fit by itself is not kept; the others are.
  const out = list.filter((s) => bytes([s]) <= maxBytes);
  const size = () => bytes(out);
  while (out.length > 0 && size() > maxBytes) out.pop();
  return out;
}
