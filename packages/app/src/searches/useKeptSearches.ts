// The searches somebody kept, as the window uses them: which one shows and whether it was changed,
// the offer to keep the search that is on, and what can be done with a kept one. Every change goes
// through the Core API and is on the session's list for Cmd+Z.
import type { KeptSearch, SearchID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  type Asked,
  askedBy,
  asksTheSame,
  batchOf,
  type Condition,
  changeOf,
  goneFrom,
  type LibrarySnapshot,
  type LibraryStore,
  pictureOf,
  type SearchPictures,
  sameCondition,
} from "@squurl/data";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { BoardStart } from "../boards/useBoards.ts";
import { doWith } from "../shell/acts.ts";
import { smallPart } from "../shell/parts.ts";
import type { LibraryRows } from "../shell/useLibraryRows.ts";
import type { LibraryView } from "../shell/useLibraryView.ts";
import { viewSearch } from "../shell/useSearchConditions.tsx";
import type { UndoLog } from "../shell/useUndoLog.ts";
import { collectionOf, searchOf, searchOrders, searchView, tagOf } from "../shell/views.ts";
import type { SearchActions } from "./keeping.ts";

const NONE: ReadonlyMap<string, string | undefined> = new Map();

export interface KeptSearches {
  /** The kept search that shows, or null. */
  shown: KeptSearch | null;
  /** What the field holds is not what it was kept as. */
  changed: boolean;
  /** What it asks for that is deleted, with the last name each is known by. */
  gone: ReadonlyMap<string, string | undefined>;
  /** Its name is being written. */
  naming: boolean;
  /** Its new name, or null to leave the one it has. */
  onNamed(name: string | null): void;
  onKeepChange(): void;
  onPutBack(): void;
  /** Something is searched for that could be kept: the field has room for the offer. */
  searching: boolean;
  /** "Keep" is offered: the search has found something. */
  offered: boolean;
  /**
   * Keeps the search that is on, or the change to the one that shows; says why where there is nothing
   * to keep. Asked for before the answer has come, it waits for that.
   */
  keep(): void;
  /** Keeps a changed search beside the one it was made from. */
  keepAsNew(): void;
  open(id: SearchID): void;
  /** Opens it with its name ready to be written. */
  rename(id: SearchID): void;
  renameTo(id: SearchID, name: string): void;
  /** Moves it one place up or down. */
  move(id: SearchID, by: number): void;
  /** Moves it to a place among the others. */
  moveTo(id: SearchID, to: number): void;
  remove(id: SearchID): void;
  /** A board of what it finds now, laid out once: the board does not follow the search. */
  newBoard(kept: KeptSearch, create: (from: BoardStart) => void): void;
}

