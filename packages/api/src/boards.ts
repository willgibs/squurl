// Boards: a free canvas that arranges items, words, colors, arrows and frames.
// Why the shapes are these: docs/adr/0014-boards-in-1-0.md. The rules both cores follow: README, "Boards".
import { z } from "zod";
import { ClientStamp } from "./history.ts";
import { ItemKind, PaletteEntry, RGB24 } from "./items.ts";
import {
  BOARD_COORD_MAX,
  BOARD_MOVIE_SECONDS_MAX,
  BOARD_NODES_MAX,
  BOARD_PICTURE_MAX_SIDE,
  BOARD_PREVIEW_MAX,
  BOARD_TAKE_WORDS_MAX,
  BOARD_TEXT_MAX,
  PART_COLORS_MAX,
  SUBJECT_OUTLINE_MAX,
  SUBJECTS_MAX,
} from "./limits.ts";
import {
  ActivityID,
  BoardID,
  CollectionID,
  HexColor,
  ItemID,
  MAX_IDS,
  NodeID,
  Timestamp,
} from "./primitives.ts";
import { named } from "./registry.ts";

export {
  BOARD_BYTES_AT_ONCE,
  BOARD_BYTES_PER_DAY,
  BOARD_COORD_MAX,
  BOARD_EVENT_NODES_MAX,
  BOARD_MOVIE_SECONDS_MAX,
  BOARD_NODES_MAX,
  BOARD_PDF_PAGES_MAX,
  BOARD_PICTURE_MAX_SIDE,
  BOARD_PREVIEW_MAX,
  BOARD_TAKE_WORDS_MAX,
  BOARD_TEXT_MAX,
  BOARD_WORDS_MAX,
  PART_COLORS_MAX,
  SUBJECT_OUTLINE_MAX,
  SUBJECTS_MAX,
} from "./limits.ts";

const BoardName = z.string().min(1).max(200);
/** A position on a board, in the board's own pixels (CSS pixels at 100%); y grows downward. */
const Coordinate = z.number().min(-BOARD_COORD_MAX).max(BOARD_COORD_MAX);
const Side = z.number().min(0).max(BOARD_COORD_MAX);
const Gap = z.number().min(0).max(400);

/** From the furthest left a thing can start to the furthest right one can end. */
const Extent = z
  .number()
  .min(0)
  .max(BOARD_COORD_MAX * 3);

export const BoardBounds = named(
  "BoardBounds",
  z.object({ x: Coordinate, y: Coordinate, w: Extent, h: Extent }),
  { description: "The smallest box around everything on a board, in the board's own pixels." },
);

export const BoardPoint = named("BoardPoint", z.object({ x: Coordinate, y: Coordinate }));

// What a thing on a board is ------------------------------------------------

export const BoardCrop = named(
  "BoardCrop",
  z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0.001).max(1),
    h: z.number().min(0.001).max(1),
  }),
  {
    description:
      "The part of a picture that shows, as fractions of the whole picture from its top left; x + w and y + h are at most 1.",
  },
);

export const PicturePoint = named(
  "PicturePoint",
  z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  { description: "A point in a picture, as fractions of its width and height from its top left." },
);

/** A point on each thing that is meant, as items.subjects gives them. */
const Subjects = z.array(PicturePoint).min(1).max(SUBJECTS_MAX);

export const BoardLift = named(
  "BoardLift",
  z.object({
    /** A point on each thing that stands. Absent for everything that is found. */
    at: Subjects.optional(),
    /**
     * The part of the picture that was looked at, and that shows again once the picture is put back.
     * Absent for the whole picture.
     */
    from: BoardCrop.optional(),
  }),
  {
    description:
      "A thing is taken out of its picture: it stands on the board by itself, and what was around it is clear. The crop beside it is the part of the picture that shows, close around the thing. The file is never changed.",
  },
);

export const BoardFace = named("BoardFace", z.enum(["sans", "serif", "mono"]), {
  description: "The Mac's own typefaces: the system font, New York, SF Mono.",
});

