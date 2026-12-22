// Where the window is and what it asks the library for: the mode, the library's view, the search
// and the order. Everything that moves the window calls `go`; what the core answers is
// useLibraryRows.ts.
import type { BoardID, ItemID, ItemSort, RGB24 } from "@squurl/api/types";
import {
  colorOf,
  LIKE_FIRST,
  type LibrarySnapshot,
  type LikeAsk,
  likeOf,
  type ViewQuery,
} from "@squurl/data";
import { useCallback, useMemo, useRef, useState } from "react";
import { PREFERENCES, usePreference } from "../preferences.ts";
import {
  type SearchClockOptions,
  type SearchState,
  useSearchConditions,
  type ViewSearch,
} from "./useSearchConditions.tsx";
import {
  type ColorSort,
  colorOrder,
  type Mode,
  queryFor,
  type ViewId,
  type ViewOrder,
} from "./views.ts";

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
  /** A board over whatever else shows. Going anywhere without naming one closes the one that is. */
  board?: BoardID | null;
  /** Done once the items there have loaded. */
  reveal?: Reveal;
}

export interface LibraryView {
  mode: Mode;
  /** The library's view, kept while another mode shows. */
  view: ViewId;
  /** The board that is open over the page, or null. */
  board: BoardID | null;
  go(to: Destination): void;
  /**
   * Goes up with each `go`: what lies over the page (Rediscover) makes way. Not when a board
   * closes, which shows the page it was over.
   */
  visits: number;
  /** What the last `go` left to do on arrival; taken once. */
  takeReveal(): Reveal | null;
  search: SearchState;
  /** The order as the View menu shows it: under a "Like" or a Color chip, that chip's own. */
  order: ViewOrder;
  setOrder(order: ViewOrder): void;
  /** A "Like" chip rules the order ("Most Alike" is offered); else a Color chip ("Closest Color"). */
  alike: boolean;
  closest: boolean;
  /** Shows the pictures most like this one, as a search. */
  showLike(id: ItemID): void;
  showColor(color: RGB24): void;
  /** Asks for more of the pictures like one ("Show 50 More"). */
  setLikeLimit(limit: number): void;
  /** What the core is asked: null outside the library. */
  query: ViewQuery | null;
  /** The picture whose likes are asked for, or null. */
  like: LikeAsk | null;
}

export function useLibraryView(o: {
  initial: { mode?: Mode; view?: ViewId; board?: BoardID; search: ViewSearch };
  snap: LibrarySnapshot | null;
  /** False for the samples: their recent searches and colors are never stored. */
  keepRecents: boolean;
  focusSearch(): void;
  clock?: SearchClockOptions | undefined;
}): LibraryView {
  const [mode, setMode] = useState<Mode>(o.initial.mode ?? "library");
  const [view, setView] = useState<ViewId>(o.initial.view ?? "all");
  const [board, setBoard] = useState<BoardID | null>(o.initial.board ?? null);
  const showView = useCallback((v: ViewId) => {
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
    view,
    onView: showView,
    focusSearch: o.focusSearch,
    clock: o.clock,
  });

  // Not state: it is taken by the grid's own report that a view has loaded, and draws nothing.
  const waiting = useRef<Reveal | null>(null);
  const setSearch = search.set;
  const [visits, setVisits] = useState(0);
  const go = useCallback(
    (to: Destination) => {
      const closes = to.board === null && Object.keys(to).length === 1;
      if (!closes) setVisits((n) => n + 1);
      if (to.reveal) waiting.current = to.reveal;
      if (to.view) showView(to.view);
      if (to.mode) setMode(to.mode);
      if (to.search) setSearch(to.search);
      setBoard(to.board ?? null);
    },
    [showView, setSearch],
  );
  const takeReveal = useCallback(() => {
    const r = waiting.current;
    waiting.current = null;
    return r;
  }, []);

  // One order for every view of the library, remembered. A "Like" and a Color chip each bring one
  // of their own: another order chosen under a chip re-sorts that chip's set and leaves the
  // remembered order alone, and a new picture or color starts nearest first again.
  const [stored, setStored] = usePreference(PREFERENCES.order);
  const likeId = likeOf(search.chips);
  const color = colorOf(search.chips);
  const [colorSort, setColorSort] = useState<ColorSort | null>(null);
  // Removing the chip forgets its order: the same color again starts nearest first.
  if (color === null && colorSort !== null) setColorSort(null);
  const chipOrder = colorOrder(search.chips, colorSort);
  const sent: ItemSort = chipOrder ?? stored;
  const [likeAsk, setLikeAsk] = useState<LikeAsk | null>(null);
  const like = useMemo<LikeAsk | null>(
    () =>
      likeId === null
        ? null
        : likeAsk?.id === likeId
          ? likeAsk
          : { id: likeId, limit: LIKE_FIRST, sort: null },
    [likeId, likeAsk],
  );
  const setOrder = useCallback(
    (order: ViewOrder) => {
      if (like) setLikeAsk({ ...like, sort: order === "alike" ? null : order });
      else if (color !== null)
        setColorSort({ color, sort: order === "alike" ? "nearest_color" : order });
      else if (order !== "alike") setStored(order);
    },
    [like, color, setStored],
  );
  const setLikeLimit = (limit: number) => like && setLikeAsk({ ...like, limit });

  const { add } = search;
  const showLike = useCallback(
    (id: ItemID) => {
      setLikeAsk({ id, limit: LIKE_FIRST, sort: null });
      add({ type: "like", id });
    },
    [add],
  );
  const showColor = useCallback((color: RGB24) => add({ type: "color", color }), [add]);

  const { text, kinds, filter } = search;
  const query = useMemo(
    () => (mode === "library" ? queryFor(view, text, sent, kinds, filter) : null),
    [mode, view, text, sent, kinds, filter],
  );
  return {
    mode,
    view,
    board,
    go,
    visits,
    takeReveal,
    search,
    order: like ? (like.sort ?? "alike") : sent,
    setOrder,
    alike: like !== null,
    closest: chipOrder !== null,
    showLike,
    showColor,
    setLikeLimit,
    query,
    like,
  };
}
