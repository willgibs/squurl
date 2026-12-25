// What the core answers to the view (useLibraryView.ts): the live query, the grid's source, how far
// it has loaded, and the changes that reach it while it shows.
import type { ClosestAnswer, Item, ItemID, SimilarState } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type ItemQuery,
  type LibraryStore,
  type LikeAsk,
  SimilarQuery,
  type ViewQuery,
} from "@squurl/data";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import type { GridHandle } from "../grid/index.ts";
import type { GridSource } from "../grid/source.ts";
import { GRID_LOADING, type GridStatus, progressed, waitingForRows } from "./firstFrame.ts";
import { useItemQuery } from "./hooks.ts";
import { checkedSource, type FileCheck } from "./useMissingFiles.ts";

export interface LibraryRows {
  /** The live query; null outside the library, and until its effect has made it. */
  items: ItemQuery | null;
  /** What `status` answers, as `askedOf` says it: an answer to another search is none to this. */
  asked: string;
  /** It answers what the window asks for now, not still what it asked for before. */
  isCurrent: boolean;
  source: GridSource<ItemID, Item> | null;
  status: GridStatus;
  /** The rows are those of what is searched for now, not still of the search before it. */
  answered: boolean;
  error: unknown;
  /** How much of a "More Like This" the core gave, once it has answered. */
  likeAnswer: { state: SimilarState; got: number; asked: number } | null;
  /** How the core took words that no item has together; null for matches. It speaks of the rows. */
  closest: ClosestAnswer | null;
  /** The grid's own reports. */
  onProgress(loaded: number, total: number): void;
  onError(error: unknown): void;
  /** Loads on after an error; nothing without one. */
  retry(): void;
}

/** What a query asks for, to tell one from another; its order is no part of it. */
export const askedOf = (query: ViewQuery | null, like: LikeAsk | null): string =>
  JSON.stringify([query?.filter ?? null, like?.id ?? null]);

/** About as many as a window shows at once. */
const FIRST_SCREEN = 24;
/** The longest they wait, ms: the core copies on meanwhile, and the line says so. */
const PREVIEWS_WAIT_MS = 1500;

