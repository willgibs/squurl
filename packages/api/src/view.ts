// What the person has in front of them: what is open in the window and what is selected (README,
// "What is selected or open"). The window says it, the core keeps it in memory, and whoever may read
// asks for it.
import { z } from "zod";
import { BoardNode } from "./boards.ts";
import { ItemFilter, ItemSort } from "./items.ts";
import { VIEW_GET_MAX, VIEW_SELECTED_MAX } from "./limits.ts";
import { BoardID, CollectionID, Cursor, ItemID, NodeID } from "./primitives.ts";
import { named } from "./registry.ts";

export { VIEW_GET_DEFAULT, VIEW_GET_MAX, VIEW_SELECTED_MAX } from "./limits.ts";

export const ViewQuery = named(
  "ViewQuery",
  z.object({
    filter: ItemFilter.optional(),
    sort: ItemSort.optional(),
    /** As items.query takes it. */
    closest: z.boolean().optional(),
  }),
  { description: "The query whose items the window shows, as it asked items.query for them." },
);

export const ViewSelection = named(
  "ViewSelection",
  z.discriminatedUnion("kind", [
    named(
      "ViewSelectedItems",
      z.object({
        kind: z.literal("items"),
        /** In the order the window shows them. Of a longer selection, its first ones. */
        ids: z.array(ItemID).min(1).max(VIEW_SELECTED_MAX),
      }),
    ),
    named(
      "ViewSelectedAll",
      z.object({
        kind: z.literal("all"),
        query: ViewQuery,
        /** The items the query finds that are not selected. */
        except: z.array(ItemID).max(VIEW_SELECTED_MAX),
      }),
    ),
    named(
      "ViewSelectedNodes",
      z.object({
        kind: z.literal("nodes"),
        /** Things on the board that is open. */
        ids: z.array(NodeID).min(1).max(VIEW_SELECTED_MAX),
      }),
    ),
  ]),
  {
    description:
      "What is selected. items: these. all: everything a query finds, but for some, so that selecting a whole library is said in a few words. nodes: things on the open board.",
  },
);

export const ViewSetParams = named(
  "ViewSetParams",
  z.object({
    /** The item that is open large, over whatever else is open. */
    itemId: ItemID.optional(),
    boardId: BoardID.optional(),
    /** The collection whose items the window shows. */
    collectionId: CollectionID.optional(),
    selected: ViewSelection.optional(),
  }),
  {
    description:
      "All that is open and selected now, in place of what was said before: what is left out is not open, or not selected.",
  },
);

export const ViewSetResult = named("ViewSetResult", z.object({}));

export const ViewGetParams = named(
  "ViewGetParams",
  z.object({
    /** How many selected things to return, 100 when left out. */
    limit: z.int().min(1).max(VIEW_GET_MAX).optional(),
    /** Goes on in the same selection. */
    cursor: Cursor.optional(),
  }),
);

export const ViewBoard = named("ViewBoard", z.object({ id: BoardID, name: z.string().max(200) }), {
  description: "The board that is open.",
});

export const ViewCollection = named(
  "ViewCollection",
  z.object({ id: CollectionID, name: z.string().max(200) }),
  { description: "The collection that is open." },
);

export const ViewGetResult = named(
  "ViewGetResult",
  z.object({
    /** Whether a window is open. Without one nothing is open or selected. */
    window: z.boolean(),
    /** The item that is open large. */
    itemId: ItemID.optional(),
    board: ViewBoard.optional(),
    collection: ViewCollection.optional(),
    /** How many things are selected: items in the grid, or things on the open board. */
    total: z.int().nonnegative(),
    /**
     * The items selected, on this page, in the order they are seen. On a board, those that the
     * things in `nodes` show, each once.
     */
    itemIds: z.array(ItemID).max(VIEW_GET_MAX),
    /**
     * On an open board, the things selected on it, on this page, as boards.get gives them, from
     * the top left to the bottom right. Absent when none is selected there.
     */
    nodes: z.array(BoardNode).max(VIEW_GET_MAX).optional(),
    /** Pass back for the next page of the same selection; null on the last page. */
    cursor: Cursor.nullable(),
    /**
     * Present when this client may not see boards: nothing is said of an open board or of what is
     * selected on one, nor that there is one.
     */
    boardsNotAllowed: z.literal(true).optional(),
  }),
  {
    description:
      "What the person has open and selected in the window. Items that are hidden or in the Trash are left out and not counted, and so is a board in the Trash.",
  },
);
