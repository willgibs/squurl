// Where a card's menu opens, and on which card: a right click, Shift-F10 or the context menu key, on
// a card that joins the selection (alone, if it was not in it). The menus themselves, the library's
// (ItemMenu.tsx) and the Trash's (grid/TrashMenu.tsx), are a part (shell/chosen.ts): one asked for
// before the part is here is kept, and opens then.
import type { Item, ItemID } from "@squurl/api/types";
import { type RefObject, useCallback, useEffect, useState } from "react";
import type { GridHandle } from "../grid/index.ts";

export type Grid = RefObject<GridHandle<ItemID, Item> | null>;

const CARD = ".sq-shell-grid [role='option'][data-idx]";

export interface CardMenu {
  /** What the menu stands beside, the card or the pointer's place; null while it is closed. */
  anchor: Element | { getBoundingClientRect(): DOMRect } | null;
  /** The card's item, once the grid has read it. */
  item: Item | undefined;
  /** Each opening's number, from 1. */
  opening: number;
  close(): void;
}

/** `on`: the grid whose cards have this menu is the page. */
export function useCardMenu(grid: Grid, on: boolean): CardMenu {
  const [at, setAt] = useState<Omit<CardMenu, "close">>({
    anchor: null,
    item: undefined,
    opening: 0,
  });
  const close = useCallback(
    () => setAt((was) => (was.anchor ? { ...was, anchor: null } : was)),
    [],
  );
  useEffect(() => {
    if (!on) return;
    const open = (
      e: MouseEvent | KeyboardEvent,
      beside: (card: HTMLElement) => CardMenu["anchor"],
    ) => {
      const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(CARD);
      const ctl = grid.current?.controller;
      const idx = Number(card?.dataset.idx);
      if (!card || !ctl || !(idx >= 0) || idx >= ctl.rows.count) return;
      e.preventDefault();
      if (!ctl.selection.has(ctl.rows.idAt(idx))) ctl.click(idx, { toggle: false, shift: false });
      const item = ctl.record(idx);
      const anchor = beside(card);
      setAt((was) => ({ anchor, item, opening: was.opening + 1 }));
    };
    const onContext = (e: MouseEvent) => {
      const { clientX: x, clientY: y } = e;
      open(e, () => ({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) open(e, (card) => card);
    };
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("keydown", onKey);
      // Another page has other cards.
      close();
    };
  }, [grid, on, close]);
  return { ...at, close };
}
