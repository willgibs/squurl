// A search is words plus conditions (round 11, board 3, A). This module reads the typed forms
// (`tag:`, `in:`, `kind:`, `added:`, `color:`, `untagged`), keeps the list of conditions and makes the
// core's filter from it. Plain functions, no page and no React: the search capsule and the
// command palette use the same ones. The core never sees a typed form, only the filter.

import {
  type Day,
  type DaySpan,
  dayBounds,
  dayParts,
  ordered,
  rangeDays,
  type SearchRangeName,
  today,
} from "@squurl/api/search-days";
import { COLOR_WORDS } from "@squurl/api/search-words";
import type {
  ActivityID,
  BatchID,
  CollectionID,
  ItemFilter,
  ItemID,
  ItemKind,
  ItemSort,
  RGB24,
  TagID,
} from "@squurl/api/types";
import { dayText, type SearchClock } from "./days.ts";
import { holdsWords } from "./holdsWords.ts";

export { ordered } from "@squurl/api/search-days";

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

/** Chosen dates (round 13): local days, To included; either end may be left open. */
export type DateSpan = DaySpan;

export type Condition =
  | { type: "tag"; id: TagID }
  | { type: "collection"; id: CollectionID }
  | { type: "kinds"; kinds: ItemKind[] }
  | { type: "added"; range: DateRange }
  | ({ type: "added" } & DateSpan)
  | { type: "untagged" }
  /**
   * A color (round 14, R14-1 A): pictures that hold it, the nearest first. One at a time. `word` is
   * what it was asked for by, one of `COLOR_WORDS` or its six digits; absent for a color picked.
   */
  | { type: "color"; color: RGB24; word?: string }
  /** More like this (round 14, R14-1 A): the pictures nearest to one, never typed. */
  | { type: "like"; id: ItemID }
  | PictureCondition
  /**
   * "Show Only These" (round 14, R14-1 A): what one session of an app added or changed, by the
   * contract's `batchId`. Never typed, never kept; `clientName` is untrusted, `items` and `at`
   * (the store's clock) are the collection line's count and time, for the tooltip.
   */
  | { type: "batch"; batchId: BatchID; clientName: string; items: number; at: number }
  | ChangeCondition;

/**
 * What looks like a picture that is not saved. Never typed, never kept, and one at a time with
 * "like": it lives as long as the window holds the search.
 */
export interface PictureCondition {
  type: "picture";
  /** This asking's own, in this window. */
  id: string;
  /** What the core compares it by (`items.likePicture`). */
  look: string;
  /** The small copy the chip shows. */
  src: string;
}

/**
 * A line of Activity: the items it speaks of. Never typed, never kept, one at a time. `row` is the
 * line's id; it was recorded as `activityIds`, or all of `batchId` is of it.
 */
export interface ChangeCondition {
  type: "change";
  row: ActivityID;
  activityIds?: readonly ActivityID[];
  batchId?: BatchID;
  /** The line, as Activity has it, cleaned. */
  words: string;
  /** Whose it is (untrusted); null for the person's own. */
  clientName: string | null;
  at: string;
  /** How many items it changed; 0 where some may have been counted twice. */
  items: number;
  /** Whether it can be undone as far as the line knows; an undo itself cannot. */
  undo: boolean;
}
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
const FORM_OF: Record<Exclude<ConditionType, "like" | "picture" | "batch" | "change">, Form> = {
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
      if (color !== null) {
        const word = colorHex(color);
        return [{ condition: { type: "color", color, word }, name: word }];
      }
      // A color word, or the start of one: "gr" offers Green, Grey and Gray.
      return t
        ? COLOR_WORDS.filter(([word]) => word.startsWith(t))
            .slice(0, MAX_CHOICES)
            .map(([word, color]) => ({
              condition: { type: "color", color, word },
              name: colorName(color, word),
            }))
        : [];
    }
    case "untagged":
      return [{ condition: { type: "untagged" }, name: FORM_LABELS.untagged }];
  }
}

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

/** A color as a chip names it: as it was asked for ("Teal", "2F7D4F"), else by the nearest word. */
function colorName(color: RGB24, word = nearestWord(color)): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