export const BoardTextSize = named("BoardTextSize", z.enum(["s", "m", "l", "xl"]), {
  description:
    "Type size on its line height, in the board's pixels: s 16 on 23, m 24 on 33, l 44 on 50, xl 96 on 100.",
});

export const BoardTextAlign = named("BoardTextAlign", z.enum(["left", "center", "right"]));

export const BoardCorner = named(
  "BoardCorner",
  z.enum(["top_left", "top_right", "bottom_left", "bottom_right"]),
);

const Words = z.string().min(1).max(BOARD_TEXT_MAX);
const Bend = z.number().min(-1).max(1);
const FrameTitle = z.string().max(200);

export const BoardTakeKind = named(
  "BoardTakeKind",
  z.enum(["color", "type", "layout", "mood", "detail", "not_this"]),
  {
    description:
      "What of a picture is meant: its color, its type (the letters), its layout, its mood or a detail. not_this turns it around: with others, leave those alone; by itself, leave all of it alone.",
  },
);

export const BoardTake = named(
  "BoardTake",
  z.object({
    /** Each once, in the order they are listed in. Empty when words say it all. */
    kinds: z.array(BoardTakeKind).max(6),
    /** One line of the person's own, such as "how the numerals sit". */
    words: z.string().min(1).max(BOARD_TAKE_WORDS_MAX).optional(),
  }),
  {
    description:
      "What a picture is on this board for: what to take from it, or to leave. It says at least one of kinds and words, and stands under the picture as its caption.",
  },
);

export const BoardNodeItem = named(
  "BoardNodeItem",
  z.object({
    /** The item that shows here, of any kind. Absent once that item was deleted forever. */
    itemId: ItemID.optional(),
    /** Absent for the whole picture. */
    crop: BoardCrop.optional(),
    /** Absent for a picture with its ground. */
    lift: BoardLift.optional(),
    /** Absent where nobody has said what it is for. */
    take: BoardTake.optional(),
  }),
  {
    description:
      "An item's place on a board. It fills its box; when the shapes differ the picture is cut evenly, never stretched.",
  },
);

export const BoardNodeText = named(
  "BoardNodeText",
  z.object({
    text: Words,
    face: BoardFace,
    size: BoardTextSize,
    bold: z.boolean(),
    align: BoardTextAlign,
    /** The quieter of the board's two inks. A color, when there is one, wins. */
    muted: z.boolean(),
    /** Absent for the board's own ink, which is dark on light and light on dark. */
    color: HexColor.optional(),
  }),
  { description: "Words on the board itself. Lines wrap at the box's width." },
);

export const BoardNodeColor = named("BoardNodeColor", z.object({ color: HexColor }));

export const BoardNodeArrow = named(
  "BoardNodeArrow",
  z.object({
    /** The corner of its box the arrow starts at. Its head is at the opposite corner. */
    start: BoardCorner,
    /**
     * How far the line bows, as a share of its length: 0 is straight, more than 0 bows to the
     * right of its direction, less to the left. The line is one quadratic curve; its control point
     * is the middle of the straight line plus bend times (-dy, dx), (dx, dy) being start to head.
     */
    bend: Bend,
  }),
  { description: "An arrow across its box, from one corner to the opposite one." },
);

export const BoardNodeFrame = named(
  "BoardNodeFrame",
  z.object({
    /** Empty for a frame without a name. */
    title: FrameTitle,
  }),
  { description: "A named area. What it holds names it in frameId; a frame is never in a frame." },
);

export const BoardNode = named(
  "BoardNode",
  z.object({
    id: NodeID,
    x: Coordinate,
    y: Coordinate,
    w: Side,
    h: Side,
    /** Paint order among what shares its frame (or is on the board itself): higher is nearer. */
    z: Coordinate,
    /** The frame that holds it. x and y are the board's all the same. */
    frameId: NodeID.optional(),
    item: BoardNodeItem.optional(),
    text: BoardNodeText.optional(),
    color: BoardNodeColor.optional(),
    arrow: BoardNodeArrow.optional(),
    frame: BoardNodeFrame.optional(),
  }),
  {
    description:
      "A thing on a board: a box, and exactly one of item, text, color, arrow or frame. With none of them it is of a kind this client does not know: keep its place, let it be moved, ordered and removed, and never copy it.",
  },
);

