// The search as the window holds it: the words in the field, the kinds, the chips beside the
// words, the filter they make, and the recent searches kept on this Mac for each library.
import type { ItemFilter, ItemKind } from "@squurl/api/types";
import {
  addCondition,
  type Catalog,
  type Condition,
  colorOf,
  conditionsFilter,
  fitSearches,
  liveSearches,
  remember,
  rememberColor,
  removeCondition,
  type Search,
  type SearchClock,
  sameSearch,
  searchWords,
} from "@squurl/data";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fullName } from "../collections/names.ts";
import { PREFERENCES, perLibrary, useRecents } from "../preferences.ts";
import { useDebounced } from "./hooks.ts";
import { tagName } from "./labels.ts";
import type { SearchConditions } from "./SearchCapsule.tsx";
import { collectionOf, kindsOffered, placeName, type ViewId } from "./views.ts";

/** The preference store's limit for one value, in bytes of UTF-8. */
const VALUE_MAX = 16_384;

/** How often the day is looked at. */
const LOOK_MS = 60_000;
/** The day it is here, and where that is: "Wed Dec 23 2026 Europe/Paris". */
const dayHere = () =>
  `${new Date().toDateString()} ${new Intl.DateTimeFormat().resolvedOptions().timeZone}`;

/**
 * What `dayHere` says, followed for as long as the window stands open. Looked at each minute and
 * when the person comes back to the window, not waited for until midnight: a wait stands still
 * while the Mac sleeps, and another time zone has its midnight elsewhere.
 */
