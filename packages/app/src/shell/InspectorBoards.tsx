// "Used in", in the Inspector's label: the boards an item is on, the one changed last first. A press
// opens the board at the item. Three have a row each; the rest wait behind a count beside the heading,
// so twenty take no more room than three. On no board there is nothing to say.
import type { Board, BoardID, HoldingBoard, Item, ItemID } from "@squurl/api/types";
import { Icon, Menu, MenuContent, MenuItem, MenuTrigger } from "@squurl/ui";
import { ChevronDown, LayoutDashboard } from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";
import { BoardMark } from "../boards/BoardMark.tsx";
import { displayName, fullName } from "../collections/names.ts";

/** What the section asks of the shell. */
export interface BoardsSource {
  load(id: ItemID): Promise<readonly HoldingBoard[]>;
  /** Every board, for their marks; another list when one of them has changed. */
  all: readonly Board[];
  /** Opens the board with the item chosen and in view. */
  onOpen(board: BoardID, item: ItemID): void;
}

const ROWS = 3;

export function InspectorBoards({
  item,
  source,
}: {
  item: Item;
  source: BoardsSource;
}): ReactElement | null {
  const { load, all, onOpen } = source;
  const [on, setOn] = useState<{ id: ItemID; boards: readonly HoldingBoard[] } | null>(null);
  // Asked again when any board has changed, as the item may have been put on it or taken off.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `all` says that one has.
  useEffect(() => {
    let live = true;
    const { id } = item;
    load(id).then(
      (boards) => live && setOn({ id, boards }),
      // What was known stays: it is no more than out of date.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [load, item.id, all]);
  if (on?.id !== item.id || on.boards.length === 0) return null;
  const mark = (id: BoardID) => {
    const board = all.find((b) => b.id === id);
    return board ? <BoardMark board={board} /> : <Icon icon={LayoutDashboard} size={16} />;
  };
  const rows = on.boards.slice(0, ROWS);
  const rest = on.boards.slice(ROWS);
  return (
    <section className="sq-inspector-boards" aria-labelledby="sq-inspector-boards">
      <div className="sq-shell-section-head">
        <h3 id="sq-inspector-boards">Used in</h3>
        {rest.length > 0 ? (
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  className="sq-unbutton sq-inspector-fold"
                  aria-label={`${rest.length} More ${rest.length === 1 ? "Board" : "Boards"}`}
                />
              }
            >
              {rest.length} More
              <Icon icon={ChevronDown} size={12} />
            </MenuTrigger>
            <MenuContent align="end" className="sq-inspector-boards-menu">
              {rest.map((b) => (
                <MenuItem key={b.id} icon={mark(b.id)} onClick={() => onOpen(b.id, item.id)}>
                  {displayName(b)}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        ) : null}
      </div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops a list's role with its bullets. */}
      <ul role="list" aria-labelledby="sq-inspector-boards">
        {rows.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              className="sq-unbutton sq-inspector-board"
              title={fullName(b)}
              onClick={(e) => e.detail <= 1 && onOpen(b.id, item.id)}
            >
              {mark(b.id)}
              <span className="sq-shell-chip-text">{fullName(b)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
