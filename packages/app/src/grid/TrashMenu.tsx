// A card's menu in the Trash (board R11-1, A, w6): Restore, Delete Forever…, then Open and, for one
// item with an address, Copy link address. Nothing else that changes an item is offered here. It
// opens as the library's card menu does: a right click, the context menu key or Shift-F10 on a
// card, which joins the selection (alone, if it was not in it).
import type { Item, ItemID } from "@squurl/api/types";
import { Icon, Menu, MenuContent, MenuItem, MenuSeparator } from "@squurl/ui";
import { RotateCcw, Trash2 } from "lucide-react";
import { type ReactElement, type RefObject, useCallback, useEffect, useState } from "react";
import { linkAddress } from "../shell/address.ts";
import { copyText } from "../shell/clipboard.ts";
import { plural } from "../shell/messages.ts";
import type { GridHandle } from "./MasonryGrid.tsx";

type Grid = RefObject<GridHandle<ItemID, Item> | null>;

const CARD = ".sq-shell-grid [role='option'][data-idx]";

export interface TrashMenuProps {
  grid: Grid;
  /** How many items are selected (the menu reads it once open). */
  selected: number;
  onRestore(): void;
  onDeleteForever(): void;
  /** Opens the item in the focused view. */
  onOpen(id: ItemID): void;
}

export function TrashMenu(p: TrashMenuProps): ReactElement {
  const [anchor, setAnchor] = useState<Element | { getBoundingClientRect(): DOMRect } | null>(null);
  const [target, setTarget] = useState<Item | undefined>(undefined);
  const { grid } = p;

  useEffect(() => {
    const open = (
      e: Event,
      card: HTMLElement,
      at: Element | { getBoundingClientRect(): DOMRect },
    ) => {
      const ctl = grid.current?.controller;
      const idx = Number(card.dataset.idx);
      if (!ctl || !(idx >= 0) || idx >= ctl.rows.count) return;
      e.preventDefault();
      if (!ctl.selection.has(ctl.rows.idAt(idx))) ctl.click(idx, { toggle: false, shift: false });
      setTarget(ctl.record(idx));
      setAnchor(at);
    };
    const onContext = (e: MouseEvent) => {
      const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(CARD);
      const { clientX: x, clientY: y } = e;
      if (card) open(e, card, { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
      const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(CARD);
      if (card) open(e, card, card);
    };
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("keydown", onKey);
    };
  }, [grid]);

  const close = useCallback(() => setAnchor(null), []);
  const run = (then: () => void) => () => {
    close();
    then();
  };
  const link = p.selected === 1 ? linkAddress(target) : undefined;
  return (
    <Menu
      open={anchor !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {anchor ? (
        <MenuContent
          anchor={anchor}
          label={plural(p.selected, "selected item")}
          finalFocus={(_, movedOn) => {
            if (!movedOn) grid.current?.focus();
            return false;
          }}
        >
          <MenuItem icon={<Icon icon={RotateCcw} />} onClick={run(p.onRestore)}>
            Restore
          </MenuItem>
          <MenuItem icon={<Icon icon={Trash2} />} onClick={run(p.onDeleteForever)}>
            Delete Forever…
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            onClick={run(() => {
              if (target) p.onOpen(target.id);
            })}
          >
            Open
          </MenuItem>
          {link ? <MenuItem onClick={() => void copyText(link)}>Copy Link Address</MenuItem> : null}
        </MenuContent>
      ) : null}
    </Menu>
  );
}
