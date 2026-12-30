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
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { GridHandle } from "../grid/index.ts";
import type { GridSource } from "../grid/source.ts";
import type { OpenRun, Runs } from "../runs/runs.ts";
import { GRID_LOADING, type GridStatus, progressed, waitingForRows } from "./firstFrame.ts";
import { HEAD_ROOM, LINED_TOP } from "./gridRoom.ts";
import { useItemQuery } from "./hooks.ts";
import { runsPart } from "./parts.ts";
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
  likeAnswer: {
    state: SimilarState;
    got: number;
    asked: number;
    /** The item that is the very picture asked about, where that is not saved itself. */
    same: ItemID | null;
    /** How far the nearest is. */
    nearest: number | null;
  } | null;
  /** How the core took words that no item has together; null for matches. It speaks of the rows. */
  closest: ClosestAnswer | null;
  /** The grid's own reports. */
  onProgress(loaded: number, total: number): void;
  onError(error: unknown): void;
  /** Loads on after an error; nothing without one. */
  retry(): void;
  stacks: Stacks;
}

/** The runs of screenshots in the Inbox, each a stack (../runs). */
export interface Stacks {
  /** The one whose pictures show in place of the Inbox. */
  opened: OpenRun | null;
  /** One is open as of the call: `opened` lags a render behind. */
  isOpen(): boolean;
  /** Goes into the stack the item lies in; false where it lies in none. */
  open(id: ItemID): boolean;
  /** Back to the Inbox, where it stood. */
  close(): void;
  /** The opened stack, or the one the item lies in, is single cards for as long as the person stays. */
  takeApart(id?: ItemID): void;
  /** The items of those that were, as of the call. */
  apart(): Iterable<ItemID>;
}

/** The Inbox as it is, not what was searched for in it. */
const hasStacks = ({ filter }: ViewQuery): boolean =>
  filter.scope === "unsorted" &&
  Object.keys(filter).every((key) => key === "scope" || key === "kinds");

/** The longest the first rows wait to be told which of them are runs, ms. */
const RUNS_WAIT_MS = 400;
/** And cards that come later, which would else show by themselves for a blink. */
const JOIN_WAIT_MS = 250;

const NONE_OPEN = { of: null, run: null };

/** The runs of one query, once their part and the core's answer are here. */
class RunsHere {
  runs: Runs | null = null;
  /** The grid shows the inside of a stack, and stood there before. */
  inside: { from: number } | null = null;
  /** There are others than there were. */
  changed: () => void = () => {};
  #began: Promise<unknown> | undefined;
  /** What the first page was given with: the pages after it go on with the same. */
  #paged: Runs | null = null;

  constructor(readonly make: (part: RunsPart, changed: () => void) => Runs) {}

  begin(): Promise<unknown> {
    this.#began ??= runsPart.load().then(
      (part) => {
        this.runs = this.make(part, () => this.changed());
        return this.runs.read();
      },
      () => {
        this.#began = undefined;
      },
    );
    return this.#began;
  }

  source(of: GridSource<ItemID, Item>): GridSource<ItemID, Item> {
    return {
      ...of,
      page: async (cursor, signal) => {
        const first = cursor === null;
        const wait = () => new Promise((done) => setTimeout(done, RUNS_WAIT_MS));
        const [page] = await Promise.all([
          of.page(cursor, signal),
          first ? Promise.race([this.begin(), wait()]) : null,
        ]);
        if (first) this.#paged = this.runs;
        return this.#paged?.page(page, first) ?? page;
      },
    };
  }
}
type RunsPart = typeof import("../runs/part.ts");

