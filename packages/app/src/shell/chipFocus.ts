// Where focus goes when a chip is removed (the Inspector's tags and collections): to the chip
// that takes its place, else the one before, else the row's own control.
import { type RefObject, useLayoutEffect, useRef } from "react";

export interface ChipFocus {
  /** A chip's removal was asked for: focus follows once the core has removed it. */
  removing(id: string): void;
  /** The removal was refused: focus stays where it is. */
  failed(): void;
}

export function useChipFocus(
  ids: readonly string[],
  row: RefObject<HTMLElement | null>,
  fallback: () => HTMLElement | null,
): ChipFocus {
  const shown = useRef(ids);
  const want = useRef<{ gone: string; next: string | null } | null>(null);
  // Moved while rendering, before the removed chip leaves the page: once the focused element is
  // gone, focus has already dropped to the body and the focused view takes it.
  const w = want.current;
  if (w && !ids.includes(w.gone)) {
    want.current = null;
    const at = w.next && ids.includes(w.next) ? shown.current.indexOf(w.next) : -1;
    const removes = row.current?.querySelectorAll<HTMLElement>(".sq-tag-remove");
    ((at >= 0 ? removes?.[at] : null) ?? fallback())?.focus();
  }
  useLayoutEffect(() => {
    shown.current = ids;
  });
  return {
    removing(id) {
      const i = ids.indexOf(id);
      want.current = { gone: id, next: ids[i + 1] ?? ids[i - 1] ?? null };
    },
    failed() {
      want.current = null;
    },
  };
}
