// A kept search's menu: on its row in the sidebar, on its shelf and beside its name.
import type { KeptSearch } from "@squurl/api/types";
import { MenuContent, MenuItem, MenuSeparator } from "@squurl/ui";
import type { ReactElement } from "react";
import { displayName } from "../collections/names.ts";
import type { MenuAnchor } from "../collections/Shelf.tsx";
import { PLAY } from "../shell/views.ts";

export function SearchMenu(p: {
  kept: KeptSearch;
  anchor: MenuAnchor | null;
  /** F2, Delete and ⌥↑ work where the menu was opened, so it names them. */
  keys?: boolean;
  /** False where the searches stand in another order than their own. */
  canMove?: boolean;
  /** Its place among the kept searches, and how many there are. */
  index: number;
  count: number;
  finalFocus(how: unknown, movedOn: boolean): HTMLElement | null;
  /** Absent where it is open. */
  onOpen: (() => void) | undefined;
  /** Absent on the page of shelves, which plays nothing. */
  onPlay?: (() => void) | undefined;
  onRename(): void;
  /** Absent for one that finds nothing. */
  onNewBoard: (() => void) | undefined;
  onMove(by: number): void;
  onDelete(): void;
}): ReactElement {
  const key = (shortcut: string) => (p.keys ? { shortcut } : {});
  return (
    <MenuContent
      anchor={p.anchor}
      align="start"
      label={`Actions for ${displayName(p.kept)}`}
      finalFocus={p.finalFocus}
    >
      {p.onOpen ? <MenuItem onClick={p.onOpen}>Open</MenuItem> : null}
      {p.onPlay ? <MenuItem onClick={p.onPlay}>{PLAY}</MenuItem> : null}
      <MenuItem {...key("F2")} takesFocus onClick={p.onRename}>
        Rename
      </MenuItem>
      {p.onNewBoard ? (
        <MenuItem takesFocus onClick={p.onNewBoard}>
          New Board from Search
        </MenuItem>
      ) : null}
      {p.count > 1 && p.canMove !== false ? (
        <>
          <MenuSeparator />
          <MenuItem {...key("⌥↑")} disabled={p.index <= 0} onClick={() => p.onMove(-1)}>
            Move Up
          </MenuItem>
          <MenuItem {...key("⌥↓")} disabled={p.index >= p.count - 1} onClick={() => p.onMove(1)}>
            Move Down
          </MenuItem>
        </>
      ) : null}
      <MenuSeparator />
      <MenuItem {...key("⌫")} onClick={p.onDelete}>
        Delete Search
      </MenuItem>
    </MenuContent>
  );
}
