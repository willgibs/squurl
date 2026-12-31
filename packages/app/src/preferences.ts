// The person's choices about how the window shows things, kept by the host
// (HostServices.preferences): one table of every preference the interface knows, and one hook.
// Nothing in the interface reads or writes a preference any other way.

import { COLOR_WORDS } from "@squurl/api/search-words";
import { type ItemID, ItemKindValues, type ItemSort, type RGB24 } from "@squurl/api/types";
import {
  colorHex,
  DATE_RANGES,
  isDay,
  PICKS_MOST,
  type Picks,
  RECENT_COLORS_MAX,
  RECENT_MAX,
  type RediscoverKept,
  readKept,
  SEARCH_PICKS_MOST,
  type Search,
  type SearchPicks,
} from "@squurl/data";
import {
  createContext,
  createElement,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { LOOKED_AT_MOST, type LookedAt } from "./boards/lookedAt.ts";
import {
  APPEARANCES,
  type Appearance,
  type HostPreferences,
  TEXT_SIZES,
  type TextSize,
} from "./host.ts";
import type { Brought } from "./moves/names.ts";
import type { InspectorChoice } from "./shell/inspectorPlace.ts";
import {
  BOARD_SORT_IDS,
  type BoardSort,
  CARD_SIZES,
  type CardSize,
  COLLECTION_SORT_IDS,
  type CollectionSort,
  ORDERS,
  type Pace,
  PLAY_PACES,
  WALL_ORDERS,
  type WallOrder,
} from "./shell/views.ts";

/**
 * What a stored value must be: the value as kept, or undefined when refused. Objects keep only
 * the fields named. Written by hand, not with Zod: this table is read on the first frame, and
 * Zod would add about 15 KB to the first chunk (apps/mac-ui/check-bundle.ts).
 */
type Check<T> = (value: unknown) => T | undefined;

/** One known preference: its key, what a stored value must be, and what shows without one. */
export interface Preference<T> {
  /** 1 to 80 characters, `^[a-z][A-Za-z0-9._:-]*$`: the Mac app refuses any other. */
  readonly key: string;
  /** Stored as JSON text; text that does not parse, or that this refuses, counts as absent. */
  readonly check: Check<T>;
  readonly fallback: T;
}

function entry<T>(key: string, check: Check<T>, fallback: NoInfer<T>): Preference<T> {
  return { key, check, fallback };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf =
  <const T extends string>(values: readonly T[]): Check<T> =>
  (v) =>
    typeof v === "string" && (values as readonly string[]).includes(v) ? (v as T) : undefined;
const bool: Check<boolean> = (v) => (typeof v === "boolean" ? v : undefined);
const id: Check<string> = (v) => (typeof v === "string" && v.length <= 64 ? v : undefined);
const day: Check<string> = (v) => (typeof v === "string" && isDay(v) ? v : undefined);
const color: Check<RGB24> = (v) =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 0xffffff ? (v as RGB24) : undefined;
const kind = oneOf(ItemKindValues);
const range = oneOf(DATE_RANGES);

type Condition = Search["conditions"][number];
function condition(v: unknown): Condition | undefined {
  if (!isRecord(v)) return undefined;
  switch (v.type) {
    case "tag":
    case "collection": {
      const at = id(v.id);
      return at === undefined ? undefined : ({ type: v.type, id: at } as Condition);
    }
    case "kinds": {
      if (!Array.isArray(v.kinds)) return undefined;
      const kinds = v.kinds.map(kind);
      return kinds.every((k) => k !== undefined) ? { type: "kinds", kinds } : undefined;
    }
    case "added": {
      const r = range(v.range);
      if (r !== undefined) return { type: "added", range: r };
      // Chosen dates: local days, either end open, never both.
      const from = v.from === undefined ? undefined : day(v.from);
      const to = v.to === undefined ? undefined : day(v.to);
      if ((v.from !== undefined && from === undefined) || (v.to !== undefined && to === undefined))
        return undefined;
      if (from === undefined && to === undefined) return undefined;
      return {
        type: "added",
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
      } as Condition;
    }
    case "untagged":
      return { type: "untagged" };
    // A color.
    case "color": {
      const c = color(v.color);
      if (c === undefined) return undefined;
      const said =
        v.word === colorHex(c) ||
        COLOR_WORDS.some(([word, color]) => word === v.word && color === c);
      return { type: "color", color: c, ...(said ? { word: v.word as string } : {}) };
    }
    default:
      return undefined;
  }
}
function search(v: unknown): Search | undefined {
  if (!isRecord(v) || typeof v.words !== "string" || !Array.isArray(v.conditions)) return undefined;
  const conditions = v.conditions.map(condition);
  if (!conditions.every((c) => c !== undefined)) return undefined;
  return { words: v.words, conditions } as Search;
}
/**
 * One stored search this build does not know (a later version's chip, a damaged entry) is left
 * out alone: the others are kept, so a new kind of chip never empties an older build's list.
 */
const recentSearches: Check<Search[]> = (v) =>
  Array.isArray(v)
    ? v
        .flatMap((s) => {
          const kept = search(s);
          return kept === undefined ? [] : [kept];
        })
        .slice(0, RECENT_MAX)
    : undefined;
const recentColors: Check<RGB24[]> = (v) =>
  Array.isArray(v)
    ? v
        .flatMap((c) => {
          const kept = color(c);
          return kept === undefined ? [] : [kept];
        })
        .slice(0, RECENT_COLORS_MAX)
    : undefined;
const seenCounts: Check<Record<string, number> | null> = (v) => {
  if (v === null) return null;
  if (!isRecord(v)) return undefined;
  const entries = Object.entries(v);
  return entries.every(([, n]) => typeof n === "number" && Number.isFinite(n))
    ? (Object.fromEntries(entries) as Record<string, number>)
    : undefined;
};

interface Named {
  id: string;
  name: string;
}
const named: Check<Named | null> = (v) => {
  if (v === null) return null;
  if (!isRecord(v) || id(v.id) === undefined || typeof v.name !== "string") return undefined;
  return { id: v.id as string, name: v.name };
};

const itemIds: Check<ItemID[]> = (v) =>
  Array.isArray(v) && v.every((i) => id(i) !== undefined) ? (v as ItemID[]) : undefined;

const picksOf =
  <P extends readonly (readonly [string, string])[]>(most: number): Check<P> =>
  (v) =>
    Array.isArray(v)
      ? (v
          .filter(
            (x): x is P[number] =>
              Array.isArray(x) && x.length === 2 && x.every((i) => id(i) !== undefined),
          )
          .slice(-most) as unknown as P)
      : undefined;

/** Ids of things opened last that a library keeps: the palette shows six, without the one open. */
export const RECENT_OPENED_MAX = 8;
const recentOpened: Check<readonly string[]> = (v) =>
  Array.isArray(v)
    ? v.filter((x): x is string => id(x) !== undefined).slice(0, RECENT_OPENED_MAX)
    : undefined;

const lookedAt: Check<readonly LookedAt[]> = (v) =>
  Array.isArray(v)
    ? v
        .filter(
          (x): x is [string, number, number, number] =>
            Array.isArray(x) &&
            id(x[0]) !== undefined &&
            x.length === 4 &&
            x.slice(1).every((n) => Number.isFinite(n)) &&
            x[3] > 0,
        )
        .slice(0, LOOKED_AT_MOST)
    : undefined;

/** A damaged entry is dropped alone: its row then says the number. */
const brought: Check<readonly Brought[]> = (v) =>
  Array.isArray(v)
    ? v.filter(
        (x): x is Brought =>
          Array.isArray(x) &&
          x.length > 4 &&
          id(x[0]) !== undefined &&
          Number.isFinite(x[1]) &&
          Number.isInteger(x[2]) &&
          x[2] >= x.length - 4 &&
          typeof x[3] === "boolean" &&
          x.slice(4).every((name) => typeof name === "string" && name !== ""),
      )
    : undefined;

/** Every preference the interface keeps. A lane that needs another adds its entry here. */
export const PREFERENCES = {
  /** The card size, as the View menu and the command palette offer it. */
  cardSize: entry<CardSize>("grid.cardSize", oneOf(CARD_SIZES), "medium"),
  /**
   * The rail hidden by hand (the toggle, ⌃⌘S, View › Hide Sidebar). A value a
   * newer build wrote shows the rail and is kept until the person toggles.
   */
  railHidden: entry<boolean>("rail.hidden", bool, false),
  /**
   * "hidden" once the focused view's Inspector was hidden by hand (⌘I) where there is room for it;
   * null while the view's width decides (shell/inspectorPlace.ts).
   */
  inspector: entry<InspectorChoice>(
    "focus.inspector",
    (v) => (v === null ? null : oneOf(["hidden"])(v)),
    null,
  ),
  /** The library's order, one choice for every view (the View menu): the contract's `ItemSort`. */
  order: entry<ItemSort>("library.order", oneOf(ORDERS), "newest"),
  /** How long each thing stands in Play, and whether they come in no order (its bar). */
  playPace: entry<Pace>("play.pace", oneOf(PLAY_PACES), "calm"),
  playShuffled: entry<boolean>("play.shuffled", bool, false),
  /** The order everything at once stands in (the switch at its foot). */
  wallOrder: entry<WallOrder>("everything.order", oneOf(WALL_ORDERS), "color"),
  /** The order of the Collections page's shelves, one choice in its View menu. */
  /** The Boards page's order (its View menu). */
  boardOrder: entry<BoardSort>("boards.order", oneOf(BOARD_SORT_IDS), "edited"),
  /** For each library: since when its backups failed as the person was last told (BackupNote.tsx). */
  backupsTold: entry<string>("backups.told", (v) => (typeof v === "string" ? v : undefined), ""),
  /** Where the person was looking on the boards opened last (boards/lookedAt.ts). */
  boardsLookedAt: entry<readonly LookedAt[]>("boards.lookedAt", lookedAt, []),
  /** A board's PDF ends with the page that says who made what is in it. */
  boardCredits: entry<boolean>("boards.credits", bool, false),
  collectionOrder: entry<CollectionSort>("collections.order", oneOf(COLLECTION_SORT_IDS), "custom"),
  /**
   * The picture that stands for each collection once it has a few items, so that its mark is the same
   * after a launch: pairs of ids (`CollectionPictures`). Per library: `perLibrary`.
   */
  collectionMarks: entry<Picks>("collections.marks", picksOf(PICKS_MOST), []),
  /** The picture that stands for each kept search, in the same way (`SearchPictures`). */
  searchMarks: entry<SearchPicks>("searches.marks", picksOf(SEARCH_PICKS_MOST), []),
  /**
   * The ways in at the foot of a new library (shell/useFirstDays.tsx): true once it holds a dozen
   * items or they were closed. Per library: `perLibrary`.
   */
  firstDaysOver: entry<boolean>("notes.firstDaysOver", bool, false),
  /** Squurl from any app was offered: once, whatever became of it. */
  anyAppOffered: entry<boolean>("notes.anyAppOffered", bool, false),
  /** The line said once over a picture's text: true once it was closed. */
  imageTextSeen: entry<boolean>("notes.imageTextSeen", bool, false),
  /**
   * A library's recent searches: words and chips by id, newest first. Kept
   * under one key per library: read and write it through `perLibrary`.
   */
  recentSearches: entry<Search[]>("search.recent", recentSearches, []),
  /**
   * A library's recent colors: those that became a Color chip, newest first,
   * at most three. Per library, beside the recent searches: read and write it through `perLibrary`.
   */
  recentColors: entry<RGB24[]>("search.recentColors", recentColors, []),
  /**
   * What was opened last in a library, for the palette (palette/recent.ts): ids, newest first. Per
   * library, beside the recent searches: `perLibrary`.
   */
  recentOpened: entry<readonly string[]>("palette.recent", recentOpened, []),
  /**
   * Settings → General's Appearance: the whole app's (`HostServices.setAppearance`). A value a
   * newer build wrote shows "System" and is kept until the person chooses again.
   */
  appearance: entry<Appearance>("window.appearance", oneOf(APPEARANCES), "system"),
  /** Settings → General's Text size, in percent: the whole app's (`HostServices.setTextSize`). */
  textSize: entry<TextSize>("window.textSize", (v) => TEXT_SIZES.find((size) => size === v), 100),
  /**
   * What was passed over the last time the Inbox was sorted, to come last the next time. Per
   * library: `perLibrary`.
   */
  sortLater: entry<ItemID[]>("inbox.sortLater", itemIds, []),
  /**
   * Each watched folder's `added` at the last look, so what arrived while
   * Squurl was closed is said once; null before the first look. Per library: `perLibrary`.
   */
  arrivalsSeen: entry<Record<string, number> | null>("inbox.arrivalsSeen", seenCounts, null),
  /** The collection that new items go to, as it was last seen: `perLibrary`. */
  savesTo: entry<Named | null>("saves.to", named, null),
  /**
   * Rediscover's set for the day, how far the person has come in it, and what they met lately. A
   * part that cannot be read is dropped and the rest kept. Per library: `perLibrary`.
   */
  rediscover: entry<RediscoverKept>("rediscover.day", readKept, readKept(null)),
  /**
   * There was something to rediscover the last time, so its row is in the sidebar from the first
   * frame on. Per library: `perLibrary`.
   */
  rediscoverRow: entry<boolean>("rediscover.row", bool, false),
  /** The names of the folders that came in, for the Activity page (moves/names.ts): `perLibrary`. */
  brought: entry<readonly Brought[]>("moves.brought", brought, []),
} as const;

/** A preference as the host keeps it at the start (boot's call, before the first render). */
function storedAtStart<T>(preference: Preference<T>, host: HostPreferences | undefined): T {
  let stored: unknown;
  try {
    stored = host?.initial[preference.key];
  } catch {
    stored = undefined;
  }
  return readPreference(preference, typeof stored === "string" ? stored : undefined);
}
export const storedAppearance = (host: HostPreferences | undefined): Appearance =>
  storedAtStart(PREFERENCES.appearance, host);
export const storedTextSize = (host: HostPreferences | undefined): TextSize =>
  storedAtStart(PREFERENCES.textSize, host);

/** An entry kept once for each library: its key, a colon and the library's id, unchanged. */
export function perLibrary<T>(preference: Preference<T>, libraryId: string): Preference<T> {
  return { ...preference, key: `${preference.key}:${libraryId}` };
}

/** Stored text as the entry's value: the fallback when absent, not JSON, or refused. */
export function readPreference<T>(preference: Preference<T>, stored: string | undefined): T {
  if (stored === undefined) return preference.fallback;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return preference.fallback;
  }
  const kept = preference.check(value);
  return kept === undefined ? preference.fallback : kept;
}

/** The preferences of one mounted app: the host's at the start, every change since. */
export interface PreferenceStore {
  get(key: string): string | undefined;
  /** Holds for the run whatever the host does with it. */
  set(key: string, value: string): void;
  subscribe(listener: () => void): () => void;
}

export function createPreferenceStore(host?: HostPreferences): PreferenceStore {
  const values = new Map<string, string>();
  try {
    for (const [key, value] of Object.entries(host?.initial ?? {})) {
      if (typeof value === "string") values.set(key, value);
    }
  } catch {
    // Nothing usable from the host: the app starts with none.
  }
  const listeners = new Set<() => void>();
  return {
    get: (key) => values.get(key),
    set(key, value) {
      if (values.get(key) === value) return;
      values.set(key, value);
      for (const listener of [...listeners]) listener();
      try {
        host?.set(key, value);
      } catch {
        // Not remembered; it still holds for the run.
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const StoreContext = createContext<PreferenceStore | null>(null);
/** Outside an app (a lone component): one store for the run, kept nowhere. */
let loose: PreferenceStore | undefined;
function looseStore(): PreferenceStore {
  loose ??= createPreferenceStore();
  return loose;
}

/** Puts the host's preferences under everything inside it; App does this at its root. */
export function PreferencesProvider(props: {
  host: HostPreferences | undefined;
  children?: ReactNode;
}): ReactElement {
  const store = useMemo(() => createPreferenceStore(props.host), [props.host]);
  return createElement(StoreContext.Provider, { value: store }, props.children);
}

/** An entry's value (its fallback when nothing usable is stored), and a setter that keeps one. */
export function usePreference<T>(preference: Preference<T>): [T, (value: T) => void] {
  const store = useContext(StoreContext) ?? looseStore();
  const read = () => store.get(preference.key);
  const stored = useSyncExternalStore(store.subscribe, read, read);
  const value = useMemo(() => readPreference(preference, stored), [preference, stored]);
  const set = useCallback(
    (next: T) => store.set(preference.key, JSON.stringify(next)),
    [store, preference],
  );
  return [value, set];
}

/**
 * A library's recents: kept on this Mac, or (the samples opened at run time) held in memory only,
 * for that library, and never stored.
 */
export function useRecents<T>(pref: Preference<T>, keep: boolean): [T, (value: T) => void] {
  const [stored, store] = usePreference(pref);
  const [held, setHeld] = useState<{ key: string; value: T } | null>(null);
  const hold = useCallback((value: T) => setHeld({ key: pref.key, value }), [pref.key]);
  if (keep) return [stored, store];
  return [held?.key === pref.key ? held.value : pref.fallback, hold];
}