const channels = (color: RGB24) => [color >> 16, (color >> 8) & 255, color & 255];
/** How far a color is from a gray. */
const tint = (color: RGB24) => Math.max(...channels(color)) - Math.min(...channels(color));
/** Under this a color looks black, gray or white, and is never called by one of the others. */
const NO_TINT = 26;

/** The one of `COLOR_WORDS` that says best what a color looks like. */
function nearestWord(color: RGB24): string {
  const of = channels(color);
  let found = "";
  let least = Number.POSITIVE_INFINITY;
  for (const [word, other] of COLOR_WORDS) {
    if (tint(color) < NO_TINT && tint(other) > 0) continue;
    const far = Math.hypot(...channels(other).map((v, i) => v - (of[i] as number)));
    // Of the two spellings of one gray, the later.
    if (far <= least) [found, least] = [word, far];
  }
  return found;
}

/** A color said in plain words, and the words that are left without it. */
export interface SaidColor {
  color: RGB24;
  /** What it was said by: one of `COLOR_WORDS`, or its six digits. */
  word: string;
  /** As its chip will name it: "Teal", or six hex digits. */
  name: string;
  words: string;
}

/**
 * The first color said among plain words ("green packaging", "#2f7d4f"): one of `COLOR_WORDS`, or
 * six hex digits after "#", since without it "facade" would be one. Null when the conditions have a
 * color already: a search has one. The window's search and the panel over other apps read words by
 * this alone; what they do with it is theirs.
 */
export function saidColor(words: string, conditions: readonly Condition[]): SaidColor | null {
  if (colorOf(conditions) !== null) return null;
  for (const m of words.matchAll(/\S+/g)) {
    const said = m[0].toLowerCase();
    const isHex = said.startsWith("#");
    const color = isHex || COLOR_WORDS.some(([w]) => w === said) ? parseColor(said) : null;
    if (color === null) continue;
    const word = isHex ? colorHex(color) : said;
    const left = `${words.slice(0, m.index)} ${words.slice(m.index + m[0].length)}`;
    return {
      color,
      word,
      name: colorName(color, word),
      words: left.replace(/\s+/g, " ").trim(),
    };
  }
  return null;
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
  picture: 0,
  tag: 1,
  collection: 2,
  batch: 3,
  change: 4,
  kinds: 5,
  added: 6,
  color: 7,
  untagged: 8,
};

/** The conditions in the order their chips are drawn; those of one type keep theirs. */
export function sortConditions(list: readonly Condition[]): Condition[] {
  return [...list].sort((a, b) => PLACE[a.type] - PLACE[b.type]);
}

/**
 * The conditions with one more, each kind of condition in its place: a tag or a collection once
 * each, kinds joined into the one kinds condition, one date range, one color and one picture to be
 * like, saved or not (the newest replaces it).
 */
export function addCondition(list: readonly Condition[], c: Condition): Condition[] {
  let out: Condition[];
  if (c.type === "kinds") {
    const old = list.find((x) => x.type === "kinds");
    const kinds = [...(old?.type === "kinds" ? old.kinds : [])];
    for (const k of c.kinds) if (!kinds.includes(k)) kinds.push(k);
    out = [...list.filter((x) => x.type !== "kinds"), { type: "kinds", kinds }];
  } else if (c.type === "like" || c.type === "picture") {
    out = [...list.filter((x) => x.type !== "like" && x.type !== "picture"), c];
  } else if (["added", "untagged", "color", "batch", "change"].includes(c.type)) {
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
    case "picture":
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
    case "change":
      return a.row === (b as typeof a).row;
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
      return colorName(c.color, c.word);
    case "untagged":
      return FORM_LABELS.untagged;
    case "like":
    case "picture":
      return LIKE_UNTITLED;
    case "batch":
      return c.clientName;
    case "change":
      return "Activity";
  }
}

/** The "Like" chip's name for a picture with no title (the capsule names it by its title). */
export const LIKE_UNTITLED = "this picture";

/** What a screen reader says for a chip's remove control: "Tag: poster. Remove". */
export function removeLabel(c: Condition, name: string): string {
  if (c.type === "untagged") return `${FORM_LABELS.untagged}. Remove`;
  if (c.type === "like" || c.type === "picture") return `${name}. Remove`;
  if (c.type === "batch") return `From: ${name}. Remove`;
  if (c.type === "change") return `${name}: ${c.words}. Remove`;
  return `${FORM_LABELS[FORM_OF[c.type]]}: ${name}. Remove`;
}

