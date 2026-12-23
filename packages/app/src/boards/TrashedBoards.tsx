// The boards in the Trash, in one row over the items there: a board can be put back or deleted
// forever, which leaves the items on it in the library.
import type { Board, ItemID } from "@squurl/api/types";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  Menu,
  MenuContent,
  MenuItem,
} from "@squurl/ui";
import { type ReactElement, useCallback, useRef, useState } from "react";
import { displayName, fullName } from "../collections/names.ts";
import { onlyFirstReturn } from "../shell/keys.ts";
import { CANNOT_UNDO } from "../shell/trashWords.ts";
import { BoardCover } from "./BoardCover.tsx";
import { boardWait } from "./openWords.ts";
import type { Boards } from "./useBoards.ts";

export function TrashedBoards({ boards }: { boards: Boards }): ReactElement {
  const { list, drawing, records } = boards;
  const [menu, setMenu] = useState<{ board: Board; anchor: Element } | null>(null);
  const [asking, setAsking] = useState<Board | null>(null);
  // The words stay while the question fades out.
  const asked = useRef<Board | null>(null);
  if (asking) asked.current = asking;
  const answered = useRef(false);
  const want = useCallback((ids: readonly ItemID[]) => void records?.want(ids), [records]);
  const now = Date.now();
  return (
    <>
      <ul className="sq-trashed-boards" aria-label="Boards in the Trash">
        {list.trashed.map((b) => (
          <li key={b.id} className="sq-trashed-board">
            <button
              type="button"
              className="sq-unbutton sq-trashed-board-button"
              aria-haspopup="menu"
              aria-label={`${fullName(b)}, board, ${boardWait(b, now)}`}
              onClick={(e) => setMenu({ board: b, anchor: e.currentTarget })}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ board: b, anchor: e.currentTarget });
              }}
            >
              <BoardCover board={b} items={list.items} drawing={drawing} want={want} />
              <span className="sq-trashed-board-meta">
                <span className="sq-board-card-name">{fullName(b)}</span>
                <span className="sq-board-card-when">{boardWait(b, now)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Menu open={menu !== null} onOpenChange={(open) => !open && setMenu(null)}>
        {menu ? (
          <MenuContent
            anchor={menu.anchor}
            align="start"
            label={`Actions for ${displayName(menu.board)}`}
          >
            <MenuItem onClick={() => boards.restore(menu.board)}>Restore</MenuItem>
            <MenuItem
              onClick={() => {
                const { board } = menu;
                answered.current = false;
                // Once the menu has let go of the focus.
                setTimeout(() => setAsking(board));
              }}
            >
              Delete Forever…
            </MenuItem>
          </MenuContent>
        ) : null}
      </Menu>
      <Dialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent
          className="sq-shell-confirm"
          title={`Delete “${asked.current ? displayName(asked.current) : ""}” forever?`}
          description="The items on it stay in your library."
          actions={
            <>
              <DialogClose
                render={
                  <Button variant="neutral" onKeyDown={onlyFirstReturn}>
                    Cancel
                  </Button>
                }
              />
              <Button
                variant="ink"
                onKeyDown={onlyFirstReturn}
                onClick={() => {
                  if (!asking || answered.current) return;
                  answered.current = true;
                  void boards.deleteForever([asking]);
                  setAsking(null);
                }}
              >
                Delete Forever
              </Button>
            </>
          }
        >
          <p className="sq-shell-confirm-note">{CANNOT_UNDO}</p>
        </DialogContent>
      </Dialog>
    </>
  );
}