// What a client sends -------------------------------------------------------

export const BoardItemInput = named(
  "BoardItemInput",
  z.object({
    itemId: ItemID,
    crop: BoardCrop.optional(),
    lift: BoardLift.optional(),
    take: BoardTake.optional(),
  }),
);

export const BoardTextInput = named(
  "BoardTextInput",
  z.object({
    text: Words,
    /** Default sans. */
    face: BoardFace.optional(),
    /** Default m. */
    size: BoardTextSize.optional(),
    bold: z.boolean().optional(),
    /** Default left. */
    align: BoardTextAlign.optional(),
    muted: z.boolean().optional(),
    color: HexColor.optional(),
  }),
);

export const BoardArrowInput = named(
  "BoardArrowInput",
  z.object({
    start: BoardCorner,
    /** Default 0, straight. */
    bend: Bend.optional(),
  }),
);

export const BoardFrameInput = named("BoardFrameInput", z.object({ title: FrameTitle.optional() }));

export const BoardNodeInput = named(
  "BoardNodeInput",
  z.object({
    /** Made by the core when left out. A client that shows the thing at once makes its own. */
    id: NodeID.optional(),
    x: Coordinate,
    y: Coordinate,
    /**
     * Only an item may leave out w, h or both: the other follows from its picture's shape, and
     * with neither it gets the size a new item gets.
     */
    w: Side.optional(),
    h: Side.optional(),
    /** Left out: in front of everything that shares its frame. */
    z: Coordinate.optional(),
    frameId: NodeID.optional(),
    item: BoardItemInput.optional(),
    text: BoardTextInput.optional(),
    color: BoardNodeColor.optional(),
    arrow: BoardArrowInput.optional(),
    frame: BoardFrameInput.optional(),
  }),
  { description: "A new thing: a box, and exactly one of item, text, color, arrow or frame." },
);

export const BoardItemPatch = named(
  "BoardItemPatch",
  z.object({
    /** null shows the whole picture again. */
    crop: BoardCrop.nullable().optional(),
    /** The whole of it anew; null shows the picture with its ground again. */
    lift: BoardLift.nullable().optional(),
    /** The whole of it anew; null takes it away. */
    take: BoardTake.nullable().optional(),
  }),
);

export const BoardTextPatch = named(
  "BoardTextPatch",
  z.object({
    text: Words.optional(),
    face: BoardFace.optional(),
    size: BoardTextSize.optional(),
    bold: z.boolean().optional(),
    align: BoardTextAlign.optional(),
    muted: z.boolean().optional(),
    /** null is the board's own ink. */
    color: HexColor.nullable().optional(),
  }),
);

export const BoardColorPatch = named("BoardColorPatch", z.object({ color: HexColor.optional() }));

export const BoardArrowPatch = named(
  "BoardArrowPatch",
  z.object({ start: BoardCorner.optional(), bend: Bend.optional() }),
);

export const BoardFramePatch = named("BoardFramePatch", z.object({ title: FrameTitle.optional() }));

export const BoardNodePatch = named(
  "BoardNodePatch",
  z.object({
    x: Coordinate.optional(),
    y: Coordinate.optional(),
    w: Side.optional(),
    h: Side.optional(),
    z: Coordinate.optional(),
    /** null takes it out of its frame. */
    frameId: NodeID.nullable().optional(),
    item: BoardItemPatch.optional(),
    text: BoardTextPatch.optional(),
    color: BoardColorPatch.optional(),
    arrow: BoardArrowPatch.optional(),
    frame: BoardFramePatch.optional(),
  }),
  {
    description:
      "Some fields of a thing. In set: a missing key keeps the value, null clears it, a value sets it. In expect: a missing key is not compared, null expects no value, a value expects that value. Only the kind the thing already has may be named.",
  },
);

