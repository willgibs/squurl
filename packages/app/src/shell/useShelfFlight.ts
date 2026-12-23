import type { Item, ItemID } from "@squurl/api/types";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { GridHandle } from "../grid/index.ts";
import { smallPart } from "./parts.ts";
import type { ShelfFlight } from "./shelfFlight.ts";

/**
 * The shell's one flight, over `area`. It comes with the Collections page, which it leaves or
 * arrives at: null until that is here.
 */
export function useShelfFlight(
  area: RefObject<HTMLElement | null>,
  grid: RefObject<GridHandle<ItemID, Item> | null>,
): () => ShelfFlight | null {
  const flight = useRef<ShelfFlight | null>(null);
  useEffect(() => () => flight.current?.end(), []);
  return useCallback(() => {
    const Small = smallPart.ready();
    if (Small)
      flight.current ??= new Small.ShelfFlight(
        () => area.current,
        () => grid.current,
      );
    return flight.current;
  }, [area, grid]);
}
