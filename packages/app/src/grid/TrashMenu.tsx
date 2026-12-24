// A card's menu in the Trash (board R11-1, A, w6): Restore, Delete Forever…, then Open and, for one
// item with an address, Copy link address. Nothing else that changes an item is offered here. It
// opens as the library's card menu does (collections/cardMenu.ts).
import type { ItemID } from "@squurl/api/types";
import { Icon, Menu, MenuContent, MenuItem, MenuSeparator } from "@squurl/ui";
import { RotateCcw, Trash2 } from "lucide-react";
import type { ReactElement } from "react";
import type { CardMenu, Grid } from "../collections/cardMenu.ts";
import { linkAddress } from "../shell/address.ts";
import { copyText } from "../shell/clipboard.ts";
import { plural } from "../shell/messages.ts";

export interface TrashMenuProps {
  grid: Grid;
  menu: CardMenu;
  /** How many items are selected (the menu reads it once open). */
  selected: number;
  onRestore(): void;
  onDeleteForever(): void;
  /** Opens the item in the focused view. */
  onOpen(id: ItemID): void;
}

export function TrashMenu(p: TrashMenuProps): ReactElement {
  const { anchor, item: target, close } = p.menu;
  const { grid } = p;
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