export const BoardOp = named(
  "BoardOp",
  z.discriminatedUnion("op", [
    named("BoardOpAdd", z.object({ op: z.literal("add"), node: BoardNodeInput })),
    named(
      "BoardOpSet",
      z.object({
        op: z.literal("set"),
        id: NodeID,
        /** At least one field. Fields not named here are left as they are now. */
        set: BoardNodePatch,
        /** What the caller believes is there now; any difference refuses the whole command. */
        expect: BoardNodePatch.optional(),
      }),
    ),
    named(
      "BoardOpRemove",
      z.object({
        op: z.literal("remove"),
        /** A thing already gone is no error. What a removed frame held stays, on the board itself. */
        id: NodeID,
      }),
    ),
  ]),
  {
    description:
      "One change to a board. Moving a frame does not move what it holds: name those too. Removing a thing never touches the library.",
  },
);

// Boards --------------------------------------------------------------------

export const BoardItem = named(
  "BoardItem",
  z.object({
    id: ItemID,
    kind: ItemKind,
    /** Its picture's size, as items.query gives it; 0 by 0 when it has none or is not measured yet. */
    width: z.int().nonnegative(),
    height: z.int().nonnegative(),
    /** The color to show until its picture is drawn. */
    color: RGB24.optional(),
    /** Set while the item is in the Trash. Its places on boards stay. */
    trashedAt: Timestamp.optional(),
  }),
  { description: "What is needed to draw an item's place before its record is read." },
);

export const Board = named(
  "Board",
  z.object({
    id: BoardID,
    name: BoardName,
    /** Things on it, frames and what they hold each counted. */
    nodeCount: z.int().nonnegative().max(BOARD_NODES_MAX),
    /** Around every thing's box (an arrow may bow out of its own). Absent on an empty board. */
    bounds: BoardBounds.optional(),
    /**
     * What its cover is drawn from, in paint order: everything or, past BOARD_PREVIEW_MAX things,
     * those that fit in the smallest opening of 3 to 2 from the top left corner of `bounds`. Long
     * words are cut at 500 characters. Only in boards.list, and only for the app.
     */
    preview: z.array(BoardNode).max(BOARD_PREVIEW_MAX).optional(),
    createdAt: Timestamp,
    /** When a client last changed the board or anything on it. */
    updatedAt: Timestamp,
    trashedAt: Timestamp.optional(),
    /** Who moved it to the Trash (with trashedAt). */
    trashedBy: ClientStamp.optional(),
    /** Rises with every change to the board or to anything on it. */
    rev: z.int().nonnegative(),
  }),
);

export const BoardsListParams = named(
  "BoardsListParams",
  z.object({
    /** Only boards that hold at least one of these items. */
    itemIds: z.array(ItemID).min(1).max(500).optional(),
    /** true: the boards in the Trash. Left out or false: the others. */
    trashed: z.boolean().optional(),
  }),
);

export const BoardsListResult = named(
  "BoardsListResult",
  z.object({
    /** The one changed last first. */
    boards: z.array(Board),
    /** Every item the previews show, once each; empty when there are no previews. */
    items: z.array(BoardItem),
  }),
);

export const BoardsGetParams = named("BoardsGetParams", z.object({ id: BoardID }));

export const BoardsGetResult = named(
  "BoardsGetResult",
  z.object({
    board: Board,
    /** Everything on it in paint order, back to front, each frame right before what it holds. */
    nodes: z.array(BoardNode).max(BOARD_NODES_MAX),
    /** Every item the nodes show, once each. */
    items: z.array(BoardItem),
  }),
);

export const BoardLayout = named("BoardLayout", z.enum(["rows", "columns", "grid"]), {
  description:
    "Every picture whole and in order. rows: rows of equal height within, all filling one width. columns: the same turned, all columns ending level. grid: equal cells, each picture in the middle of its own.",
});

export const BoardsCreateParams = named(
  "BoardsCreateParams",
  z.object({
    /** Left out: the collection's name, else "Untitled". Two boards may share a name. */
    name: BoardName.optional(),
    /** Items to start from, in this order. Not together with collectionId. */
    itemIds: z.array(ItemID).min(1).max(MAX_IDS).optional(),
    /** Start from everything in a collection, newest first. */
    collectionId: CollectionID.optional(),
    /** How they are laid out. Default rows. */
    layout: BoardLayout.optional(),
  }),
);

