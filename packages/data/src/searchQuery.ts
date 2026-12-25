// What the core is asked for a kept search.
import type { ItemFilter, ItemID, ItemSort, KeptSearch } from "@squurl/api/types";
import { conditionsFilter, likeOf, searchOrders } from "./conditions.ts";
import type { SearchClock } from "./days.ts";
import { chipsOf } from "./searches.ts";

/** What a kept search asks the core for. */
export interface SearchQuery {
  filter: ItemFilter;
  /** The order that was kept, or else the one the search brings; absent where the window's stands. */
  sort?: ItemSort;
  /** It asks for the pictures like this one, among those of the filter. */
  like?: ItemID;
}

/**
 * A kept search as a query, its days reckoned now: `kept.filter` holds them as they were when the
 * list was read, and a window stays open over midnight.
 */
export function searchQuery(kept: KeptSearch, clock: SearchClock): SearchQuery {
  const chips = chipsOf(kept);
  const text = (kept.words ?? "").trim();
  const like = likeOf(chips);
  const sort = kept.sort ?? searchOrders(chips, text)[0];
  return {
    // One with a condition this version cannot read has the core's word that it finds nothing.
    filter: kept.newer
      ? kept.filter
      : { ...conditionsFilter(chips, clock), ...(text ? { text } : {}) },
    ...(sort ? { sort } : {}),
    ...(like ? { like } : {}),
  };
}
