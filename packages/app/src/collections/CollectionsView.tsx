// The Collections page: one shelf for each collection, its pictures whole, running off the
// window's edge; a collection inside another follows it, smaller. Collections are made, renamed,
// recolored, given a cover, moved and deleted here; a press on a shelf opens its own page. After
// them stand the kept searches, each a shelf of what it finds now.
//
// Every shelf's place is worked out, never measured (shelfLayout.ts), and only the shelves in
// view have elements and are read from the core.
import type { Collection, CollectionID, ItemID, KeptSearch } from "@squurl/api/types";
import {
  applyReorder,
  type Catalog,
  type CollectionMark,
  isSearchShelf,
  reorderPlan,
  type SearchClock,
  type ShelfID,
  type Shelved,
  siblingIndex,
  siblingPlace,
} from "@squurl/data";
import { Button, Menu, modalOpen, Popover } from "@squurl/ui";
import {
  type KeyboardEvent,
  type ReactElement,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { autoscrollVelocity, scrollSpeed } from "../grid/window.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { onResize } from "../resize.ts";
import { about } from "../searches/about.ts";
import { SearchMenu } from "../searches/SearchMenu.tsx";
import type { KeptSearches } from "../searches/useKeptSearches.ts";
import { isMenuKey } from "../shell/keys.ts";
import type { MediaOf } from "../shell/media.ts";
import { LoadingState } from "../shell/States.tsx";
import { type CardSize, collectionView, searchView, type ViewId } from "../shell/views.ts";
import { CollectionMenu, ColorPicker } from "./CollectionMenu.tsx";
import { CollectionPicturesContext } from "./CollectionPicture.tsx";
import { NameField } from "./NameField.tsx";
import { type MenuAnchor, Shelf, type ShelfActions } from "./Shelf.tsx";
import {
  nearestSlot,
  placeShelves,
  SHELF_GAP,
  SHELF_HEIGHTS,
  SHELF_NAME,
  SHELVES_TOP,
  type ShelfPlace,
  searchesInOrder,
  shelfSlots,
  shelvesBetween,
  shelvesInOrder,
} from "./shelfLayout.ts";
import type { Shelves } from "./shelves.ts";
import type { CollectionsController } from "./useCollections.ts";
import { useShelfGlide } from "./useShelfGlide.ts";

/** Pixels a press moves before it becomes a drag (the grid's slop). */
const DRAG_SLOP = 4;
/** Shelves this far past the view's edges are drawn and read. */
const NEAR = 400;
/** Past this speed (the grid's own) a shelf is only passed: it is read once the scroll settles. */
const FAST = 4;
const SETTLE_MS = 90;

export interface CollectionsViewProps {
  collections: readonly Collection[];
  /** Those out of sight, which have no shelf here. */
  hidden: readonly Collection[];
  /** The one that new items go to. */
  savesTo: CollectionID | null;
  searches: readonly KeptSearch[];
  /** What can be done with a kept search. */
  kept: KeptSearches;
  /** A shelf to show at the top of the page, until it stands there. */
  goTo: ShelfID | null;
  onThere(): void;
  /** By which what a kept search asks for is named. */
  catalog: Catalog;
  clock: SearchClock;
  status: "loading" | "ready" | "error";
  ctl: CollectionsController;
  size: CardSize;
  /** Items hidden in the library: a change shows or takes pictures off shelves. */
  hiddenCount: number | undefined;
  /** Something is dragged over the window that a collection would take. */
  receiving: boolean;
  /** Collections an agent app changed: a dot by their names. */
  marks: ReadonlyMap<CollectionID, CollectionMark>;
  mediaOf: MediaOf;
  /** A new board of everything in a collection, or of what a search finds now. */
  onNewBoard(of: Shelved): void;
  /** Goes to one and plays it; absent where nothing is played. */
  onPlay?: ((view: ViewId) => void) | undefined;
  /** Saves one as a file, from a panel at `shelf`; absent where none can be written. */
  onSaveFile: ((id: CollectionID, shelf: HTMLElement | null) => void) | undefined;
  /** Opens a shelf's own page, at the item that was pressed. */
  onOpen(id: ShelfID, item?: ItemID): void;
}

export function CollectionsView(p: CollectionsViewProps): ReactElement {
  const shelves = p.ctl.shelves;
  if (p.status === "loading" || !shelves) return <LoadingState />;
  if (p.collections.length + p.searches.length === 0 && !p.ctl.creating) {
    return (
      <div className="sq-shell-state sq-collections-none" role="status">
        <h2 className="sq-shell-state-title">No collections yet</h2>
        <p className="sq-shell-state-text">
          Collections keep items together. An item can be in as many as you like.
        </p>
        <Button variant="neutral" size="sm" onClick={p.ctl.startCreate}>
          New Collection
        </Button>
      </div>
    );
  }
  return <ShelvesPage {...p} shelves={shelves} />;
}

/** What was dropped is on its way: the shelf it goes to stays open until its pictures stand there. */
const DROP_LINGER_MS = 1000;

/** `on`, and for `ms` after. */
function useLinger(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(on);
  useEffect(() => {
    if (on) {
      setLate(true);
      return;
    }
    const t = setTimeout(() => setLate(false), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on || late;
}

interface Drag {
  id: ShelfID;
  /** Where it would land in the list without it. */
  to: number;
  /** Its name's top as the pointer holds it, in the page. */
  y: number;
}

interface MenuState {
  of: Shelved;
  anchor: MenuAnchor;
}

function ShelvesPage(p: CollectionsViewProps & { shelves: Shelves }): ReactElement {
  const { ctl, onOpen, shelves, collections, size, kept } = p;
  const { sort } = ctl;
  // The order of the collections' own pages: a shelf starts as its page does.
  const [itemOrder] = usePreference(PREFERENCES.order);
  const version = useSyncExternalStore(shelves.subscribe, shelves.getSnapshot, shelves.getSnapshot);
  const root = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const base = useMemo(() => shelvesInOrder(collections, sort), [collections, sort]);
  // A drag in progress shows the order the drop would make, before it is sent.
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dragId, dragTo] = drag ? [drag.id, drag.to] : [null, 0];
  const found = useMemo(() => searchesInOrder(p.searches, sort), [p.searches, sort]);
  const shown = useMemo((): Shelved[] => {
    const held = dragId ? found.find((s) => s.id === dragId) : undefined;
    if (held) {
      const rest = found.filter((s) => s !== held);
      return [...base, ...rest.slice(0, dragTo), held, ...rest.slice(dragTo)];
    }
    const plan = dragId ? reorderPlan(base, dragId as CollectionID, dragTo) : null;
    return [...(plan ? applyReorder(base, plan) : base), ...found];
  }, [base, found, dragId, dragTo]);
  /** The first search's place among the shelves. */
  const searchesAt = base.length;

  // ------------------------------------------------------------------ the view

  const [view, setView] = useState({ width: 0, height: 0 });
  const [top, setTop] = useState(shelves.place.top);
  // An empty collection is one low row, and a whole shelf to aim at while something may drop on
  // it. A page of empty ones has one full shelf, the first, so it is not a list of slots.
  const open = useLinger(p.receiving, DROP_LINGER_MS);
  // A search with nothing takes nothing in, so it stays low.
  const isEmpty = (c: Shelved) =>
    (shelves.store.get(c.id)?.total ?? (isSearchShelf(c) ? undefined : c.itemCount)) === 0;
  const empty = shown.map(isEmpty);
  const allEmpty = !empty.includes(false);
  const low = empty
    .map((x, i) => (x && (i >= searchesAt || (!open && !(allEmpty && i === 0))) ? "1" : "0"))
    .join("");
  const layout = useMemo(() => {
    const ids = new Set<ShelfID>(shown.map((c) => c.id));
    const kinds = shown.map((c, i) => ({
      inside: !isSearchShelf(c) && !!c.parentId && ids.has(c.parentId),
      low: low[i] === "1",
    }));
    // The one being named holds nothing yet: only its name shows, after the other collections.
    if (ctl.creating) kinds.splice(searchesAt, 0, { inside: false, low: true });
    const { places, height } = placeShelves(kinds, size, view.height);
    const [newPlace] = ctl.creating ? places.splice(searchesAt, 1) : [];
    return { places, newPlace, height };
  }, [shown, searchesAt, low, ctl.creating, size, view]);
  const { places, newPlace } = layout;
  const [from, to] = shelvesBetween(places, top - NEAR, top + view.height + NEAR);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    return onResize([el], () => setView({ width: el.clientWidth, height: el.clientHeight }));
  }, []);
  // The page as it was left, once its height is known.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current || view.height === 0 || !root.current) return;
    restored.current = true;
    root.current.scrollTop = shelves.place.top;
  }, [view, shelves]);
  const placesNow = useRef(places);
  placesNow.current = places;
  // A shelf asked for from the sidebar comes to the top, and is the page's Tab stop.
  const { goTo, onThere } = p;
  useLayoutEffect(() => {
    const at = placesNow.current[shown.findIndex((c) => c.id === goTo)];
    if (!goTo || !at || !restored.current || !root.current) return;
    root.current.scrollTop = at.y - SHELVES_TOP;
    setActiveId(goTo);
    onThere();
  });
  const pace = useRef({ top: 0, t: 0, timer: 0 });
  const [fast, setFast] = useState(false);
  useEffect(() => () => clearTimeout(pace.current.timer), []);
  const onScroll = () => {
    const el = root.current;
    if (!el || !restored.current) return;
    const at = el.scrollTop;
    const now = performance.now();
    const quick = scrollSpeed(pace.current.top, pace.current.t, at, now) > FAST;
    clearTimeout(pace.current.timer);
    pace.current = {
      top: at,
      t: now,
      timer: quick ? window.setTimeout(() => setFast(false), SETTLE_MS) : 0,
    };
    setFast(quick);
    shelves.place.top = at;
    // Drawn again only when another shelf comes near.
    setTop((was) => {
      const near = (y: number) =>
        shelvesBetween(placesNow.current, y - NEAR, y + el.clientHeight + NEAR).join();
      return near(was) === near(at) ? was : at;
    });
  };

  // Shelves that change height (another card size, a first picture, a place that opens) keep the
  // one at the top of the view where it is.
  const order = shown.map((c) => c.id).join();
  const stood = useRef({ order, places });
  const scrolled = useRef(0);
  useLayoutEffect(() => {
    const was = stood.current;
    stood.current = { order, places };
    const el = root.current;
    if (!el || !restored.current) return;
    const at = el.scrollTop;
    if (was.order === order && at > 0) {
      const [first] = shelvesBetween(was.places, at + SHELVES_TOP, Number.MAX_VALUE);
      const [a, b] = [was.places[first], places[first]];
      if (a && b && a.y !== b.y) el.scrollTop = at + b.y - a.y;
    }
    scrolled.current = el.scrollTop - at;
    shelves.place.top = el.scrollTop;
    setTop(el.scrollTop);
  }, [order, places, shelves]);

  const wanted = shown.slice(from, to).map((c) => c.id);
  const wantedKey = wanted.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `wantedKey` stands for `wanted`.
  useLayoutEffect(() => {
    if (view.height > 0 && !fast) shelves.store.want(wanted);
  }, [shelves, wantedKey, view.height, fast]);
  useLayoutEffect(() => {
    // The hidden ones too, so that what the Hidden view read of them is kept.
    shelves.store.follow([...collections, ...p.hidden], itemOrder, p.hiddenCount, p.searches);
  }, [shelves, collections, p.hidden, itemOrder, p.hiddenCount, p.searches]);
  // What a search is found to hold here gives it its picture.
  const { searches: marks } = useContext(CollectionPicturesContext);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` says that a shelf was read.
  useEffect(() => {
    for (const s of p.searches) {
      const shelf = shelves.store.get(s.id);
      if (shelf)
        marks?.found(
          s.id,
          shelf.rows.map((r) => r[0]),
          shelf.rows.length >= shelf.total,
        );
    }
  }, [marks, shelves, p.searches, version]);
  // Out of sight, nothing is read.
  useEffect(() => () => shelves.store.want([]), [shelves]);

  // ------------------------------------------------------------------ focus

  // The shelf that holds the page's one Tab stop (roving), and whether to move focus to it.
  const [activeId, setActiveId] = useState<ShelfID | null>(shelves.place.opened);
  const focusWanted = useRef(false);
  const [renaming, setRenaming] = useState<ShelfID | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [colorFor, setColorFor] = useState<Collection | null>(null);
  const active = shown.some((c) => c.id === activeId) ? activeId : (shown[0]?.id ?? null);

  const linkOf = useCallback(
    (id: ShelfID | null) =>
      id ? (list.current?.querySelector<HTMLElement>(`[data-collection="${id}"]`) ?? null) : null,
    [],
  );
  /** Scrolls the least that shows a shelf whole, its name clear of the toolbar. */
  const reveal = useCallback((place: ShelfPlace | undefined) => {
    const el = root.current;
    if (!el || !place) return;
    const low = place.y + SHELF_NAME + place.h + SHELF_GAP - el.clientHeight;
    const high = place.y - SHELVES_TOP;
    if (el.scrollTop > high) el.scrollTop = high;
    else if (el.scrollTop < low) el.scrollTop = Math.min(low, high);
  }, []);
  const focusShelf = useCallback((id: ShelfID | null) => {
    setActiveId(id);
    focusWanted.current = true;
  }, []);
  useLayoutEffect(() => {
    if (!focusWanted.current) return;
    const el = linkOf(active);
    if (!el) return;
    focusWanted.current = false;
    el.focus({ preventScroll: true });
    reveal(places[shown.findIndex((c) => c.id === active)]);
  });
  // A collection made here: focus it once the list shows it.
  useEffect(() => {
    if (ctl.created && collections.some((c) => c.id === ctl.created)) {
      focusShelf(ctl.created);
      ctl.clearCreated();
    }
  }, [ctl, collections, focusShelf]);
  const newAt = newPlace?.y;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the new shelf appears.
  useLayoutEffect(() => {
    if (newAt !== undefined && view.height > 0) reveal(newPlace);
  }, [newAt === undefined, view.height === 0]);

  // Keyboard and menu moves step among the collections that share a parent, so a parent passes
  // over another's children (and takes its own along) instead of landing inside a family.
  const moveBy = (c: Shelved, delta: number) => {
    if (sort !== "custom") return;
    if (isSearchShelf(c)) {
      focusShelf(c.id);
      kept.move(c.id, delta);
      return;
    }
    const at = siblingIndex(base, c.id, delta);
    if (at === null) return;
    focusShelf(c.id);
    void ctl.move(c, base, at);
  };

  /** Takes one away, by its deletion or by hiding it. */
  const remove = (c: Shelved, act: "remove" | "hide" = "remove") => {
    // Focus moves to the next shelf that survives (the collections inside `c` go with it).
    const i = shown.findIndex((x) => x.id === c.id);
    const survives = (x: Shelved) => x.id !== c.id && (isSearchShelf(x) || x.parentId !== c.id);
    const next =
      shown.slice(i + 1).find(survives) ?? [...shown.slice(0, i)].reverse().find(survives) ?? null;
    if (next) focusShelf(next.id);
    if (isSearchShelf(c)) kept.remove(c.id);
    else void ctl[act](c, collections);
  };

  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input") || e.defaultPrevented) return;
    const row = t.closest<HTMLElement>(".sq-collection");
    const i = Number(row?.dataset.index);
    const c = shown[i];
    if (!row || !c) return;
    const plain = !e.metaKey && !e.ctrlKey;
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0;
    // ⌥ moves the collection; ← and → without it move along its pictures (Shelf).
    const move = step || ({ ArrowLeft: -1, ArrowRight: 1 }[e.key] ?? 0);
    if (move !== 0 && e.altKey && plain) moveBy(c, move);
    else if (step !== 0 && plain && !e.altKey) {
      const next = shown[Math.max(0, Math.min(shown.length - 1, i + step))];
      if (next) focusShelf(next.id);
    } else if (e.key === "Home" || e.key === "End") {
      const next = e.key === "Home" ? shown[0] : shown[shown.length - 1];
      if (next) focusShelf(next.id);
    } else if (e.key === "F2") setRenaming(c.id);
    else if ((e.key === "Backspace" || e.key === "Delete") && !e.metaKey) remove(c);
    else if (isMenuKey(e)) setMenu({ of: c, anchor: linkOf(c.id) ?? row });
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ---------------------------------------------------------------- dragging

  const suppressClick = useRef(false);
  // A drag under way when the page goes (the mode changed): its listeners go with it.
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>, c: Shelved) => {
    const el = root.current;
    if (e.button !== 0 || sort !== "custom" || renaming || !el) return;
    const start = { x: e.clientX, y: e.clientY };
    const own = places[shown.findIndex((x) => x.id === c.id)]?.y ?? 0;
    const grabbed = own - (start.y + el.scrollTop);
    let point = start.y;
    // A collection moves among the collections, and a search among the searches.
    const heights = new Map(shown.flatMap((x, i) => (places[i] ? [[x.id, places[i]]] : [])));
    const slots = shelfSlots(isSearchShelf(c) ? found : base, heights, c);
    let landing = nearestSlot(slots, own);
    let dragging = false;
    let frame = 0;
    let last = 0;
    const place = () => {
      const y = point + el.scrollTop + grabbed;
      landing = nearestSlot(slots, y);
      setDrag({ id: c.id, to: landing, y });
    };
    // Held near the page's top or bottom, the page scrolls under the shelf.
    const scroll = (t: number) => {
      const box = el.getBoundingClientRect();
      const v = autoscrollVelocity(point, box.top + SHELVES_TOP - 20, box.bottom);
      const was = el.scrollTop;
      if (v !== 0) el.scrollTop = was + v * Math.min(50, last ? t - last : 16);
      last = t;
      if (el.scrollTop !== was) place();
      frame = requestAnimationFrame(scroll);
    };
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= DRAG_SLOP) return;
      if (!dragging) frame = requestAnimationFrame(scroll);
      dragging = true;
      point = ev.clientY;
      place();
    };
    const finish = (drop: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", onEscape, true);
      cancelAnimationFrame(frame);
      stopDrag.current = null;
      if (!dragging) return;
      suppressClick.current = true;
      setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      setDrag(null);
      focusShelf(c.id);
      // A consent panel that appeared mid-drag owns the window: the drop does nothing.
      if (!drop || modalOpen()) return;
      if (isSearchShelf(c)) kept.moveTo(c.id, landing);
      else void ctl.move(c, base, landing);
    };
    const end = (ev: PointerEvent) => finish(ev.type === "pointerup");
    const onEscape = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape" || !dragging) return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", onEscape, true);
    stopDrag.current = () => finish(false);
  };

  // ------------------------------------------------------------------ render

  const live: ShelfActions = {
    onOpen: (c, item) => {
      if (suppressClick.current) return;
      shelves.place.opened = c.id;
      onOpen(c.id, item);
    },
    onFocus: (c) => setActiveId(c.id),
    onPointerDown,
    onRenamed: (c, name, left) => {
      setRenaming(null);
      // Left by a click or Tab, focus stays where it went.
      if (!left) focusShelf(c.id);
      // `c` is the collection as it is now: another client may have renamed it while the field
      // was open, and an untouched field never puts the old name back.
      if (name === null) return;
      if (isSearchShelf(c)) kept.renameTo(c.id, name);
      else void ctl.rename(c, name);
    },
    onMenu: (c, anchor) => setMenu({ of: c, anchor }),
  };
  // One set of handlers for the page's life, so a shelf is drawn again only for its own changes.
  const latest = useRef(live);
  latest.current = live;
  const [actions] = useState<ShelfActions>(() => ({
    onOpen: (c, item) => latest.current.onOpen(c, item),
    onFocus: (c) => latest.current.onFocus(c),
    onPointerDown: (e, c) => latest.current.onPointerDown(e, c),
    onRenamed: (c, name, left) => latest.current.onRenamed(c, name, left),
    onMenu: (c, anchor) => latest.current.onMenu(c, anchor),
  }));

  const menuOf = menu?.of;
  // In view, and those something holds on to: the Tab stop, an open field or menu, a drag.
  const held = new Set([active, renaming, menu?.of.id, colorFor?.id, dragId]);
  const near = (i: number) => i >= from && i < to;
  const drawn = shown.flatMap((c, i) => (near(i) || held.has(c.id) ? [i] : []));
  const tops = new Map(
    drawn.map((i) => {
      const id = (shown[i] as Shelved).id;
      return [id, drag?.id === id ? drag.y : (places[i] as ShelfPlace).y];
    }),
  );
  useShelfGlide(list, tops, `${dragId ?? ""}:${order}:${low}`, dragId, scrolled);
  // For the stories and tests, once the shelves drawn here have asked for what they show.
  useLayoutEffect(() => {
    root.current?.toggleAttribute("data-settling", view.height === 0 || !shelves.settled);
  });
  return (
    <section ref={root} className="sq-collections" aria-label="Collections" onScroll={onScroll}>
      {/* Keys from the shelves' names bubble here: arrows move, F2 renames, Delete deletes. */}
      <ul
        ref={list}
        aria-label="Collections"
        className="sq-collections-list"
        style={{ height: layout.height }}
        data-moving={drag ? "" : undefined}
        onKeyDown={onKey}
      >
        {view.height === 0
          ? null
          : drawn.map((i) => {
              const c = shown[i] as Shelved;
              const own = isSearchShelf(c) ? null : c;
              const place = places[i] as ShelfPlace;
              return (
                <Shelf
                  key={c.id}
                  c={c}
                  parent={own?.parentId ? base.find((x) => x.id === own.parentId) : undefined}
                  about={isSearchShelf(c) ? about(c, p.catalog, p.clock) : undefined}
                  index={i}
                  count={shown.length}
                  place={place}
                  width={view.width}
                  emptyWidth={Math.round((SHELF_HEIGHTS[size].own * 4) / 3)}
                  items={shelves.store.get(c.id)}
                  mark={own ? p.marks.get(own.id) : undefined}
                  tabbable={c.id === active}
                  renaming={renaming === c.id}
                  draggable={sort === "custom"}
                  lifted={drag?.id === c.id ? drag.y - place.y : null}
                  actions={actions}
                  shelves={shelves}
                  mediaOf={p.mediaOf}
                  version={version}
                />
              );
            })}
        {newPlace ? (
          <li
            className="sq-collection"
            data-new=""
            style={{ transform: `translateY(${newPlace.y}px)` }}
          >
            <div className="sq-collection-head">
              <NameField
                initial=""
                label="New collection name"
                placeholder="Collection name"
                onDone={(name, left) => {
                  if (name) void ctl.create(name);
                  else {
                    ctl.cancelCreate();
                    if (!left) focusShelf(active);
                  }
                }}
              />
            </div>
          </li>
        ) : null}
      </ul>

      <Menu
        open={menu !== null}
        onOpenChange={(open) => {
          if (!open) setMenu(null);
        }}
      >
        {menuOf && isSearchShelf(menuOf) ? (
          <SearchMenu
            kept={menuOf}
            anchor={menu?.anchor ?? null}
            keys
            canMove={sort === "custom"}
            index={found.findIndex((s) => s.id === menuOf.id)}
            count={found.length}
            finalFocus={() => linkOf(menuOf.id)}
            onOpen={() => actions.onOpen(menuOf)}
            onPlay={
              p.onPlay && !isEmpty(menuOf) ? () => p.onPlay?.(searchView(menuOf.id)) : undefined
            }
            onRename={() => setRenaming(menuOf.id)}
            onNewBoard={isEmpty(menuOf) ? undefined : () => p.onNewBoard(menuOf)}
            onMove={(d) => moveBy(menuOf, d)}
            onDelete={() => remove(menuOf)}
          />
        ) : menu && menuOf ? (
          <CollectionMenu
            state={{ collection: menuOf, anchor: menu.anchor }}
            keys
            canMove={sort === "custom"}
            {...siblingPlace(base, menuOf.id)}
            finalFocus={() => linkOf(menuOf.id)}
            onOpen={() => actions.onOpen(menuOf)}
            onPlay={
              p.onPlay && menuOf.itemCount > 0
                ? () => p.onPlay?.(collectionView(menuOf.id))
                : undefined
            }
            saves={p.savesTo === menuOf.id}
            onSaves={() => void ctl.saveHere(p.savesTo === menuOf.id ? null : menuOf)}
            onRename={() => setRenaming(menuOf.id)}
            onColor={() => setColorFor(menuOf)}
            onResetCover={() => void ctl.setCover(menuOf, null)}
            onNewBoard={menuOf.itemCount > 0 ? () => p.onNewBoard(menuOf) : undefined}
            onSaveFile={
              p.onSaveFile && menuOf.itemCount > 0
                ? () => p.onSaveFile?.(menuOf.id, linkOf(menuOf.id))
                : undefined
            }
            onMove={(d) => moveBy(menuOf, d)}
            all={collections}
            onNest={(parent) => void ctl.nest(menuOf, parent)}
            onHide={() => remove(menuOf, "hide")}
            onDelete={() => remove(menuOf)}
          />
        ) : null}
      </Menu>

      <Popover
        open={colorFor !== null}
        onOpenChange={(open) => {
          if (!open) setColorFor(null);
        }}
      >
        {colorFor ? (
          <ColorPicker
            c={colorFor}
            anchor={linkOf(colorFor.id)}
            finalFocus={() => linkOf(colorFor.id)}
            onPick={(h) => {
              const c = colorFor;
              setColorFor(null);
              focusShelf(c.id);
              void ctl.setColor(c, h);
            }}
          />
        ) : null}
      </Popover>
    </section>
  );
}
