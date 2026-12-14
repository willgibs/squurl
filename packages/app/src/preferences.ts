// The person's choices about how the window shows things, kept by the host
// (HostServices.preferences): one table of every preference the interface knows, and one hook.
// Nothing in the interface reads or writes a preference any other way.

import { ItemKindValues, type ItemSort, type RGB24 } from "@squurl/api/types";
import { DATE_RANGES, isDay, RECENT_COLORS_MAX, RECENT_MAX, type Search } from "@squurl/data";
import {
  createContext,
  createElement,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";
import * as z from "zod/mini";
import { APPEARANCES, type Appearance, type HostPreferences } from "./host.ts";
import { CARD_SIZES, type CardSize, ORDERS } from "./shell/views.ts";

/** One known preference: its key, what a stored value must be, and what shows without one. */
export interface Preference<T> {
  /** 1 to 80 characters, `^[a-z][A-Za-z0-9._:-]*$`: the Mac app refuses any other. */
  readonly key: string;
  /** Stored as JSON text; text that does not parse, or that this refuses, counts as absent. */
  readonly schema: z.ZodMiniType<T>;
  readonly fallback: T;
}

function entry<T>(key: string, schema: z.ZodMiniType<T>, fallback: NoInfer<T>): Preference<T> {
  return { key, schema, fallback };
}

const ID = z.string().check(z.maxLength(64));
const DAY = z.string().check(z.refine(isDay));
const COLOR = z.int().check(z.minimum(0), z.maximum(0xffffff));
const SEARCH_SCHEMA = z.object({
  words: z.string(),
  conditions: z.array(
    z.union([
      z.object({ type: z.literal("tag"), id: ID }),
      z.object({ type: z.literal("collection"), id: ID }),
      z.object({ type: z.literal("kinds"), kinds: z.array(z.enum(ItemKindValues)) }),
      z.object({ type: z.literal("added"), range: z.enum(DATE_RANGES) }),
      // Chosen dates (round 13): local days, either end open.
      z
        .object({ type: z.literal("added"), from: z.optional(DAY), to: z.optional(DAY) })
        .check(z.refine((o) => o.from !== undefined || o.to !== undefined)),
      z.object({ type: z.literal("untagged") }),
      // A color (round 14, R14-1 A).
      z.object({ type: z.literal("color"), color: COLOR }),
    ]),
  ),
});
/**
 * One stored search this build does not know (a later version's chip, a damaged entry) is left
 * out alone: the others are kept, so a new kind of chip never empties an older build's list.
 */
const RECENT_SCHEMA = z.pipe(
  z.array(z.unknown()),
  z.transform((list) =>
    list
      .flatMap((s) => {
        const parsed = SEARCH_SCHEMA.safeParse(s);
        return parsed.success ? [parsed.data] : [];
      })
      .slice(0, RECENT_MAX),
  ),
) as unknown as z.ZodMiniType<Search[]>;
const RECENT_COLORS_SCHEMA = z.pipe(
  z.array(z.unknown()),
  z.transform((list) =>
    list.filter((c): c is number => COLOR.safeParse(c).success).slice(0, RECENT_COLORS_MAX),
  ),
) as unknown as z.ZodMiniType<RGB24[]>;

/** Every preference the interface keeps. A lane that needs another adds its entry here. */
export const PREFERENCES = {
  /** The card size, as the View menu and the command palette offer it. */
  cardSize: entry<CardSize>("grid.cardSize", z.enum(CARD_SIZES), "medium"),
  /**
   * The rail hidden by hand (round 15, R15-1: the toggle, ⌃⌘S, View › Hide Sidebar). A value a
   * newer build wrote shows the rail and is kept until the person toggles.
   */
  railHidden: entry<boolean>("rail.hidden", z.boolean(), false),
  /** The library's order, one choice for every view (the View menu): the contract's `ItemSort`. */
  order: entry<ItemSort>("library.order", z.enum(ORDERS), "newest"),
  /** The line said once over a picture's text (round 12, board 2): true once it was closed. */
  imageTextSeen: entry<boolean>("notes.imageTextSeen", z.boolean(), false),
  /**
   * A library's recent searches (round 11, board 3): words and chips by id, newest first. Kept
   * under one key per library: read and write it through `perLibrary`.
   */
  recentSearches: entry<Search[]>("search.recent", RECENT_SCHEMA, []),
  /**
   * A library's recent colors (round 14, R14-1 A): those that became a Color chip, newest first,
   * at most three. Per library, beside the recent searches: read and write it through `perLibrary`.
   */
  recentColors: entry<RGB24[]>("search.recentColors", RECENT_COLORS_SCHEMA, []),
  /**
   * Settings → General's Appearance: the whole app's (`HostServices.setAppearance`). A value a
   * newer build wrote shows "System" and is kept until the person chooses again.
   */
  appearance: entry<Appearance>("window.appearance", z.enum(APPEARANCES), "system"),
  /**
   * Each watched folder's `added` at the last look (round 17, R17-2 d), so what arrived while
   * Squurl was closed is said once; null before the first look. Per library: `perLibrary`.
   */
  arrivalsSeen: entry<Record<string, number> | null>(
    "inbox.arrivalsSeen",
    z.nullable(z.record(z.string(), z.number())),
    null,
  ),
} as const;

/** The stored appearance as the host keeps it at the start (boot's call, before the first render). */
export function storedAppearance(host: HostPreferences | undefined): Appearance {
  let stored: unknown;
  try {
    stored = host?.initial[PREFERENCES.appearance.key];
  } catch {
    stored = undefined;
  }
  return readPreference(PREFERENCES.appearance, typeof stored === "string" ? stored : undefined);
}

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
  const parsed = preference.schema.safeParse(value);
  return parsed.success ? parsed.data : preference.fallback;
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
