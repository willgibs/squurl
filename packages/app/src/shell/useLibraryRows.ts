// What the core answers to the view (useLibraryView.ts): the live query, the grid's source, how far
// it has loaded, and the changes that reach it while it shows.
import type { ClosestAnswer, Item, ItemID, SimilarState } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type ItemQuery,
  type LibraryStore,
  type LikeAsk,
  type MissingFiles,
  SimilarQuery,
  type ViewQuery,
} from "@squurl/data";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import type { GridHandle } from "../grid/index.ts";
import type { GridSource } from "../grid/source.ts";
import { GRID_LOADING, type GridStatus, progressed } from "./firstFrame.ts";
import { useItemQuery } from "./hooks.ts";
import { checkedSource } from "./useMissingFiles.ts";

export interface LibraryRows {
  /** The live query; null outside the library, and until its effect has made it. */
  items: ItemQuery | null;
  source: GridSource<ItemID, Item> | null;
  status: GridStatus;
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

export function useLibraryRows(o: {
  client: CoreClient;
  store: LibraryStore | null;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  query: ViewQuery | null;
  /** What of it was searched for (`OrderedQuery.searched`). */
  searched: string;
  like: LikeAsk | null;
  /** What asks whether the files of loaded saves are there; read at each page. */
  files: () => MissingFiles | null;
}): LibraryRows {
  const { client, store, grid, like, files } = o;
  const items = useItemQuery(client, o.query, like);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read as the query changes, which is a render after the search did.
  const source = useMemo<LibraryRows["source"]>(
    () => items && { ...checkedSource(items, files), search: o.searched },
    [items, files],
  );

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
    // The grid does not have the rows in their newest order yet.
    let moved = false;
    const apply = () => {
      timer = undefined;
      const ctl = grid.current?.controller;
      if (!ctl) return;
      // Still laying out the first load: try again shortly with the latest rows.
      if (ctl.replaceRows(items.rows(), items.total, moved)) moved = false;
      else timer = setTimeout(apply, 100);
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
      clearTimeout(timer);
    };
  }, [items, grid]);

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
    source,
    status,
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
