// A search is words plus conditions (round 11, board 3, A). This module reads the typed forms
// (`tag:`, `in:`, `kind:`, `added:`, `untagged`), keeps the list of conditions and makes the
// core's filter from it. Plain functions, no page and no React: the search capsule and the
// command palette use the same ones. The core never sees a typed form, only the filter.
import type { CollectionID, ItemFilter, ItemKind, TagID } from "@squurl/api/types";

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

export type Condition =
  | { type: "tag"; id: TagID }
  | { type: "collection"; id: CollectionID }
  | { type: "kinds"; kinds: ItemKind[] }
  | { type: "added"; range: DateRange }
  | { type: "untagged" };
export type ConditionType = Condition["type"];

/** What a recent search keeps: the words and the conditions, by id. */
export interface Search {
  words: string;
  conditions: Condition[];
}

/** The typed forms, in the order the footer and the buttons show them. */
export const FORMS = ["tag", "in", "kind", "added", "untagged"] as const;
export type Form = (typeof FORMS)[number];
export const FORM_TEXT: Record<Form, string> = {
  tag: "tag:",
  in: "in:",
  kind: "kind:",
  added: "added:",
  untagged: "untagged",
};
/** The word for each condition: the buttons of an empty search and the start of a chip's name. */
export const FORM_LABELS: Record<Form, string> = {
  tag: "Tag",
  in: "Collection",
  kind: "Kind",
  added: "Added",
  untagged: "Untagged",
};
const FORM_OF: Record<ConditionType, Form> = {
  tag: "tag",
  collection: "in",
  kinds: "kind",
  added: "added",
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
    case "untagged":
      return [{ condition: { type: "untagged" }, name: FORM_LABELS.untagged }];
  }
}

/**
 * The words the core searches for: without a typed form still being written, so the grid stays
 * as it was while a value is chosen. A form that matches nothing is words and is searched.
 */
export function searchWords(words: string, catalog: Catalog): string {
  const typed = typedForm(words);
  return typed && choices(typed, catalog).length > 0 ? words.slice(0, typed.start) : words;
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

const ORDER: ConditionType[] = ["tag", "collection", "kinds", "added", "untagged"];

/**
 * The conditions with one more, each kind of condition in its place: a tag or a collection once
 * each, kinds joined into the one kinds condition, one date range (the newest replaces it).
 */
export function addCondition(list: readonly Condition[], c: Condition): Condition[] {
  let out: Condition[];
  if (c.type === "kinds") {
    const old = list.find((x) => x.type === "kinds");
    const kinds = [...(old?.type === "kinds" ? old.kinds : [])];
    for (const k of c.kinds) if (!kinds.includes(k)) kinds.push(k);
    out = [...list.filter((x) => x.type !== "kinds"), { type: "kinds", kinds }];
  } else if (c.type === "added" || c.type === "untagged") {
    out = [...list.filter((x) => x.type !== c.type), c];
  } else if (list.some((x) => sameCondition(x, c))) return [...list];
  else out = [...list, c];
  return out
    .map((x, i) => [x, i] as const)
    .sort((a, b) => ORDER.indexOf(a[0].type) - ORDER.indexOf(b[0].type) || a[1] - b[1])
    .map(([x]) => x);
}

export function removeCondition(list: readonly Condition[], c: Condition): Condition[] {
  return list.filter((x) => !sameCondition(x, c));
}

export function sameCondition(a: Condition, b: Condition): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case "tag":
    case "collection":
      return a.id === (b as typeof a).id;
    case "kinds": {
      const k = (b as typeof a).kinds;
      return a.kinds.length === k.length && a.kinds.every((x, i) => x === k[i]);
    }
    case "added":
      return a.range === (b as typeof a).range;
    case "untagged":
      return true;
  }
}

export function sameSearch(a: Search, b: Search): boolean {
  return (
    a.words.trim() === b.words.trim() &&
    a.conditions.length === b.conditions.length &&
    a.conditions.every((c, i) => sameCondition(c, b.conditions[i] as Condition))
  );
}