/** The picture a "Like" condition stands for, or null when the conditions have none. */
export function likeOf(list: readonly Condition[]): ItemID | null {
  const c = list.find((x) => x.type === "like");
  return c?.type === "like" ? c.id : null;
}

/** The picture that is not saved and that the conditions ask about, or null. */
export const pictureOf = (list: readonly Condition[]): PictureCondition | null =>
  list.find((x) => x.type === "picture") ?? null;

/** Chosen days as the core's bounds. */
export const spanBounds = (
  span: DateSpan,
  clock: Pick<SearchClock, "timeZone">,
): Pick<ItemFilter, "addedAfter" | "addedBefore"> => dayBounds(span, clock.timeZone);

/** The contract's name for each range. */
export const RANGES: Record<DateRange, SearchRangeName> = {
  today: "today",
  last7: "last_7_days",
  last30: "last_30_days",
  thisYear: "this_year",
  beforeThisYear: "before_this_year",
};

/** A preset's days, worked out from today. */
export const rangeSpan = (range: DateRange, clock: SearchClock): DateSpan =>
  rangeDays(RANGES[range], clock);

/** A date range as the core's bounds, by whole days in the time zone. */
export function rangeBounds(
  range: DateRange,
  clock: SearchClock,
): Pick<ItemFilter, "addedAfter" | "addedBefore"> {
  return spanBounds(rangeSpan(range, clock), clock);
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
    else if (c.type === "change") Object.assign(filter, changeFilter(c));
  }
  if (tagIds.length > 0) filter.tagIds = tagIds.slice(0, MAX_IDS);
  if (collectionIds.length > 0) filter.collectionIds = collectionIds.slice(0, MAX_IDS);
  return filter;
}

/** What a line of Activity speaks of, as the core finds it; of a very long run its newest part. */
export const changeFilter = (c: ChangeCondition): Pick<ItemFilter, "batchId" | "activityIds"> =>
  c.batchId
    ? { batchId: c.batchId }
    : { activityIds: (c.activityIds ?? [c.row]).slice(0, ACTIVITIES_MOST) };
/** The contract allows at most this many activities in one filter. */
const ACTIVITIES_MOST = 1000;

/** At most this many recent searches. */
export const RECENT_MAX = 5;

/**
 * The recent searches with this one at the top: the same search again moves up. A search with a
 * "Like" chip is not kept (round 14 left it open; the brief chose the smallest), and of a picture
 * that is not saved nothing ever is.
 */
export function remember(list: readonly Search[], search: Search): Search[] {
  const s = { words: search.words.trim(), conditions: search.conditions };
  if (!s.words && s.conditions.length === 0) return [...list];
  if (
    likeOf(s.conditions) !== null ||
    s.conditions.some((c) => c.type === "batch" || c.type === "change" || c.type === "picture")
  )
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

/** The orders that belong to a search, which brings them (`searchOrders`). */
export const SEARCH_ORDERS = ["nearest_color", "best_match"] as const satisfies readonly ItemSort[];
export type SearchOrder = (typeof SEARCH_ORDERS)[number];

/**
 * The orders a search brings, which the Order holds above the window's own, the one it starts in
 * first. A Color chip brings "Closest Color", which tells more of its finds apart than words do;
 * words bring "Best Match". Under a "Like" chip "Most Alike" rules, and neither is there.
 */
export function searchOrders(chips: readonly Condition[], text: string): readonly SearchOrder[] {
  if (likeOf(chips) !== null || pictureOf(chips) !== null) return [];
  const orders: SearchOrder[] = [];
  if (colorOf(chips) !== null) orders.push("nearest_color");
  // As the grid's query sends them.
  if (holdsWords(text.trim())) orders.push("best_match");
  return orders;
}

/** The line of Activity whose items are shown, or null when the conditions have none. */
export const changeOf = (list: readonly Condition[]): ChangeCondition | null =>
  list.find((x) => x.type === "change") ?? null;