export const BoardsCreateResult = named(
  "BoardsCreateResult",
  z.object({
    board: Board,
    nodes: z.array(BoardNode).max(BOARD_NODES_MAX),
    items: z.array(BoardItem),
    missing: z.array(ItemID),
    activityId: ActivityID,
  }),
);

export const BoardsUpdateParams = named(
  "BoardsUpdateParams",
  z.object({
    id: BoardID,
    /** A name cannot be cleared, so this is set-or-keep. */
    name: BoardName.optional(),
  }),
);

export const BoardsUpdateResult = named(
  "BoardsUpdateResult",
  z.object({
    board: Board,
    /** Null when nothing changed. */
    activityId: ActivityID.nullable(),
  }),
);

export const BoardIDsParams = named(
  "BoardIDsParams",
  z.object({ ids: z.array(BoardID).min(1).max(MAX_IDS) }),
);

export const BoardsStateResult = named(
  "BoardsStateResult",
  z.object({
    /** How many boards changed state. */
    changed: z.int().nonnegative(),
    /** Already in the requested state. */
    unchanged: z.array(BoardID),
    missing: z.array(BoardID),
    /** Null when nothing changed. */
    activityId: ActivityID.nullable(),
  }),
);

export const BoardsDeleteForeverResult = named(
  "BoardsDeleteForeverResult",
  z.object({
    /** How many boards were deleted forever. The items on them stay in the library. */
    deleted: z.int().nonnegative(),
    /** Ids that are not in the Trash: left alone. */
    notInTrash: z.array(BoardID),
    missing: z.array(BoardID),
    /** The activity recording the deletion (it cannot be undone); null when nothing was deleted. */
    activityId: ActivityID.nullable(),
  }),
);

// Changing what is on a board -----------------------------------------------

export const BoardsApplyOpsParams = named(
  "BoardsApplyOpsParams",
  z.object({
    id: BoardID,
    /** In order; each sees what the ones before it did. */
    ops: z.array(BoardOp).min(1).max(BOARD_NODES_MAX),
    /**
     * The board's rev the ops were worked out from. When the board has another by now, nothing is
     * done: CONFLICT "stale_rev", with the board's rev in details.rev.
     */
    expectedRev: z.int().nonnegative().optional(),
  }),
  {
    description:
      "All or nothing, as one activity (one undo). NOT_FOUND, CONFLICT and INVALID name the op that failed in details.op (from 0) and the id in details.id; about the board as a whole, there is no details.op.",
  },
);

/** What every change to a board's things answers. */
const change = {
  board: Board,
  /** The board's rev before this change; board.rev is the one after. */
  previousRev: z.int().nonnegative(),
  /** Everything this added or changed, whole and as it is now, in the order it was first touched. */
  nodes: z.array(BoardNode).max(BOARD_NODES_MAX),
  /** What this removed. */
  removedIds: z.array(NodeID),
  /** Every item the nodes show, once each. */
  items: z.array(BoardItem),
  /** Null when nothing changed; board.rev is then previousRev. */
  activityId: ActivityID.nullable(),
};

export const BoardChangeResult = named("BoardChangeResult", z.object(change));

export const BoardsAddItemsParams = named(
  "BoardsAddItemsParams",
  z.object({
    id: BoardID,
    /** In this order. An item already on the board gets another place. */
    itemIds: z.array(ItemID).min(1).max(MAX_IDS),
    /**
     * The top left corner of the block they make. Left out: beside what is on the board, or below
     * what is in the frame, never on top of anything there.
     */
    at: BoardPoint.optional(),
    /**
     * Put them in this frame, across its width; the frame grows down when they need it, and what
     * lies below it moves down.
     */
    frameId: NodeID.optional(),
    /** Default rows. */
    layout: BoardLayout.optional(),
    /** Space between them. Default 16. */
    gap: Gap.optional(),
  }),
);

