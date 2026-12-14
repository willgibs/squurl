// The search's conditions as the shell holds them (round 11, board 3): the chips beside the
// words, the filter they make, and the recent searches kept on this Mac for each library.
import type { CollectionID, ItemFilter, ItemKind, RGB24 } from "@squurl/api/types";
import {
  type Catalog,
  type Condition,
  colorOf,
  conditionsFilter,
  fitSearches,
  liveSearches,
  remember,
  rememberColor,
  type Search,
  type SearchClock,
  sameSearch,
} from "@squurl/data";
import { RailMosaic } from "@squurl/ui";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fullName } from "../collections/names.ts";
import { PREFERENCES, type Preference, perLibrary, usePreference } from "../preferences.ts";
import { tagName } from "./labels.ts";
import type { SearchConditions } from "./SearchCapsule.tsx";
import { collectionOf, KINDS, type ViewId } from "./views.ts";

/** The preference store's limit for one value, in bytes of UTF-8 (lane PF1). */
const VALUE_MAX = 16_384;
const EMPTY = "var(--sq-fill-control)";
const hex = (c: RGB24 | null | undefined) =>
  c === null || c === undefined ? EMPTY : `#${c.toString(16).padStart(6, "0")}`;

/** A number that changes at each midnight while `on`: a date range is worked out again. */
function useDay(on: boolean): number {
  const [day, setDay] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new day waits for the next.
  useEffect(() => {
    if (!on) return;
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const t = setTimeout(() => setDay((d) => d + 1), next - now.getTime() + 1000);
    return () => clearTimeout(t);
  }, [on, day]);
  return day;
}

/** The search's clock (stories pin it): now, and the time zone and locale dates are read by. */
export interface SearchClockOptions {
  now?: () => Date;
  timeZone?: string;
  locale?: string;
}

export interface SearchConditionsState {
  chips: readonly Condition[];
  setChips(list: Condition[]): void;
  /** The conditions' part of the filter (kinds go their own way, as lane VB built). */
  filter: ItemFilter;
  props: SearchConditions;
}

/**
 * A library's recents: kept on this Mac, or (the samples opened at run time, decision 12 of the
 * first launch) held in memory only, for that library, and never stored.
 */
function useRecents<T>(pref: Preference<T>, keep: boolean): [T, (value: T) => void] {
  const [stored, store] = usePreference(pref);
  const [held, setHeld] = useState<{ key: string; value: T } | null>(null);
  const hold = useCallback((value: T) => setHeld({ key: pref.key, value }), [pref.key]);
  if (keep) return [stored, store];
  return [held?.key === pref.key ? held.value : pref.fallback, hold];
}

export function useSearchConditions(o: {
  initial: readonly Condition[] | undefined;
  libraryId: string | undefined;
  /** False for the samples: their recent searches and colors are never stored. */
  keepRecents?: boolean;
  tags: readonly { id: string; name: string; itemCount: number }[];
  collections: readonly { id: string; name: string; itemCount: number }[];
  mosaics: ReadonlyMap<CollectionID, readonly (RGB24 | null)[]>;
  view: ViewId;
  onView(view: ViewId): void;
  search: string;
  setSearch(text: string): void;
  setKinds(kinds: readonly ItemKind[]): void;
  focusSearch(): void;
  clock?: SearchClockOptions | undefined;
}): SearchConditionsState {
  const [chips, setChipsNow] = useState<readonly Condition[]>(o.initial ?? []);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const day = useDay(chips.some((c) => c.type === "added"));
  const c = o.clock;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `day` reads the clock again.
  const clock = useMemo<SearchClock>(
    () => ({
      now: c?.now?.() ?? new Date(),
      ...(c?.timeZone ? { timeZone: c.timeZone } : {}),
      ...(c?.locale ? { locale: c.locale } : {}),
    }),
    [c, day],
  );
  // `day` works the ranges out again: the clock is read again at each midnight.
  const filter = useMemo(() => conditionsFilter(chips, clock), [chips, clock]);
  const catalog = useMemo<Catalog>(
    () => ({
      tags: o.tags.map((t) => ({ id: t.id as never, name: tagName(t), count: t.itemCount })),
      collections: o.collections.map((c) => ({
        id: c.id as never,
        name: fullName(c),
        count: c.itemCount,
      })),
      kinds: KINDS.map((k) => ({ id: k.id, name: k.label })),
    }),
    [o.tags, o.collections],
  );
  const pref = useMemo(
    () => perLibrary(PREFERENCES.recentSearches, o.libraryId ?? "none"),
    [o.libraryId],
  );
  const [stored, store] = useRecents(pref, o.keepRecents !== false);
  const recent = useMemo(() => liveSearches(stored, catalog), [stored, catalog]);
  const { mosaics, onView, setSearch, setKinds, focusSearch, view, libraryId } = o;
  // Recent colors (round 14): each color that becomes the Color chip, by any way in, goes first.
  const colorsPref = useMemo(
    () => perLibrary(PREFERENCES.recentColors, o.libraryId ?? "none"),
    [o.libraryId],
  );
  const [recentColors, storeColors] = useRecents(colorsPref, o.keepRecents !== false);
  const now = useRef({ chips, recentColors });
  now.current = { chips, recentColors };
  const setChips = useCallback(
    (list: Condition[]) => {
      const color = colorOf(list);
      const was = now.current;
      setChipsNow(list);
      if (color === null || color === colorOf(was.chips) || !libraryId) return;
      const next = rememberColor(was.recentColors, color);
      if (JSON.stringify(next) !== JSON.stringify(was.recentColors)) storeColors(next);
    },
    [libraryId, storeColors],
  );
  const scopeId = collectionOf(view);
  const scope = scopeId ? (catalog.collections.find((c) => c.id === scopeId)?.name ?? null) : null;

  const onRemember = useCallback(
    (s: Search) => {
      if (!libraryId) return;
      const next = fitSearches(remember(recent, s), VALUE_MAX);
      if (JSON.stringify(next) !== JSON.stringify(stored)) store(next);
    },
    [libraryId, recent, stored, store],
  );
  const onForget = useCallback(
    (s: Search) => store(stored.filter((x) => !sameSearch(x, s))),
    [stored, store],
  );
  const onForgetAll = useCallback(() => store([]), [store]);
  const markOf = useCallback(
    (id: CollectionID): ReactNode => {
      const m = mosaics.get(id) ?? [];
      return <RailMosaic colors={[hex(m[0]), hex(m[1]), hex(m[2]), hex(m[3])]} />;
    },
    [mosaics],
  );
  const props = useMemo<SearchConditions>(
    () => ({
      chips,
      onChips: setChips,
      catalog,
      markOf,
      scope,
      onClearScope: () => onView("all"),
      recent,
      recentColors,
      dismissed,
      onDismissed: setDismissed,
      onRemember,
      onForget,
      onForgetAll,
      clock,
      onRestore: (s) => {
        setSearch(s.words);
        setChips(s.conditions.filter((c) => c.type !== "kinds"));
        const k = s.conditions.find((c) => c.type === "kinds");
        setKinds(k?.type === "kinds" ? k.kinds : []);
        focusSearch();
      },
      onClearAll: () => {
        setSearch("");
        setChips([]);
        setKinds([]);
        focusSearch();
      },
    }),
    [
      chips,
      catalog,
      markOf,
      scope,
      onView,
      recent,
      recentColors,
      setChips,
      dismissed,
      onRemember,
      onForget,
      onForgetAll,
      clock,
      setSearch,
      setKinds,
      focusSearch,
    ],
  );
  return { chips, setChips, filter, props };
}