export function useLibraryRows(o: {
  client: CoreClient;
  store: LibraryStore | null;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  query: ViewQuery | null;
  /** What of it was searched for (`OrderedQuery.searched`). */
  searched: string;
  like: LikeAsk | null;
  /** What asks whether the files of loaded saves are there; read at each page. */
  files: FileCheck["files"];
}): LibraryRows {
  const { client, store, grid, like, files } = o;
  const items = useItemQuery(client, o.query, like);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read as the query changes, which is a render after the search did.
  const source = useMemo<LibraryRows["source"]>(
    () => items && { ...checkedSource(items, files), search: o.searched },
    [items, files],
  );

  const now = askedOf(o.query, like);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as for the source.
  const asked = useMemo(() => now, [items]);

  // The loading belongs to one query: another starts from nothing, in the same render.
  const [load, setLoad] = useState<Load>(() => starting(items));
  const { status, error } = load.items === items ? load : starting(items);
  const change = (next: (now: Load) => Load) =>
    setLoad((l) => next(l.items === items ? l : starting(items)));

  const [likeAnswer, setLikeAnswer] = useState<LibraryRows["likeAnswer"]>(null);
  useEffect(() => {
    setLikeAnswer(null);
    if (!(items instanceof SimilarQuery)) return;
    return items.subscribeState(() => {
      if (items.state)
        setLikeAnswer({ state: items.state, got: items.got, asked: items.like.limit });
    });
  }, [items]);
  // What was said stays until the next search is answered, as its line would blink at every letter.
  const [closest, setClosest] = useState<ClosestAnswer | null>(null);
  useEffect(() => {
    // Drawn at once: the rows it speaks of are laid out under it, and not first where it will be.
    return items?.subscribeClosest(() => flushSync(() => setClosest(items.closest)));
  }, [items]);
  // The limit is not part of the query: "Show 50 More" asks again in place.
  useEffect(() => {
    if (items instanceof SimilarQuery && like) void items.more(like.limit);
  }, [items, like]);

  // Rows the core changed after the first load replace the grid's rows in place.
  useEffect(() => {
    if (!items) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The first pictures of a folder wait for their previews, so that pictures come and not tiles.
    const previews = new Set<ItemID>();
    let until = 0;
    // What the person did here shows at once wherever they are; what comes by itself does not move
    // what they look at (`replaceRows`). A move is theirs too, but goes on without their hand.
    const own = new Set<ItemID>();
    let ownMany = false;
    const offChanges = store?.onItemsChanged((c) => {
      if (c.media) {
        if (store.inMove) for (const id of c.itemIds) previews.add(id);
      } else if (c.atOnce && !store.inMove) {
        ownMany ||= c.truncated;
        for (const id of c.itemIds) own.add(id);
      }
    });
    const others = (id: ItemID) => !ownMany && !own.has(id);
    const early = (ctl: GridHandle<ItemID, Item>["controller"]): boolean => {
      if (!store?.inMove || ctl.scrollTop > 0 || until < 0 || ctl.rows.count === 0) return false;
      const news = items
        .rows()
        .slice(0, FIRST_SCREEN)
        .filter(([id]) => ctl.rows.indexOf(id) < 0);
      if (news.length < FIRST_SCREEN / 2) return false;
      until ||= performance.now() + PREVIEWS_WAIT_MS;
      const ready = news.filter(([id]) => previews.has(id)).length;
      if (ready < news.length * 0.9 && performance.now() < until) return true;
      until = -1;
      return false;
    };
    // The grid does not have the rows in their newest order yet.
    let moved = false;
    const apply = () => {
      timer = undefined;
      const ctl = grid.current?.controller;
      if (!ctl) return;
      if (!store?.inMove) until = 0;
      if (early(ctl)) {
        timer = setTimeout(apply, 50);
        return;
      }
      // Still laying out the first load: try again shortly with the latest rows.
      if (ctl.replaceRows(items.rows(), items.total, moved, others)) {
        moved = false;
        ownMany = false;
      } else timer = setTimeout(apply, 100);
    };
    const off = items.subscribe((_rows, _total, only, reordered) => {
      if (reordered) moved = true;
      // A few rows in their places, unless the grid still waits for every row.
      if (only && timer === undefined && grid.current?.controller.changeRows(only)) return;
      clearTimeout(timer);
      apply();
    });
    return () => {
      off();
      offChanges?.();
      clearTimeout(timer);
    };
  }, [items, store, grid]);

  // Changes from any client: the view reads what they can have touched, the grid the records.
  useEffect(() => {
    if (!store || !items) return;
    return store.onItemsChanged((c) => {
      items.changed(c);
      // A truncated change lists only some of the items it touched: any record may be stale.
      grid.current?.controller.invalidateRecords(c.truncated ? "all" : c.itemIds);
    });
  }, [store, items, grid]);

  return {
    items,
    asked,
    isCurrent: items !== null && asked === now,
    source,
    status,
    answered: source?.search === o.searched && !waitingForRows(status),
    error,
    likeAnswer,
    closest,
    onProgress: (loaded, total) =>
      change((l) => {
        const next = progressed(l.status, loaded, total);
        return next === l.status ? l : { ...l, status: next };
      }),
    onError: (e) => change((l) => ({ ...l, status: { ...l.status, state: "error" }, error: e })),
    retry: () => {
      if (!error) return;
      change((l) => ({ ...l, status: { ...l.status, state: "loading" }, error: null }));
      grid.current?.retry();
    },
  };
}

interface Load {
  items: ItemQuery | null;
  status: GridStatus;
  error: unknown;
}

const starting = (items: ItemQuery | null): Load => ({ items, status: GRID_LOADING, error: null });
