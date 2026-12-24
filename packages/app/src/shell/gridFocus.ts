import { swallowHeldReturn } from "@squurl/ui";
import type { RefObject } from "react";
import { focusIsFree } from "./focus.ts";

/**
 * To the grid, a frame on, where no control has the focus by then: what showed in its place has
 * gone. A Return still held from the press that did it opens no card.
 */
export function focusGridAfter(grid: RefObject<{ focus(): void } | null>): void {
  swallowHeldReturn();
  requestAnimationFrame(() => {
    if (focusIsFree()) grid.current?.focus();
  });
}
