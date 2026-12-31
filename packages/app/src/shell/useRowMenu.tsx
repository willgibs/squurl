import type { Collection, CollectionID, KeptSearch } from "@squurl/api/types";
import { isSearchID, isSearchShelf, type Shelved } from "@squurl/data";
import type { RailMenuAnchor } from "@squurl/ui";
import { type ReactElement, useCallback, useState } from "react";
import type { Boards } from "../boards/useBoards.ts";
import type { CollectionsController } from "../collections/useCollections.ts";
import { usePart } from "../lazy.ts";
import type { KeptSearches } from "../searches/useKeptSearches.ts";
import { smallPart } from "./parts.ts";
import { isBoardID, type RailItem } from "./Rail.tsx";
import type { RowMenuAt } from "./RowMenu.tsx";
import { collectionView, searchView, type ViewId } from "./views.ts";

export interface RowMenus {
  /** Opens the menu of a row in the sidebar. */
  open(of: RailItem, anchor: RailMenuAnchor): void;
  /** The same menu beside the name of the kept search or the collection that shows. */
  onPage(of: KeptSearch | Collection, anchor: RailMenuAnchor): void;
  /** A new board of everything in a collection, or of what a search finds now. */
  newBoard(of: Shelved): void;
  /** The row whose menu is open. */
  menuOf: RailItem["id"] | null;
  /** The row whose name is being written, and its field. */
  naming: { id: RailItem["id"]; field: ReactElement } | null;
  menu: ReactElement | null;
}

/** The menus of the sidebar's rows (RowMenu.tsx), and the field that renames one in its place. */
export function useRowMenu(o: {
  collections: readonly Collection[];
  hidden: readonly Collection[];
  savesTo: CollectionID | null;
  ctl: CollectionsController;
  searches: readonly KeptSearch[];
  kept: KeptSearches;
  boards: Boards;
  showRow(view: ViewId): void;
  /** `RowMenuProps.onSaveFile`. */
  onSaveFile: ((id: CollectionID, row: HTMLElement | null) => void) | undefined;
  /** Goes to a collection or a kept search and plays it. */
  onPlay(view: ViewId): void;
  focusGrid(): void;
}): RowMenus {
  const { ctl, kept, boards } = o;
  const [at, setAt] = useState<RowMenuAt | null>(null);
  const [named, setNamed] = useState<RailItem | null>(null);
  const Small = usePart(smallPart, at !== null || named !== null);
  const newBoard = (of: Shelved) =>
    isSearchShelf(of)
      ? void kept.newBoard(of, boards.create)
      : boards.create({ collectionId: of.id });
  return {
    open: useCallback((of, anchor) => setAt({ of, anchor }), []),
    onPage: useCallback((of, anchor) => setAt({ of, anchor, onPage: true }), []),
    newBoard,
    menuOf: at && !at.onPage ? at.of.id : null,
    naming:
      named && Small
        ? {
            id: named.id,
            field: (
              <Small.RowName
                key={named.id}
                of={named}
                ctl={ctl}
                kept={kept}
                boards={boards}
                onDone={() => setNamed(null)}
              />
            ),
          }
        : null,
    menu: Small ? (
      <Small.RowMenu
        at={at}
        onClose={() => setAt(null)}
        collections={o.collections}
        hidden={o.hidden}
        savesTo={o.savesTo}
        ctl={ctl}
        searches={o.searches}
        kept={kept}
        boards={boards}
        onOpen={(of) => {
          if (isBoardID(of.id)) boards.show(of.id);
          else o.showRow(isSearchID(of.id) ? searchView(of.id) : collectionView(of.id));
        }}
        onRename={setNamed}
        onNewBoard={newBoard}
        onSaveFile={o.onSaveFile}
        onPlay={(of) => o.onPlay(isSearchShelf(of) ? searchView(of.id) : collectionView(of.id))}
        focusGrid={o.focusGrid}
      />
    ) : null,
  };
}
