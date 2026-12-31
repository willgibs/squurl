// The menu of a row in the sidebar, a collection's, a kept search's or a board's, and of a kept
// search's name over its grid: what the menu on its own page has, less the keys, which act there. A
// row is renamed in its place, so asking for it takes nobody from what they look at.
import type { Board, Collection, CollectionID, KeptSearch } from "@squurl/api/types";
import { coreOrder, isSearchShelf, siblingIndex, siblingPlace } from "@squurl/data";
import { Menu, Popover, type RailMenuAnchor } from "@squurl/ui";
import { type ReactElement, useState } from "react";
import { BoardCardMenu } from "../boards/BoardCardMenu.tsx";
import type { Boards } from "../boards/useBoards.ts";
import { CollectionMenu, ColorPicker } from "../collections/CollectionMenu.tsx";
import { NameField } from "../collections/NameField.tsx";
import { displayName, fullName } from "../collections/names.ts";
import type { CollectionsController } from "../collections/useCollections.ts";
import { SearchMenu } from "../searches/SearchMenu.tsx";
import type { KeptSearches } from "../searches/useKeptSearches.ts";
import { isBoardID, type RailItem, rowOf } from "./Rail.tsx";

export interface RowMenuAt {
  of: RailItem;
  anchor: RailMenuAnchor;
  /** On the page of what shows, beside its name there. A search is renamed there. */
  onPage?: boolean;
}

export interface RowMenuProps {
  at: RowMenuAt | null;
  onClose(): void;
  collections: readonly Collection[];
  /** Those out of sight. */
  hidden: readonly Collection[];
  savesTo: CollectionID | null;
  ctl: CollectionsController;
  searches: readonly KeptSearch[];
  kept: KeptSearches;
  boards: Boards;
  onOpen(of: RailItem): void;
  onRename(of: RailItem): void;
  onNewBoard(of: Collection | KeptSearch): void;
  onPlay(of: Collection | KeptSearch): void;
  /** Saves one as a file, from a panel at its row; absent where none can be written. */
  onSaveFile: ((id: CollectionID, row: HTMLElement | null) => void) | undefined;
  focusGrid(): void;
}

const isBoard = (x: RailItem): x is Board => isBoardID(x.id);

export function RowMenu(p: RowMenuProps): ReactElement {
  const { at, ctl, kept } = p;
  const [colorFor, setColorFor] = useState<Collection | null>(null);
  // What the menu was opened beside, for the colors where no row stands.
  const [beside, setBeside] = useState<Element | null>(null);
  const place = (id: CollectionID) => rowOf(id) ?? (beside as HTMLElement | null);
  // Back to the row, or to the name's button; to the grid where neither is there any more, as where
  // the name has become a field, which has the focus then.
  const back = (_: unknown, movedOn: boolean) => {
    const from = at?.anchor instanceof HTMLElement ? at.anchor : at && rowOf(at.of.id);
    if (from?.isConnected) return from;
    if (!movedOn) p.focusGrid();
    return null;
  };
  const of = at?.of;
  const own = coreOrder(p.collections);
  const isHidden = of !== undefined && p.hidden.some((c) => c.id === of.id);
  // Hidden with the one it lies in, it comes back with that one.
  const isWith = (c: Collection) => isHidden && !c.hiddenAt;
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
        ) : isSearchShelf(of) ? (
          <SearchMenu
            kept={of}
            anchor={at.anchor}
            index={p.searches.findIndex((s) => s.id === of.id)}
            count={p.searches.length}
            finalFocus={back}
            onOpen={kept.shown?.id === of.id ? undefined : () => p.onOpen(of)}
            onRename={() => (at.onPage ? kept.rename(of.id) : p.onRename(of))}
            onPlay={() => p.onPlay(of)}
            onNewBoard={() => p.onNewBoard(of)}
            onMove={(by) => kept.move(of.id, by)}
            onDelete={() => kept.remove(of.id)}
          />
        ) : (
          <CollectionMenu
            state={{ collection: of, anchor: at.anchor }}
            canMove={!isHidden}
            {...siblingPlace(own, of.id)}
            finalFocus={back}
            onOpen={at.onPage ? undefined : () => p.onOpen(of)}
            saves={p.savesTo === of.id}
            onSaves={() => void ctl.saveHere(p.savesTo === of.id ? null : of)}
            onRename={at.onPage && !rowOf(of.id) ? undefined : () => p.onRename(of)}
            onColor={() => {
              setBeside(at.anchor instanceof Element ? at.anchor : null);
              setColorFor(of);
            }}
            onResetCover={() => void ctl.setCover(of, null)}
            onPlay={of.itemCount > 0 && !isHidden ? () => p.onPlay(of) : undefined}
            onNewBoard={of.itemCount > 0 ? () => p.onNewBoard(of) : undefined}
            onSaveFile={
              p.onSaveFile && of.itemCount > 0
                ? () => p.onSaveFile?.(of.id, rowOf(of.id))
                : undefined
            }
            onMove={(by) => {
              const to = siblingIndex(own, of.id, by);
              if (to !== null) void ctl.move(of, own, to);
            }}
            all={isHidden ? p.hidden : p.collections}
            onNest={isHidden ? undefined : (parent) => void ctl.nest(of, parent)}
            isHidden={isHidden}
            onHide={
              isWith(of)
                ? undefined
                : () => void (isHidden ? ctl.unhide(of) : ctl.hide(of, p.collections))
            }
            onDelete={() => void ctl.remove(of, isHidden ? p.hidden : p.collections)}
          />
        )}
      </Menu>
      <Popover open={colorFor !== null} onOpenChange={(open) => !open && setColorFor(null)}>
        {colorFor ? (
          <ColorPicker
            c={colorFor}
            anchor={place(colorFor.id)}
            finalFocus={() => place(colorFor.id)}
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
  kept: KeptSearches;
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
        else if (isSearchShelf(of)) p.kept.renameTo(of.id, name);
        else void p.ctl.rename(of, name);
      }}
    />
  );
}
