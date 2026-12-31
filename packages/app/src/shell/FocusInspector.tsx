import type { Board, BoardID, Collection, Item, ItemID, RGB24, Tag } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { LibraryStore } from "@squurl/data";
import { type ReactElement, useMemo } from "react";
import { comparable, type Opening } from "../compare/comparing.ts";
import { usePart } from "../lazy.ts";
import type { FocusPage } from "./focusPage.ts";
import { useEvent } from "./hooks.ts";
import type { BoardsSource } from "./InspectorBoards.tsx";
import type { SimilarSource } from "./InspectorSimilar.tsx";
import type { MediaOf } from "./media.ts";
import { inspectorPart } from "./parts.ts";
import { ROW_ASKS } from "./similarAsks.ts";
import type { InspectorPlacing } from "./useInspectorPlace.ts";
import type { SaveEdits } from "./useSaveEdits.ts";
import type { Stage } from "./useStage.ts";
import type { Rect } from "./zoom.ts";

export interface FocusInspectorProps extends SaveEdits {
  client: CoreClient;
  stage: Stage;
  inspector: InspectorPlacing;
  /** What stands on the stage in place of a picture. */
  page: FocusPage["kind"] | undefined;
  collections: readonly Collection[];
  tags: readonly Tag[];
  /** For the text read in its pictures. */
  library: LibraryStore | null;
  mediaOf: MediaOf;
  fileMissing: boolean;
  /** The words the save was looked for with, "" without. */
  search: string;
  onReveal: ((id: ItemID) => Promise<void>) | undefined;
  /** Takes the save shown out of the Trash. */
  onRestore(): Promise<unknown>;
  /** The grid under a search for what is like this picture, or for a color of it. */
  onMoreLike(id: ItemID): void;
  /** Looks at the picture that is open and one that is like it together; absent where it cannot. */
  onCompare?: ((opening: Opening) => void) | undefined;
  onShowColor(color: RGB24): void;
  /** Every board, and what opens one at an item that is on it. */
  boards: readonly Board[];
  onOpenBoard(board: BoardID, item: ItemID): void;
  /** Everything whose maker is this. */
  onShowMaker(name: string): void;
}

/** Where the open picture is seen, without the tile behind it. */
function pictureAt(img: HTMLImageElement | null | undefined): Rect | null {
  if (!img) return null;
  const { x, y, width: w, height: h } = img.getBoundingClientRect();
  const edge = (parseFloat(getComputedStyle(img).paddingLeft) || 0) * (w / img.offsetWidth);
  return { x: x + edge, y: y + edge, w: w - 2 * edge, h: h - 2 * edge };
}

/** What stands around the save in the focused view: the Inspector, for the save on the stage. */
export function FocusInspector({
  client,
  stage,
  inspector,
  mediaOf,
  onMoreLike,
  onCompare,
  boards: all,
  onOpenBoard,
  ...given
}: FocusInspectorProps): ReactElement | null {
  const Inspector = usePart(inspectorPart, stage.id !== null);
  const { show, item: shown, way, morph } = stage;
  const compareWith = useEvent((item: Item, at: Rect) => {
    if (!onCompare || !comparable(shown) || !comparable(item)) return show(item.id, item);
    const open = pictureAt(morph.current?.image);
    const seen = new Map([[item.id, at]]);
    if (open) seen.set(shown.id, open);
    onCompare({ items: [shown, item], from: { id: shown.id, way, at: seen } });
  });
  const offers = onCompare !== undefined && comparable(shown) && !given.page;
  // The nearest pictures come from the library, not from the window's search. By this question, the
  // only one of its kind without a filter, the core knows which picture is open and reads it next.
  const similar = useMemo<SimilarSource>(
    () => ({
      load: async (id) => {
        const near = await client.call("items.similar", { id, limit: ROW_ASKS });
        if (near.rows.length === 0) return [];
        const got = await client.call("items.get", { ids: near.rows.map((r) => r[0]) });
        const byId = new Map(got.items.map((i) => [i.id, i]));
        return near.rows.flatMap((r) => byId.get(r[0]) ?? []);
      },
      srcOf: (item: Item) => mediaOf(item, "card"),
      onOpen: (item: Item) => show(item.id, item),
      onMore: onMoreLike,
      ...(offers ? { onCompare: compareWith } : {}),
    }),
    [client, mediaOf, show, onMoreLike, offers, compareWith],
  );
  const boards = useMemo<BoardsSource>(
    () => ({
      load: async (id) =>
        (await client.call("items.get", { ids: [id], boards: true })).boards ?? [],
      all,
      onOpen: onOpenBoard,
    }),
    [client, all, onOpenBoard],
  );
  if (!stage.id || !Inspector) return null;
  return (
    <Inspector
      {...given}
      item={stage.item}
      similar={similar}
      boards={boards}
      stage={stage.controls}
      id={inspector.id}
      shown={inspector.shown}
      onShow={inspector.showOnce}
    />
  );
}