/** What a query asks for, to tell one from another; its order is no part of it. */
export const askedOf = (query: ViewQuery | null, like: LikeAsk | null): string =>
  JSON.stringify([query?.filter ?? null, like?.id ?? like?.look ?? null]);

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
  /** What it asks in: a collection, the Inbox, everything (`GridSource.place`). */
  place?: string;
  like: LikeAsk | null;
  /** What asks whether the files of loaded saves are there; read at each page. */
  files: FileCheck["files"];
}): LibraryRows {
  const { client, store, grid, like, files } = o;
  const items = useItemQuery(client, o.query, like);
  // What was taken apart stays so until the person goes elsewhere.
  const apart = useRef(new Set<ItemID>());
  const inInbox = o.query?.filter.scope === "unsorted";
  useEffect(() => {
    if (!inInbox) apart.current.clear();
  }, [inInbox]);
  const here = useMemo(
    () =>
      items && !(items instanceof SimilarQuery) && hasStacks(items.query)
        ? new RunsHere((part, changed) => new part.Runs(client, items, apart.current, changed))
        : null,
    [client, items],
  );
  const [open, setOpened] = useState<{ of: RunsHere | null; run: OpenRun | null }>(NONE_OPEN);
  const opened = open.of === here ? open.run : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: read as the query changes, which is a render after the search did.
  const source = useMemo<LibraryRows["source"]>(() => {
    const all = items && checkedSource(items, files);
    return (
      all && {
        ...(here?.source(all) ?? all),
        search: o.searched,
        ...(o.place && { place: o.place }),
      }
    );
  }, [items, files, here]);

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
        setLikeAnswer({
          state: items.state,
          got: items.got,
          asked: items.like.limit,
          same: items.same,
          nearest: items.distance,
        });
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
    let joins = 0;
    /** New cards wait to be told which stack they are on. */
    const joining = (ctl: GridHandle<ItemID, Item>["controller"]): boolean => {
      const waits = here?.runs?.reading && items.rows().some(([id]) => ctl.rows.indexOf(id) < 0);
      if (waits) joins ||= performance.now() + JOIN_WAIT_MS;
      else joins = 0;
      return joins > performance.now();
    };
    /** Puts the rows in the grid as they are now; false while it cannot take them. */
    const put = (ctl: GridHandle<ItemID, Item>["controller"]): boolean => {
      const runs = here?.runs;
      if (!here || !runs) return ctl.replaceRows(items.rows(), items.total, moved, others);
      const { rows, total } = runs.show();
      if (!runs.opened === !here.inside) {
        if (!ctl.replaceRows(rows, total, moved && !here.inside, others)) return false;
      } else {
        const to = runs.opened
          ? { scrollTop: 0, paddingTop: HEAD_ROOM }
          : { scrollTop: here.inside?.from ?? 0, paddingTop: LINED_TOP };
        const from = ctl.scrollTop;
        if (!ctl.turnTo(rows, total, to)) return false;
        ctl.clearSelection();
        here.inside = runs.opened && { from };
      }
      const { opened: run } = runs;
      setOpened((was) =>
        was.of === here && was.run?.ids.length === run?.ids.length ? was : { of: here, run },
      );
      return true;
    };
    const apply = () => {
      timer = undefined;
      const ctl = grid.current?.controller;
      if (!ctl) return;
      if (!store?.inMove) until = 0;
      if (early(ctl) || joining(ctl)) {
        timer = setTimeout(apply, 50);
        return;
      }
      // Still laying out the first load: try again shortly with the latest rows.
      if (put(ctl)) {
        moved = false;
        ownMany = false;
      } else timer = setTimeout(apply, 100);
    };
    const off = items.subscribe((_rows, _total, only, reordered) => {
      if (reordered) moved = true;
      // A few rows in their places, unless the grid still waits for every row.
      const alone = only && !here?.runs?.holds(only) ? only : undefined;
      if (alone && timer === undefined && grid.current?.controller.changeRows(alone)) return;
      clearTimeout(timer);
      apply();
    });
    if (here)
      here.changed = () => {
        clearTimeout(timer);
        apply();
      };
    return () => {
      off();
      if (here) here.changed = () => {};
      offChanges?.();
      clearTimeout(timer);
    };
  }, [items, store, grid, here]);

  // Changes from any client: the view reads what they can have touched, the grid the records.
  useEffect(() => {
    if (!store || !items) return;
    return store.onItemsChanged((c) => {
      items.changed(c);
      if (!c.media) void here?.runs?.read();
      // A truncated change lists only some of the items it touched: any record may be stale.
      grid.current?.controller.invalidateRecords(c.truncated ? "all" : c.itemIds);
    });
  }, [store, items, grid, here]);

  const stacks = useMemo<Stacks>(() => {
    const turn = (change: (runs: Runs) => boolean | undefined): boolean => {
      const runs = here?.runs;
      // Rows that wait above come in first, or nobody knows where the grid stood.
      grid.current?.controller.letIn();
      if (!runs || grid.current?.controller.loading || !change(runs)) return false;
      here.changed();
      return true;
    };
    return {
      opened,
      isOpen: () => !!here?.runs?.opened,
      open: (id) =>
        turn((runs) => {
          const run = runs.runOf(id);
          if (run) runs.opened = run;
          return run !== null;
        }),
      close: () =>
        void turn((runs) => {
          if (!runs.opened) return false;
          runs.opened = null;
          return true;
        }),
      takeApart: (id) =>
        void turn((runs) => {
          const run = id === undefined ? runs.opened : runs.runOf(id);
          if (run) runs.takeApart(run);
          runs.opened = null;
          return run !== null;
        }),
      apart: () => apart.current,
    };
  }, [here, grid, opened]);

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
    stacks,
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
