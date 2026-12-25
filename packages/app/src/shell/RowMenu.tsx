// The menu of a row in the sidebar, a collection's or a board's: what the menu on its own page has,
// less the keys, which act there. A row is renamed in its place, so asking for it takes nobody from
// what they look at.
import type { Board, Collection } from "@squurl/api/types";
import { coreOrder, siblingIndex, siblingPlace } from "@squurl/data";
import { Menu, Popover, type RailMenuAnchor } from "@squurl/ui";
import { type ReactElement, useState } from "react";
import { BoardCardMenu } from "../boards/BoardCardMenu.tsx";
import type { Boards } from "../boards/useBoards.ts";
import { CollectionMenu, ColorPicker } from "../collections/CollectionMenu.tsx";
import { NameField } from "../collections/NameField.tsx";
import { displayName, fullName } from "../collections/names.ts";
import type { CollectionsController } from "../collections/useCollections.ts";
import { isBoardID, type RailItem, rowOf } from "./Rail.tsx";

export interface RowMenuAt {
  of: RailItem;
  anchor: RailMenuAnchor;
}

export interface RowMenuProps {
  at: RowMenuAt | null;
  onClose(): void;
  collections: readonly Collection[];
  ctl: CollectionsController;
  boards: Boards;
  onOpen(of: RailItem): void;
  onRename(of: RailItem): void;
  onNewBoard(of: Collection): void;
  focusGrid(): void;
}

const isBoard = (x: RailItem): x is Board => isBoardID(x.id);

export function RowMenu(p: RowMenuProps): ReactElement {
  const { at, ctl } = p;
  const [colorFor, setColorFor] = useState<Collection | null>(null);
  // Back to the row, or to the grid where it is gone.
  const back = () => {
    const from = at?.anchor instanceof HTMLElement ? at.anchor : at && rowOf(at.of.id);
    if (from?.isConnected) return from;
    p.focusGrid();
    return null;
  };
  const of = at?.of;
  const own = coreOrder(p.collections);
  return (
    <>
      <Menu open={at !== null} onOpenChange={(open) => !open && p.onClose()}>
        {!at || !of ? null : isBoard(of) ? (
          <BoardCardMenu
            board={of}
            anchor={at.anchor}
            finalFocus={back}
            onOpen={() => p.onOpen(of)}
            onRename={() => p.onRename(of)}
            onTrash={() => p.boards.trash(of)}
          />
        ) : (
          <CollectionMenu
            state={{ collection: of, anchor: at.anchor }}
            canMove
            {...siblingPlace(own, of.id)}
            finalFocus={back}
            onOpen={() => p.onOpen(of)}
            onRename={() => p.onRename(of)}
            onColor={() => setColorFor(of)}
            onResetCover={() => void ctl.setCover(of, null)}
            onNewBoard={of.itemCount > 0 ? () => p.onNewBoard(of) : undefined}
            onMove={(by) => {
              const to = siblingIndex(own, of.id, by);
              if (to !== null) void ctl.move(of, own, to);
            }}
            all={p.collections}
            onNest={(parent) => void ctl.nest(of, parent)}
            onDelete={() => void ctl.remove(of, p.collections)}
          />
        )}
      </Menu>
      <Popover open={colorFor !== null} onOpenChange={(open) => !open && setColorFor(null)}>
        {colorFor ? (
          <ColorPicker
            c={colorFor}
            anchor={rowOf(colorFor.id)}
            finalFocus={() => rowOf(colorFor.id)}
            onPick={(hex) => {
              setColorFor(null);
              void ctl.setColor(colorFor, hex);
            }}
          />
        ) : null}
      </Popover>
    </>
  );
}

/** The field in which a row is renamed, in its place. */
export function RowName(p: {
  of: RailItem;
  ctl: CollectionsController;
  boards: Boards;
  onDone(): void;
}): ReactElement {
  const { of } = p;
  return (
    <NameField
      initial={fullName(of)}
      label={`Rename ${displayName(of)}`}
      onDone={(name, left) => {
        p.onDone();
        // Left by a click or Tab, the focus stays where it went.
        if (!left) requestAnimationFrame(() => rowOf(of.id)?.focus());
        if (name === null) return;
        if (isBoard(of)) p.boards.rename(of, name);
        else void p.ctl.rename(of, name);
      }}
    />
  );
}
