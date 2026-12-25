import type { Collection } from "@squurl/api/types";
import type { RailMenuAnchor } from "@squurl/ui";
import { type ReactElement, useCallback, useState } from "react";
import type { Boards } from "../boards/useBoards.ts";
import type { CollectionsController } from "../collections/useCollections.ts";
import { usePart } from "../lazy.ts";
import { smallPart } from "./parts.ts";
import { isBoardID, type RailItem } from "./Rail.tsx";
import type { RowMenuAt } from "./RowMenu.tsx";
import { collectionView, type ViewId } from "./views.ts";

export interface RowMenus {
  /** Opens the menu of a row in the sidebar. */
  open(of: RailItem, anchor: RailMenuAnchor): void;
  /** The row whose menu is open. */
  menuOf: RailItem["id"] | null;
  /** The row whose name is being written, and its field. */
  naming: { id: RailItem["id"]; field: ReactElement } | null;
  menu: ReactElement | null;
}

/** The menus of the sidebar's rows (RowMenu.tsx), and the field that renames one in its place. */
export function useRowMenu(o: {
  collections: readonly Collection[];
  ctl: CollectionsController;
  boards: Boards;
  showRow(view: ViewId): void;
  focusGrid(): void;
}): RowMenus {
  const { ctl, boards } = o;
  const [at, setAt] = useState<RowMenuAt | null>(null);
  const [named, setNamed] = useState<RailItem | null>(null);
  const Small = usePart(smallPart, at !== null || named !== null);
  return {
    open: useCallback((of, anchor) => setAt({ of, anchor }), []),
    menuOf: at?.of.id ?? null,
    naming:
      named && Small
        ? {
            id: named.id,
            field: (
              <Small.RowName
                key={named.id}
                of={named}
                ctl={ctl}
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
        ctl={ctl}
        boards={boards}
        onOpen={(of) => {
          if (isBoardID(of.id)) boards.show(of.id);
          else o.showRow(collectionView(of.id));
        }}
        onRename={setNamed}
        onNewBoard={(of) => boards.create({ collectionId: of.id })}
        focusGrid={o.focusGrid}
      />
    ) : null,
  };
}
