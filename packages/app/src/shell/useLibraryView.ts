// Where the window is and what it asks the library for: the mode, the library's view, the search
// and the order. Everything that moves the window calls `go`; what the core answers is
// useLibraryRows.ts.
import type { BoardID, ItemID, ItemSort } from "@squurl/api/types";
import type { LibrarySnapshot } from "@squurl/data";
import { useCallback, useRef, useState } from "react";
import { type OrderedQuery, useOrderedQuery } from "./useOrderedQuery.ts";
import {
  NO_SEARCH,
  type SearchClockOptions,
  type SearchState,
  useSearchConditions,
  type ViewSearch,
} from "./useSearchConditions.tsx";
import { type Mode, searchOf, type ViewId } from "./views.ts";

const NONE: never[] = [];

/** What to do with saves in the grid once it holds them (useReveal.ts does it). */
export interface Reveal {
  /** Opened in the focused view, from its card. */
  open?: ItemID | undefined;
  /** Selected and scrolled to. */
  show?: ItemID | undefined;
  /** Selected. */
  select?: readonly ItemID[];
}

/** Where to go. What is left out stays as it is. */
export interface Destination {
  mode?: Mode;
  /** A view is the library's: naming one goes to the library. */
  view?: ViewId;
  search?: ViewSearch;
  /** Its words are a name somebody gave: no typed form is read in them. */
  asWords?: boolean;
  /** The order the search was kept with; it begins in its own without one. */
  sort?: ItemSort | undefined;
  /** A board over whatever else shows. Going anywhere without naming one closes the one that is. */
  board?: BoardID | null;
  /** Done once the items there have loaded. */
  reveal?: Reveal;
}

/** With what the core is asked: null outside the library. */
export interface LibraryView extends OrderedQuery {
  mode: Mode;
  /** The library's view, kept while another mode shows. */
  view: ViewId;
  /** The board that is open over the page, or null. */
  board: BoardID | null;
  go(to: Destination): void;
  /** The page that shows is another view's from now on: nothing in it moves, and nothing closes. */
  become(view: ViewId): void;
  /**
   * Goes up with each `go`: what lies over the page (Rediscover) makes way. Not when a board
   * closes, which shows the page it was over.
   */
  visits: number;
  /**
   * What the last `go` with something to reveal left to do on arrival, once the window has gone there;
   * null before that. It waits until it is `done`.
   */
  toReveal(): Reveal | null;
  revealed(): void;
  search: SearchState;
}

export function useLibraryView(o: {
  initial: { mode?: Mode; view?: ViewId; board?: BoardID; search: ViewSearch };
  snap: LibrarySnapshot | null;
  /** False for the samples: their recent searches and colors are never stored. */
  keepRecents: boolean;
  /** The library holds a post. */
  posts: boolean;
  focusSearch(): void;
  clock?: SearchClockOptions | undefined;
}): LibraryView {
  const [mode, setMode] = useState<Mode>(o.initial.mode ?? "library");
  const [view, setView] = useState<ViewId>(o.initial.view ?? "all");
  const [board, setBoard] = useState<BoardID | null>(o.initial.board ?? null);
  const [came, setCame] = useState(0);
  const showView = useCallback((v: ViewId) => {
    setCame((n) => n + 1);
    setView(v);
    setMode("library");
    setBoard(null);
  }, []);
  const search = useSearchConditions({
    initial: o.initial.search,
    libraryId: o.snap?.info?.id,
    keepRecents: o.keepRecents,
    tags: o.snap?.tags ?? NONE,
    collections: o.snap?.collections ?? NONE,
    posts: o.posts,
    view,
    onView: showView,
    focusSearch: o.focusSearch,
    clock: o.clock,
  });

  // Not state: it is taken by the grid's own report that a view has loaded, and draws nothing.
  const waiting = useRef<{ what: Reveal; visit: number } | null>(null);
  const setSearch = search.set;
  const [visits, setVisits] = useState(0);
  const lastVisit = useRef(0);
  // A kept search with a condition this version cannot read finds nothing, as the core says of it:
  // the chips that can be read would find more than was asked for.
  const kept = searchOf(view);
  const newer = kept ? o.snap?.searches.find((s) => s.id === kept && s.newer)?.filter : undefined;
  const ordered = useOrderedQuery(search, view, mode === "library", came, newer);
  const { begin } = ordered;
  const shown = useRef(view);
  shown.current = view;
  const go = useCallback(
    (to: Destination) => {
      const closes = to.board === null && Object.keys(to).length === 1;
      if (!closes) setVisits(++lastVisit.current);
      if (to.reveal) waiting.current = { what: to.reveal, visit: lastVisit.current };
      if (to.view) showView(to.view);
      if (to.mode) setMode(to.mode);
      // What a kept search asks for belongs to it, and stays behind with it.
      const leaves = to.view && to.view !== shown.current && searchOf(shown.current) !== null;
      const next = to.search ?? (leaves ? NO_SEARCH : undefined);
      const kept = to.view !== undefined && searchOf(to.view) !== null;
      if (next) setSearch(next, kept || to.asWords);
      if (next && (kept || leaves)) begin(next.chips, to.sort);
      setBoard(to.board ?? null);
    },
    [showView, setSearch, begin],
  );
  // The view that is left still tells of its rows until the next is drawn: they are not what was meant.
  const toReveal = () => {
    const to = waiting.current;
    return to && to.visit <= visits ? to.what : null;
  };
  const revealed = useCallback(() => {
    waiting.current = null;
  }, []);

  return {
    mode,
    view,
    board,
    go,
    become: setView,
    visits,
    toReveal,
    revealed,
    search,
    ...ordered,
  };
}