function useDay(): string {
  const [day, setDay] = useState(dayHere);
  useEffect(() => {
    const look = () => setDay(dayHere());
    const timer = setInterval(look, LOOK_MS);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return day;
}

/** The search's clock (stories pin it): now, and the time zone and locale dates are read by. */
export interface SearchClockOptions {
  now?: () => Date;
  timeZone?: string;
  locale?: string;
}

/** The day by such a clock, read now. */
export const readClock = (c: SearchClockOptions | undefined): SearchClock => ({
  now: c?.now?.() ?? new Date(),
  ...(c?.timeZone ? { timeZone: c.timeZone } : {}),
  ...(c?.locale ? { locale: c.locale } : {}),
});

/** One whole search. The kinds are apart from the other conditions: the View menu holds them too. */
export interface ViewSearch {
  /** The words as typed. */
  words: string;
  kinds: readonly ItemKind[];
  /** The chips, with no `kinds` among them. */
  chips: readonly Condition[];
}

export const NO_SEARCH: ViewSearch = { words: "", kinds: [], chips: [] };

/** A search as it is remembered and as the palette runs it, whose conditions hold the kinds. */
export function viewSearch(s: Search): ViewSearch {
  const k = s.conditions.find((c) => c.type === "kinds");
  return {
    words: s.words,
    kinds: k?.type === "kinds" ? k.kinds : [],
    chips: s.conditions.filter((c) => c.type !== "kinds"),
  };
}

export interface SearchState extends ViewSearch {
  /** The words the core is asked: once typing rests, without a typed form still being written. */
  text: string;
  /** The chips' part of the filter. */
  filter: ItemFilter;
  /** The words rest, and `text` is what they come to. */
  rests: boolean;
  /** Replaces the whole search, which is asked at once. `asWords`: no typed form is read in it. */
  set(search: ViewSearch, asWords?: boolean): void;
  setWords(words: string): void;
  setKinds(kinds: readonly ItemKind[]): void;
  /** Adds a chip to those there now, in the place of one it excludes (one color, one "Like"). */
  add(chip: Condition): void;
  remove(chip: Condition): void;
  /** What the toolbar's search field is given. */
  props: SearchConditions;
}

export function useSearchConditions(o: {
  initial: ViewSearch;
  libraryId: string | undefined;
  /** False for the samples: their recent searches and colors are never stored. */
  keepRecents?: boolean;
  tags: readonly { id: string; name: string; itemCount: number }[];
  collections: readonly { id: string; name: string; itemCount: number }[];
  /** The library holds a post. */
  posts: boolean;
  view: ViewId;
  onView(view: ViewId): void;
  /** Puts the focus in the search field, after its content was changed from outside it. */
  focusSearch(): void;
  clock?: SearchClockOptions | undefined;
}): SearchState {
  const [words, setWords] = useState(o.initial.words);
  /** The words a whole search was set with: only typing waits for a rest. */
  const [given, setGiven] = useState(o.initial.words);
  const [kinds, setKinds] = useState(o.initial.kinds);
  const [chips, setChipsNow] = useState(o.initial.chips);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const day = useDay();
  const c = o.clock;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `day` reads the clock again.
  const clock = useMemo(() => readClock(c), [c, day]);
  // `day` works the ranges out again: the clock is read again on each new one.
  const filter = useMemo(() => conditionsFilter(chips, clock), [chips, clock]);
  const catalog = useMemo<Catalog>(
    () => ({
      tags: o.tags.map((t) => ({ id: t.id as never, name: tagName(t), count: t.itemCount })),
      collections: o.collections.map((c) => ({
        id: c.id as never,
        name: fullName(c),
        count: c.itemCount,
      })),
      kinds: kindsOffered(o.posts).map((k) => ({ id: k.id, name: k.label })),
    }),
    [o.tags, o.collections, o.posts],
  );
  const pref = useMemo(
    () => perLibrary(PREFERENCES.recentSearches, o.libraryId ?? "none"),
    [o.libraryId],
  );
  const [stored, store] = useRecents(pref, o.keepRecents !== false);
  const recent = useMemo(() => liveSearches(stored, catalog), [stored, catalog]);
  const { onView, focusSearch, view, libraryId } = o;
  // Recent colors: each color that becomes the Color chip, by any way in, goes first.
  const colorsPref = useMemo(
    () => perLibrary(PREFERENCES.recentColors, o.libraryId ?? "none"),
    [o.libraryId],
  );
  const [recentColors, storeColors] = useRecents(colorsPref, o.keepRecents !== false);
  // Read by what outlives a render: a chip is added to the chips there when it is added.
  const now = useRef({ chips, recentColors });
  now.current = { chips, recentColors };
  const setChips = useCallback(
    (list: readonly Condition[]) => {
      const color = colorOf(list);
      const was = now.current;
      setChipsNow(list);
      if (color === null || color === colorOf(was.chips) || !libraryId) return;
      const next = rememberColor(was.recentColors, color);
      if (JSON.stringify(next) !== JSON.stringify(was.recentColors)) storeColors(next);
    },
    [libraryId, storeColors],
  );
  const add = useCallback(
    (chip: Condition) => setChips(addCondition(now.current.chips, chip)),
    [setChips],
  );
  const remove = useCallback(
    (chip: Condition) => setChips(removeCondition(now.current.chips, chip)),
    [setChips],
  );
  const set = useCallback(
    (s: ViewSearch, asWords = false) => {
      setWords(s.words);
      setGiven(s.words);
      setDismissed(asWords ? s.words : null);
      setKinds(s.kinds);
      setChips(s.chips);
    },
    [setChips],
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
  // What was opened last (palette/recent.ts) goes with them: both say what the person was at.
  const [, storeOpened] = useRecents(
    useMemo(() => perLibrary(PREFERENCES.recentOpened, o.libraryId ?? "none"), [o.libraryId]),
    o.keepRecents !== false,
  );
  const onForgetAll = useCallback(() => {
    store([]);
    storeOpened([]);
  }, [store, storeOpened]);
  const props = useMemo<SearchConditions>(
    () => ({
      chips,
      onChips: setChips,
      catalog,
      place: placeName(view, scope ?? "the library"),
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
        set(viewSearch(s));
        focusSearch();
      },
      onClearAll: () => {
        set(NO_SEARCH);
        focusSearch();
      },
    }),
    [
      chips,
      catalog,
      view,
      scope,
      onView,
      recent,
      recentColors,
      setChips,
      set,
      dismissed,
      onRemember,
      onForget,
      onForgetAll,
      clock,
      focusSearch,
    ],
  );
  // The core never sees a typed form still being written; Escape keeps it as words.
  const debounced = useDebounced(words, 150);
  const latest = words === given ? given : debounced;
  const rests = words.trim() === "" || latest === words;
  const raw = words.trim() === "" ? "" : latest;
  const asked = raw !== "" && raw === dismissed ? raw : searchWords(raw, catalog);
  const text = asked.trim() === "" ? "" : asked;
  return {
    words,
    kinds,
    chips,
    text,
    rests,
    filter,
    set,
    setWords,
    setKinds,
    add,
    remove,
    props,
  };
}
