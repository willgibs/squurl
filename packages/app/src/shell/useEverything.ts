// Whether everything in the view is seen at once (../wall), and where the way there is offered: not
// for what is out of sight on purpose, nor where there is an order of its own that these would undo.
import type { Item, ItemID } from "@squurl/api/types";
import type { ViewQuery } from "@squurl/data";
import { type RefObject, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { GridHandle } from "../grid/index.ts";
import { PREFERENCES, usePreference } from "../preferences.ts";
import type { LibraryRows } from "./useLibraryRows.ts";
import type { LibraryView } from "./useLibraryView.ts";
import {
  CARD_SIZES,
  type CardSize,
  queryFor,
  searchOf,
  type ViewId,
  WALL_SORTS,
  type WallOrder,
} from "./views.ts";

/** What it is known to draw without a hitch. */
export const EVERYTHING_MOST = 50_000;

export interface EverythingChoice {
  on: boolean;
  toggle(): void;
  order: WallOrder;
  /** Opens it in an order, or turns it to that where it is open. */
  see(order: WallOrder): void;
}

export interface EverythingState {
  open: boolean;
  setOpen(open: boolean): void;
  offered: boolean;
  /** Everything of the view in an order, without what is searched for in it; null outside the library. */
  whole: ((order: WallOrder) => ViewQuery) | null;
  /** The order it stands in, which is there again the next time. */
  order: WallOrder;
  setOrder(order: WallOrder): void;
  /** For the menus and the palette; undefined where it is not offered. */
  choice: EverythingChoice | undefined;
  /** For the toolbar: only where the view holds more than the window shows. */
  button: EverythingChoice | null;
  /** Opens it on the page that is gone to with the next `go`. */
  openNext(view: ViewId): void;
  /** Command with minus and plus: one step out or in, through the card sizes. */
  zoom(way: -1 | 1): void;
}

const draws = typeof WebGL2RenderingContext !== "undefined";

/** Whether a view of so many things can be seen so in this window. */
export const everythingDraws = (count: number): boolean =>
  draws && count > 0 && count <= EVERYTHING_MOST;

export function useEverything(o: {
  view: LibraryView;
  rows: LibraryRows;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  /** Something else lies over the page, or the library is not open. */
  away: boolean;
  size: CardSize;
  onSize(size: CardSize): void;
}): EverythingState {
  const { view: at, rows, size, onSize } = o;
  // It belongs to the visit it was opened on: going anywhere leaves it. A search does not.
  const [visit, setVisit] = useState<{ on: number; view: ViewId } | null>(null);
  const [order, setOrder] = usePreference(PREFERENCES.wallOrder);
  const setOpen = (to: boolean) => setVisit(to ? { on: at.visits, view: at.view } : null);
  const { state, total } = rows.status;
  const inSight = at.mode === "library" && at.view !== "hidden" && at.view !== "trash";
  const whole = useMemo(
    () => (inSight ? (order: WallOrder) => queryFor(at.view, "", WALL_SORTS[order]) : null),
    [inSight, at.view],
  );
  // By what the rows answer, not by the search field, which is ahead of them.
  const asked = rows.items?.query.filter;
  const all =
    asked !== undefined && JSON.stringify(asked) === JSON.stringify(whole?.("color").filter);
  // A kept search's page is the library with that search in it, and has the button it has there.
  const place = searchOf(at.view) ? "all" : at.view;
  // The inside of a stack says nothing of the view.
  const shows = all && at.like === null && !rows.stacks.isOpen();
  const known = useKnown(o.grid, place, total, shows && state === "ready");
  // Before it is known how much the view holds, it is found out on the way there.
  const offered = inSight && !o.away && everythingDraws(known?.total ?? 1);
  const open = visit?.on === at.visits && visit.view === at.view && offered;
  const choice = useMemo<EverythingChoice>(
    () => ({
      on: open,
      toggle: () => setVisit(open ? null : { on: at.visits, view: at.view }),
      order,
      see: (order) => {
        setOrder(order);
        setVisit({ on: at.visits, view: at.view });
      },
    }),
    [open, at.visits, at.view, order, setOrder],
  );
  return {
    open,
    setOpen,
    offered,
    whole,
    order,
    setOrder,
    choice: offered ? choice : undefined,
    // It stands for the view: a search that finds little does not take it away.
    button: inSight && offered && (known?.more || open) ? choice : null,
    openNext: (view) => setVisit({ on: at.visits + 1, view }),
    zoom: (way) => {
      const to = CARD_SIZES.indexOf(size) + way;
      if (open) {
        if (way > 0) setOpen(false);
      } else if (CARD_SIZES[to]) onSize(CARD_SIZES[to]);
      else if (way < 0 && offered) setOpen(true);
    },
  };
}

/** What is known of a view with nothing searched in it, from when it last showed so. */
interface Known {
  total: number;
  /** It is taller than the window. */
  more: boolean;
}

function useKnown(
  grid: RefObject<GridHandle<ItemID, Item> | null>,
  view: ViewId,
  total: number,
  whole: boolean,
): Known | undefined {
  const known = useRef(new Map<ViewId, Known>());
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const ctl = grid.current?.controller;
    if (!whole || !ctl) return;
    const look = () => {
      // Not while the grid turns to other rows: for a moment it has none, and all is in sight.
      if (ctl.loading || ctl.viewportH === 0 || ctl.rows.items + ctl.waiting !== total) return;
      const more = ctl.docHeight() > ctl.viewportH + 1;
      const was = known.current.get(view);
      if (was?.more === more && was.total === total) return;
      known.current.set(view, { more, total });
      again();
    };
    look();
    return ctl.subscribe(look);
  }, [grid, view, total, whole]);
  return known.current.get(view);
}