export const BoardsAddItemsResult = named(
  "BoardsAddItemsResult",
  z.object({ ...change, missing: z.array(ItemID) }),
);

export const BoardArrangeOrder = named("BoardArrangeOrder", z.enum(["place", "given"]), {
  description:
    "place: as they are read where they are now, row by row (column by column for columns). given: the order of nodeIds.",
});

export const BoardsArrangeParams = named(
  "BoardsArrangeParams",
  z.object({
    id: BoardID,
    /**
     * What to arrange: items and colors. Words, arrows and frames among them stay where they are,
     * but words that lie on a thing go with it. Whatever is not arranged is not covered.
     * All on the board itself or all in one frame, which grows down when they need it: what lies
     * below it moves down. Left out: everything on the board itself.
     */
    nodeIds: z.array(NodeID).min(1).max(BOARD_NODES_MAX).optional(),
    layout: BoardLayout,
    /** Default place. */
    order: BoardArrangeOrder.optional(),
    /** Space between them. Default 16. */
    gap: Gap.optional(),
  }),
);

// The picture of a board ----------------------------------------------------

export const BoardBackground = named("BoardBackground", z.enum(["light", "dark", "none"]), {
  description: "The scheme the picture is drawn in. none: light, with nothing behind the things.",
});

export const BoardsPictureParams = named(
  "BoardsPictureParams",
  z.object({
    id: BoardID,
    /** This frame alone, as a page: edge to edge, without its title, what reaches out of it cut. */
    frameId: NodeID.optional(),
    /** Pixels in the picture for one of the board's. Default 1. */
    scale: z.number().min(0.01).max(3).optional(),
    /** Draw it smaller when a side would be longer than this. */
    maxSide: z.int().min(64).max(BOARD_PICTURE_MAX_SIDE).optional(),
    /** Default light. A frame alone stands on its own surface, light or dark. */
    background: BoardBackground.optional(),
  }),
);

export const BoardsPictureResult = named(
  "BoardsPictureResult",
  z.object({
    width: z.int().min(1),
    height: z.int().min(1),
    /** The scale it was drawn at: less than asked for when a side would have been too long. */
    scale: z.number().min(0),
    /** The size of the PNG. */
    bytes: z.int().min(1),
    /**
     * The PNG inside the library's package, for agent and cli sessions only (as in items.media):
     * they are programs on this Mac that read the file themselves.
     */
    path: z.string().min(1).max(4096).optional(),
  }),
);

// The PDF of a board ---------------------------------------------------------

export const BoardPageBackground = named("BoardPageBackground", z.enum(["light", "dark"]), {
  description: "The scheme the pages of a board are drawn in. A page always has a ground.",
});

export const BoardsPdfParams = named(
  "BoardsPdfParams",
  z.object({
    id: BoardID,
    /** Default light. */
    background: BoardPageBackground.optional(),
    /**
     * After the board's own pages come some that say who made the items on them and where they are
     * from. Default false.
     */
    credits: z.boolean().optional(),
  }),
);

export const BoardsPdfResult = named(
  "BoardsPdfResult",
  z.object({
    /**
     * One for each frame with something in it, 1 for a board without such frames; and those of the
     * credits, where they were asked for and there are any.
     */
    pages: z.int().min(1),
    /** The size of the PDF. */
    bytes: z.int().min(1),
  }),
);

// The movie of a board -------------------------------------------------------

export const BoardMovieShape = named("BoardMovieShape", z.enum(["wide", "square", "tall"]), {
  description: "1920 by 1080, 1080 by 1080 or 1080 by 1920 pixels.",
});
export const BoardMoviePace = named("BoardMoviePace", z.enum(["calm", "quick"]), {
  description: "How long each stop stays: long enough to look at everything, or to see what it is.",
});

export const BoardsMovieParams = named(
  "BoardsMovieParams",
  z.object({
    id: BoardID,
    /** Default light. */
    background: BoardPageBackground.optional(),
    /** Default wide. */
    shape: BoardMovieShape.optional(),
    /** Default calm. */
    pace: BoardMoviePace.optional(),
  }),
);

