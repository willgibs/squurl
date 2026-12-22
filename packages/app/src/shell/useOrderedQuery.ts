// What a search asks the core, in the order it is shown: for the library's page and for the library
// beside a board.
import type { ItemID, ItemSort, RGB24 } from "@squurl/api/types";
import { colorOf, LIKE_FIRST, type LikeAsk, likeOf, type ViewQuery } from "@squurl/data";
import { useCallback, useMemo, useState } from "react";
import { PREFERENCES, usePreference } from "../preferences.ts";
import type { SearchState } from "./useSearchConditions.tsx";
import { type ColorSort, colorOrder, queryFor, type ViewId, type ViewOrder } from "./views.ts";

export interface OrderedQuery {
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
  /** What the core is asked: null while it is not `on`. */
  query: ViewQuery | null;
  /** The picture whose likes are asked for, or null. */
  like: LikeAsk | null;
}

export function useOrderedQuery(search: SearchState, view: ViewId, on: boolean): OrderedQuery {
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
    () => (on ? queryFor(view, text, sent, kinds, filter) : null),
    [on, view, text, sent, kinds, filter],
  );
  return {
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
