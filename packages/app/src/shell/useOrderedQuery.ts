// What a search asks the core, in the order it is shown: for the library's page and for the library
// beside a board.
import type { ItemID, ItemSort, RGB24 } from "@squurl/api/types";
import { colorOf, LIKE_FIRST, type LikeAsk, likeOf, type ViewQuery } from "@squurl/data";
import { useCallback, useMemo, useState } from "react";
import { PREFERENCES, usePreference } from "../preferences.ts";
import type { SearchState } from "./useSearchConditions.tsx";
import {
  type ChosenSort,
  queryFor,
  type SearchOrder,
  searchOrder,
  searchOrders,
  type ViewId,
  type ViewOrder,
} from "./views.ts";

export interface OrderedQuery {
  /** The order as the View menu shows it: under a search that brings its own, that one. */
  order: ViewOrder;
  setOrder(order: ViewOrder): void;
  /** Another order for as long as this view is looked at, null for no other; the window's own stays. */
  visitOrder(order: ItemSort | null): void;
  /** The window's own order, which a search leaves alone. */
  stored: ItemSort;
  /** A "Like" chip rules the order ("Most Alike" is offered). */
  alike: boolean;
  /** Else the orders the search brings: "Closest Color", "Best Match". */
  orders: readonly SearchOrder[];
  /** Shows the pictures most like this one, as a search. */
  showLike(id: ItemID): void;
  showColor(color: RGB24): void;
  /** Asks for more of the pictures like one ("Show 50 More"). */
  setLikeLimit(limit: number): void;
  /** What the core is asked: null while it is not `on`. */
  query: ViewQuery | null;
  /** The words and conditions in it that a person searched for, as one string; "" with none. */
  searched: string;
  /** The picture whose likes are asked for, or null. */
  like: LikeAsk | null;
}

export function useOrderedQuery(
  search: SearchState,
  view: ViewId,
  on: boolean,
  /** Another number each time a view is gone to, also the one that shows. */
  came = 0,
): OrderedQuery {
  // One order for every view of the library, remembered. A "Like" chip, a Color chip and words each
  // bring one of their own: another order chosen under a search re-sorts what it found and leaves
  // the remembered order alone, and a new picture or color, or the next words after none, start in
  // their own again.
  const [stored, setStored] = usePreference(PREFERENCES.order);
  const likeId = likeOf(search.chips);
  const { add, chips, text, kinds, filter } = search;
  const color = colorOf(chips);
  const orders = useMemo(() => searchOrders(chips, text), [chips, text]);
  const [chosen, setChosen] = useState<ChosenSort | null>(null);
  const own = searchOrder(chips, text, chosen);
  // Once the search has another color, or no longer the order chosen, that choice is forgotten.
  if (chosen !== null && (own !== chosen.sort || chosen.color !== color)) setChosen(null);
  const [visit, setVisit] = useState<{ came: number; sort: ItemSort } | null>(null);
  const sent: ItemSort = own ?? (visit?.came === came ? visit.sort : stored);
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
      else if (order === "alike") return;
      else if (orders.length > 0) setChosen({ color, sort: order });
      else {
        setVisit(null);
        setStored(order);
      }
    },
    [like, orders, color, setStored],
  );
  const visitOrder = useCallback(
    (sort: ItemSort | null) => {
      // Under a search the order chosen is that search's alone already.
      if (like) setLikeAsk({ ...like, sort });
      else if (orders.length > 0) setChosen(sort && { color, sort });
      else setVisit(sort && { came, sort });
    },
    [like, orders, color, came],
  );
  const setLikeLimit = (limit: number) => like && setLikeAsk({ ...like, limit });

  const showLike = useCallback(
    (id: ItemID) => {
      setLikeAsk({ id, limit: LIKE_FIRST, sort: null });
      add({ type: "like", id });
    },
    [add],
  );
  const showColor = useCallback((color: RGB24) => add({ type: "color", color }), [add]);

  const query = useMemo(
    () => (on ? queryFor(view, text, sent, kinds, filter) : null),
    [on, view, text, sent, kinds, filter],
  );
  const words = text.trim();
  const searched = words || chips.length > 0 ? JSON.stringify([words, chips]) : "";
  return {
    order: like ? (like.sort ?? "alike") : sent,
    setOrder,
    visitOrder,
    stored,
    alike: like !== null,
    orders,
    showLike,
    showColor,
    setLikeLimit,
    query,
    searched,
    like,
  };
}