export const BoardsMovieResult = named(
  "BoardsMovieResult",
  z.object({
    width: z.int().min(1),
    height: z.int().min(1),
    seconds: z.number().min(0.01).max(BOARD_MOVIE_SECONDS_MAX),
    /** The size of the movie. */
    bytes: z.int().min(1),
    /** Videos and animated pictures that could not be played: they stand as their picture. */
    stands: z.array(ItemID),
  }),
);

export const BoardLoop = named(
  "BoardLoop",
  z.object({
    itemId: ItemID,
    /** How long it plays before it begins again. */
    seconds: z.number().min(0.01),
  }),
);
export const BoardsLoopsParams = named("BoardsLoopsParams", z.object({ id: BoardID }));
export const BoardsLoopsResult = named(
  "BoardsLoopsResult",
  z.object({
    loops: z.array(BoardLoop),
    /** Videos and animated pictures whose file is gone, or cannot be played by the Mac. */
    stands: z.array(ItemID),
  }),
);

// The colors of a part of a picture -------------------------------------------

export const PicturePart = named(
  "PicturePart",
  z.object({
    id: ItemID,
    /** Absent for the whole picture. */
    crop: BoardCrop.optional(),
  }),
  { description: "An item's picture, or a part of it, such as the one a board shows." },
);

export const PartColorsState = named("PartColorsState", z.enum(["ready", "pending", "none"]), {
  description:
    "ready: measured. pending: the picture's preview is still being made; ask again after media.ready. none: no such item, or it has no picture that can be read.",
});

export const PartColors = named(
  "PartColors",
  z.object({
    id: ItemID,
    state: PartColorsState,
    /** The part's main colors, the largest share of it first; empty unless ready. */
    palette: z.array(PaletteEntry).max(6),
  }),
);

export const ItemsPartColorsParams = named(
  "ItemsPartColorsParams",
  z.object({ parts: z.array(PicturePart).min(1).max(PART_COLORS_MAX) }),
);

export const ItemsPartColorsResult = named(
  "ItemsPartColorsResult",
  z.object({
    /** One for each part, in the order asked. */
    parts: z.array(PartColors).max(PART_COLORS_MAX),
  }),
);

// The things in a picture ------------------------------------------------------

export const PictureSubject = named(
  "PictureSubject",
  z.object({
    /** A point on it, which names it in a BoardLift and in items.cutout. */
    at: PicturePoint,
    /** The part of the picture close around it. */
    crop: BoardCrop,
    /**
     * Its edge, and those of the holes in it: an SVG path of M, L and Z alone, in thousandths of the
     * picture's width and height, to be filled by the even-odd rule.
     */
    outline: z.string().max(SUBJECT_OUTLINE_MAX),
  }),
  { description: "A thing in a picture that can be taken out of it." },
);

export const ItemsSubjectsParams = named(
  "ItemsSubjectsParams",
  z.object({
    id: ItemID,
    /** Look for things in this part alone. Absent for the whole picture. */
    crop: BoardCrop.optional(),
  }),
);

export const ItemsSubjectsResult = named(
  "ItemsSubjectsResult",
  z.object({
    /** As in items.partColors; ready also when nothing was found. */
    state: PartColorsState,
    /** The largest first. Empty when nothing stands out from what is around it. */
    subjects: z.array(PictureSubject).max(SUBJECTS_MAX),
  }),
);

export const ItemsCutoutParams = named(
  "ItemsCutoutParams",
  z.object({
    id: ItemID,
    /** Look for things in this part alone. Absent for the whole picture. */
    crop: BoardCrop.optional(),
    /** A point on each thing that is wanted. Absent for everything that is found. */
    at: Subjects.optional(),
  }),
);

export const ItemsCutoutResult = named(
  "ItemsCutoutResult",
  z.object({
    width: z.int().min(1),
    height: z.int().min(1),
    /** The size of the PNG. */
    bytes: z.int().min(1),
    /** The part of the picture it shows. */
    crop: BoardCrop,
    /** The PNG inside the library's package, for agent and cli sessions only (as in items.media). */
    path: z.string().min(1).max(4096).optional(),
  }),
);