/** A condition's shown name, or null when its tag or collection no longer exists. */
export function conditionName(c: Condition, catalog: Catalog): string | null {
  switch (c.type) {
    case "tag":
      return catalog.tags.find((t) => t.id === c.id)?.name ?? null;
    case "collection":
      return catalog.collections.find((t) => t.id === c.id)?.name ?? null;
    case "kinds":
      return c.kinds.map((k) => catalog.kinds.find((n) => n.id === k)?.name ?? k).join(", ");
    case "added":
      return DATE_LABELS[c.range];
    case "untagged":
      return FORM_LABELS.untagged;
  }
}

/** What a screen reader says for a chip's remove control: "Tag: poster. Remove". */
export function removeLabel(c: Condition, name: string): string {
  return c.type === "untagged"
    ? `${FORM_LABELS.untagged}. Remove`
    : `${FORM_LABELS[FORM_OF[c.type]]}: ${name}. Remove`;
}

/** The clock a query is worked out by: now, and the person's time zone (the system's if absent). */
export interface Clock {
  now: Date;
  timeZone?: string;
}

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
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
}

/** The instant a day starts in the time zone; the day may be out of range (day 0, day -5). */
function midnight(y: number, m: number, d: number, timeZone: string | undefined): number {
  const wall = Date.UTC(y, m, d);
  let t = wall;
  for (let i = 0; i < 3; i++) {
    const next = wall - (wallClock(t, timeZone) - Math.floor(t / 1000) * 1000);
    if (next === t) break;
    t = next;
  }
  return t;
}

/** A date range as the core's bounds, by whole days in the time zone. */
export function rangeBounds(
  range: DateRange,
  clock: Clock,
): Pick<ItemFilter, "addedAfter" | "addedBefore"> {
  const today = new Date(wallClock(clock.now.getTime(), clock.timeZone));
  const y = today.getUTCFullYear();
  const m = today.getUTCMonth();
  const d = today.getUTCDate();
  const iso = (t: number) => new Date(t).toISOString();
  switch (range) {
    case "today":
      return { addedAfter: iso(midnight(y, m, d, clock.timeZone)) };
    case "last7":
      return { addedAfter: iso(midnight(y, m, d - 6, clock.timeZone)) };
    case "last30":
      return { addedAfter: iso(midnight(y, m, d - 29, clock.timeZone)) };
    case "thisYear":
      return { addedAfter: iso(midnight(y, 0, 1, clock.timeZone)) };
    case "beforeThisYear":
      return { addedBefore: iso(midnight(y, 0, 1, clock.timeZone)) };
  }
}

/** The contract allows at most this many tags and collections in one filter. */
export const MAX_IDS = 20;

/** The core's filter for the conditions: every one must hold. */
export function conditionsFilter(list: readonly Condition[], clock: Clock): ItemFilter {
  const filter: ItemFilter = {};
  const tagIds: TagID[] = [];
  const collectionIds: CollectionID[] = [];
  for (const c of list) {
    if (c.type === "tag") tagIds.push(c.id);
    else if (c.type === "collection") collectionIds.push(c.id);
    else if (c.type === "kinds" && c.kinds.length > 0) filter.kinds = [...c.kinds];
    else if (c.type === "added") Object.assign(filter, rangeBounds(c.range, clock));
    else if (c.type === "untagged") filter.untagged = true;
  }
  if (tagIds.length > 0) filter.tagIds = tagIds.slice(0, MAX_IDS);
  if (collectionIds.length > 0) filter.collectionIds = collectionIds.slice(0, MAX_IDS);
  return filter;
}

/** At most this many recent searches. */
export const RECENT_MAX = 5;

/** The recent searches with this one at the top: the same search again moves up. */
export function remember(list: readonly Search[], search: Search): Search[] {
  const s = { words: search.words.trim(), conditions: search.conditions };
  if (!s.words && s.conditions.length === 0) return [...list];
  return [s, ...list.filter((x) => !sameSearch(x, s))].slice(0, RECENT_MAX);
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
