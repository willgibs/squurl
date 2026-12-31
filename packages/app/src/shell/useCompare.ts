// Two to four pictures looked at together: which of the chosen ones can be, and what is being
// compared. What draws it is a part of its own (compare/ComparePage.tsx).
import type { Item, ItemID } from "@squurl/api/types";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type CompareHandle, comparable, type Opening } from "../compare/comparing.ts";
import type { GridHandle } from "../grid/index.ts";
import { comparePart } from "./parts.ts";

export interface Comparison {
  /** What is compared, also while its pictures are on their way back; null while nothing is. */
  open: Opening | null;
  /** It has the window. */
  on: boolean;
  /** Whether what is chosen in the grid can be. */
  can: boolean;
  /** Compares what is chosen. */
  start(): void;
  /** Compares these, from the picture that is open. */
  begin(opening: Opening): void;
  onLeaving(leaving: boolean): void;
  end(): void;
  handle: RefObject<CompareHandle | null>;
}

export function useCompare(o: {
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  /** The chosen ones, while they are two to four. */
  few: readonly ItemID[];
  /** The grid is what is looked at, and not the Trash. */
  here: boolean;
  /** What the window shows: with any of it another, the comparison is over. */
  place: { mode: string; view: string; board: unknown; query: unknown };
}): Comparison {
  const { grid, few, here } = o;
  const { mode, view, board, query } = o.place;
  const [open, setOpen] = useState<Opening | null>(null);
  const [leaving, setLeaving] = useState(false);
  const handle = useRef<CompareHandle>(null);
  const recordOf = (id: ItemID) => grid.current?.controller.records?.get(id);
  // Its card shows a picture, not the words of one that has none or could not be drawn.
  const can =
    here &&
    few.length > 1 &&
    few.every((id) => comparable(recordOf(id)) && !grid.current?.showsWords(id));
  const begin = useCallback((opening: Opening) => {
    void comparePart.load().then(() => {
      setLeaving(false);
      setOpen(opening);
    });
  }, []);
  const end = useCallback(() => {
    setLeaving(false);
    setOpen(null);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: over as any of these changes.
  useEffect(() => end, [end, mode, view, board, query]);
  return {
    open,
    on: open !== null && !leaving,
    can,
    start: () => {
      // As they stand in the grid, so that none crosses another's way.
      const rows = grid.current?.controller.rows;
      const place = (id: ItemID) => rows?.indexOf(id) ?? 0;
      const items = [...few].sort((a, b) => place(a) - place(b)).map(recordOf);
      if (!can || !items.every(comparable)) return;
      // Those that are still on their way back turn round; others take their place.
      if (open?.items.every((i, n) => i.id === items[n]?.id)) handle.current?.again();
      else begin({ items });
    },
    begin,
    onLeaving: setLeaving,
    end,
    handle,
  };
}