export function useKeptSearches(o: {
  client: CoreClient;
  store: LibraryStore | null;
  snap: LibrarySnapshot | null;
  view: LibraryView;
  rows: LibraryRows;
  /** The title of the picture a "Like" chip stands for. */
  likeTitle: string | null | undefined;
  /** What chooses the picture each is known by. */
  pictures: SearchPictures | null;
  undo: UndoLog;
  notice(title: string): void;
}): KeptSearches {
  const { client, store, snap, view: at, rows, pictures, undo, notice } = o;
  const { view, search, go, become } = at;
  const { chips, kinds, text } = search;
  const searches = snap?.searches;
  const id = searchOf(view);
  const shown = (id && searches?.find((s) => s.id === id)) || null;

  // ------------------------------------------------------------ what is asked

  const collection = collectionOf(view);
  const tag = tagOf(view);
  // The collection or the tag it is made in, as the chip that becomes.
  const place = useMemo(
    () =>
      collection
        ? ({ type: "collection", id: collection } as const)
        : tag
          ? ({ type: "tag", id: tag } as const)
          : null,
    [collection, tag],
  );
  const asked = useMemo<Asked>(() => {
    const conditions: Condition[] = [...chips];
    if (kinds.length > 0) conditions.push({ type: "kinds", kinds: [...kinds] });
    if (place && !conditions.some((c) => sameCondition(c, place))) conditions.push(place);
    return { words: text.trim(), conditions, sort: at.chosen };
  }, [chips, kinds, text, place, at.chosen]);
  const was = useMemo(() => shown && plainly(shown), [shown]);
  // What a newer Squurl wrote into it cannot be read here, so it is never written over: another
  // search made from it is one of the library.
  const newer = shown?.newer === true;
  const differs = was !== null && !asksTheSame(asked, was);
  const changed = differs && !newer;

  const words = search.words.trim() !== "";
  const asksSomething = words || chips.length > 0 || kinds.length > 0 || tag !== null;
  const ofPicture = pictureOf(asked.conditions) !== null;
  const ofSession =
    ofPicture || batchOf(asked.conditions) !== null || changeOf(asked.conditions) !== null;
  const keepable =
    (view === "all" || collection !== null || tag !== null) && asksSomething && !ofSession;
  const answered = search.rests && rows.status.state === "ready" && rows.isCurrent;
  const found = rows.status.total > 0 && rows.closest === null;
  // It comes with the answer and not with a letter, stays while the next answer is on its way, and
  // goes when one finds nothing.
  const [offered, setOffered] = useState(false);
  const offer = keepable && (answered ? found : offered);
  if (offer !== offered) setOffered(offer);

  // ---------------------------------------------------------- staying in step

  // Taken away, or with nothing left to ask for, it is the library again, as it stands.
  const listed = snap?.status === "ready";
  const leaves = id !== null && listed && (shown === null || (newer ? differs : !asksSomething));
  useEffect(() => {
    if (leaves) become("all");
  }, [leaves, become]);

  // Changed from somewhere else, by an undo or from the command line: the field follows, unless
  // somebody has changed it here meanwhile.
  const known = useRef<{ id: SearchID; asks: Asked } | null>(null);
  const follow = useEffectEvent(() => {
    const before = known.current;
    known.current = shown && was ? { id: shown.id, asks: was } : null;
    if (!shown || !was || before?.id !== shown.id || asksTheSame(before.asks, was)) return;
    if (asksTheSame(asked, before.asks)) show(shown);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the search that is kept changes.
  useEffect(() => follow(), [was]);

  // What it finds gives it its picture.
  const { items, status, closest } = rows;
  const gone = useMemo(() => (shown ? goneFrom(shown) : NONE), [shown]);
  const likeGone = shown?.likeId !== undefined && gone.has(shown.likeId);
  useEffect(() => {
    if (shown && likeGone) pictures?.found(shown.id, [], true);
  }, [shown, likeGone, pictures]);
  const whole = shown !== null && !changed && answered && closest === null;
  useEffect(() => {
    if (!whole || !shown || !items) return;
    const ids = items.rows().map(([item]) => item);
    pictures?.found(shown.id, ids, ids.length >= status.total);
  }, [whole, shown, items, pictures, status.total]);

  // -------------------------------------------------------------- what is done

  const [namingId, setNaming] = useState<SearchID | null>(null);
  const show = useCallback(
    (kept: KeptSearch) =>
      go({
        view: searchView(kept.id),
        search: viewSearch(askedBy(kept)),
        sort: plainly(kept).sort,
      }),
    [go],
  );
  const list = () => store?.getSnapshot().searches ?? [];
  /** What is done comes with the parts that follow the first screen; asked for sooner, in its turn. */
  const act = (run: (actions: SearchActions) => unknown) => {
    if (!store) return;
    const { catalog, clock } = search.props;
    void doWith(smallPart, (part) =>
      run(part.searchActions({ client, store, undo, notice, catalog, clock })),
    );
  };

  const keepNew = () => {
    const twin = list().find((s) => !s.newer && asksTheSame(plainly(s), asked));
    if (twin) {
      show(twin);
      return;
    }
    act((a) =>
      a.keep(asked, o.likeTitle).then((kept) => {
        if (!kept) return;
        setNaming(kept.id);
        show(kept);
      }),
    );
  };
  const keepChange = () => {
    if (!shown || newer) return;
    // An order that this window has no place for stays as it is.
    const other = askedBy(shown).sort;
    const sort = asked.sort ?? (was?.sort === undefined ? other : undefined);
    act((a) => a.change(shown, { ...asked, sort }));
  };

  // Asked for while the answer is still on its way: done once it is there.
  const [waits, setWaits] = useState(false);
  const keep = () => {
    if (changed && asksSomething && !ofSession) keepChange();
    else if (keepable && !answered) setWaits(true);
    else if (offered) keepNew();
    else
      act((a) =>
        a.refuse({
          kept: changed ? undefined : shown?.name,
          view,
          asks: asksSomething,
          session: ofSession,
          picture: ofPicture,
          closest: closest !== null,
        }),
      );
  };
  const keepNow = useEffectEvent(() => {
    setWaits(false);
    if (keepable) keep();
  });
  const due = waits && (answered || !keepable || rows.status.state === "error");
  useEffect(() => {
    if (due) keepNow();
  }, [due]);

  return {
    shown,
    changed,
    gone,
    naming: shown !== null && namingId === shown.id,
    onNamed: (name) => {
      setNaming(null);
      if (shown && name) act((a) => a.rename(shown.id, name));
    },
    renameTo: (what, name) => act((a) => a.rename(what, name)),
    onKeepChange: keepChange,
    onPutBack: () => shown && show(shown),
    searching: keepable,
    offered,
    keep,
    keepAsNew: keepNew,
    open: (to) => {
      const kept = list().find((s) => s.id === to);
      if (kept) show(kept);
    },
    rename: (to) => {
      const kept = list().find((s) => s.id === to);
      if (!kept) return;
      if (shown?.id !== to) show(kept);
      setNaming(to);
    },
    move: (what, by) => {
      const to = list().findIndex((s) => s.id === what) + by;
      act((a) => a.move(what, to));
    },
    moveTo: (what, to) => act((a) => a.move(what, to)),
    newBoard: (what, create) => act((a) => a.board(what, create)),
    remove: (what) => act((a) => a.remove(what)),
  };
}

/** What a kept search asks for, with no order where it is the one the search brings anyway. */
function plainly(kept: KeptSearch): Asked {
  const asks = askedBy(kept);
  const orders = searchOrders(asks.conditions, asks.words);
  return { ...asks, sort: orders.length > 0 && asks.sort !== orders[0] ? asks.sort : undefined };
}
