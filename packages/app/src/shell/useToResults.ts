// From the search field to the first of what it found, by ↓ or Return. Return comes right after
// the last letter, before the core has been asked: then it is gone to as soon as it is there.
import type { Item, ItemID } from "@squurl/api/types";
import { type RefObject, useEffect, useState } from "react";
import type { GridHandle } from "../grid/index.ts";
import { useEvent } from "./hooks.ts";
import type { LibraryRows } from "./useLibraryRows.ts";
import type { SearchState } from "./useSearchConditions.tsx";

export function useToResults(o: {
  search: SearchState;
  rows: LibraryRows;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  field: RefObject<HTMLInputElement | null>;
}): () => void {
  const { search, rows, grid, field } = o;
  const now = JSON.stringify([search.words, search.chips, search.kinds]);
  const [asked, setAsked] = useState<string | null>(null);
  const found = search.rests && rows.answered;
  const { error } = rows;
  const { total } = rows.status;
  useEffect(() => {
    if (asked === null) return;
    // Other words, or a person who has gone elsewhere meanwhile, are not taken away.
    const waits = asked === now && document.activeElement === field.current;
    if (waits && !found && !error) return;
    setAsked(null);
    if (waits && found && total > 0)
      grid.current?.controller.setFocus(0, { scroll: true, domFocus: true });
  }, [asked, now, found, error, total, grid, field]);
  return useEvent(() => setAsked(now));
}
