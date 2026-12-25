// A board's menu: on its card on the Boards page and on its row in the sidebar.
import type { Board } from "@squurl/api/types";
import { MenuContent, MenuItem, MenuSeparator } from "@squurl/ui";
import type { ReactElement } from "react";
import { displayName } from "../collections/names.ts";

export function BoardCardMenu(p: {
  board: Board;
  anchor: Element | { getBoundingClientRect(): DOMRect };
  /** F2 and Delete work where the menu was opened, so it names them. */
  keys?: boolean;
  finalFocus(how: unknown, movedOn: boolean): HTMLElement | null;
  onOpen(): void;
  onRename(): void;
  onTrash(): void;
}): ReactElement {
  const key = (shortcut: string) => (p.keys ? { shortcut } : {});
  return (
    <MenuContent
      anchor={p.anchor}
      align="start"
      label={`Actions for ${displayName(p.board)}`}
      finalFocus={p.finalFocus}
    >
      <MenuItem takesFocus onClick={p.onOpen}>
        Open
      </MenuItem>
      <MenuItem {...key("F2")} takesFocus onClick={p.onRename}>
        Rename
      </MenuItem>
      <MenuSeparator />
      <MenuItem {...key("⌫")} takesFocus onClick={p.onTrash}>
        Move to Trash
      </MenuItem>
    </MenuContent>
  );
}
