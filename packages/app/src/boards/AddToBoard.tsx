// "Add to Board" for what is selected: a new board first, then the ones changed last, each with its
// mark. The same rows stand in the selection bar's menu and in a card's own.
import type { Board } from "@squurl/api/types";
import { Icon, MenuItem, MenuSeparator, MenuSubmenu } from "@squurl/ui";
import { Plus } from "lucide-react";
import type { ReactElement } from "react";
import { displayName } from "../collections/names.ts";
import { BoardMark } from "./BoardMark.tsx";

/** Boards offered at once; the rest wait behind one row. */
const FIRST = 5;

export interface AddToBoardChoices {
  boards: readonly Board[];
  onNew(): void;
  onAdd(board: Board): void;
}

export function AddToBoardRows({ boards, onNew, onAdd }: AddToBoardChoices): ReactElement {
  // One more than the first few needs no row of its own to hide behind.
  const first = boards.length > FIRST + 1 ? boards.slice(0, FIRST) : boards;
  const others = boards.slice(first.length);
  const row = (b: Board) => (
    <MenuItem
      key={b.id}
      icon={<BoardMark board={b} />}
      label={displayName(b)}
      onClick={() => onAdd(b)}
    >
      {displayName(b)}
    </MenuItem>
  );
  return (
    <>
      <MenuItem icon={<Icon icon={Plus} />} shortcut="⇧⌘N" takesFocus onClick={onNew}>
        New Board
      </MenuItem>
      {first.length > 0 ? <MenuSeparator /> : null}
      {first.map(row)}
      {others.length > 0 ? <MenuSubmenu label="Other Boards">{others.map(row)}</MenuSubmenu> : null}
    </>
  );
}
