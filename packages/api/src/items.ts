import { z } from "zod";
import { CollectionRef } from "./collections.ts";
import { DescriptionOrigin, ItemDescription, PictureVersion } from "./descriptions.ts";
import { ItemDetail } from "./details.ts";
import { ApiError } from "./envelope.ts";
import { ClientStamp } from "./history.ts";
import {
  IMAGE_TEXT_MAX,
  LIKE_LOOK_MAX,
  LIKE_PREVIEW_SIDE,
  LINK_PICTURE_MAX_BASE64,
  PAGE_SIZES_MAX,
  PAGE_TEXT_MAX,
  PAGE_TEXT_PAGES_MAX,
  PDF_PAGES_MAX,
  SHEET_ITEMS_MAX,
  SHEET_NAME_MAX,
  SHEET_SIDE_MAX,
  SHEET_SIDE_MIN,
  SIMILAR_LIMIT_MAX,
} from "./limits.ts";

export {
  CLOSEST_ENOUGH,
  CLOSEST_MAX,
  COLOR_MATCH_DISTANCE,
  COLOR_MATCH_MIN_SHARE,
  LIKE_FILE_MAX_BYTES,
  LIKE_LOOK_MAX,
  LIKE_PREVIEW_SIDE,
  LINK_PICTURE_MAX_BASE64,
  LINK_PICTURE_MAX_SIDE,
  SAVES_REMEMBERED_MAX,
  SHEET_ITEMS_MAX,
  SHEET_NAME_MAX,
  SHEET_SIDE_DEFAULT,
  SHEET_SIDE_MAX,
  SHEET_SIDE_MIN,
  VISIT_PAGE_MAX_BYTES,
  VISIT_PICTURE_MAX_BYTES,
  VISIT_PICTURE_MIN_SIDE,
  VISIT_TIMEOUT_MS,
  VISITS_AT_ONCE,
} from "./limits.ts";

import {
  ActivityID,
  BatchID,
  BoardID,
  CollectionID,
  Cursor,
  DetailID,
  HttpUrl,
  ItemID,
  MAX_IDS,
  TagID,
  Timestamp,
} from "./primitives.ts";
import { named } from "./registry.ts";

export const ItemKind = named(
  "ItemKind",
  z.enum(["image", "gif", "video", "url", "post", "note", "file"]),
);

export const TagOrigin = named("TagOrigin", z.enum(["user", "auto", "agent"]), {
  description: "Who attached a tag: the person, on-device intelligence, or an agent.",
});

export const ItemTag = named(
  "ItemTag",
  z.object({
    id: TagID,
    name: z.string().min(1).max(100),
    origin: TagOrigin,
    /** For auto and agent tags: 0 to 1. */
    confidence: z.number().min(0).max(1).optional(),
  }),
);

/** 24-bit sRGB (0xRRGGBB). Compact enough to ride in every layout row. */
export const RGB24 = named("RGB24", z.int().min(0).max(0xffffff), {
  description: "A color as a 24-bit integer, 0xRRGGBB.",
});

export const PaletteEntry = named(
  "PaletteEntry",
  z.object({
    color: RGB24,
    /** Thousandths of the picture this color covers, 1 to 1000. */
    share: z.int().min(1).max(1000),
  }),
  { description: "One color of an item's palette and the share of the picture it covers." },
);

export const AnalysisState = named("AnalysisState", z.enum(["pending", "done", "failed"]), {
  description:
    "Where reading an item's picture on this Mac stands: pending (not read yet), done (palette and text read), failed (the picture could not be read).",
});

export const Item = named(
  "Item",
  z.object({
    id: ItemID,
    kind: ItemKind,
    title: z.string().max(500).optional(),
    note: z.string().max(20000).optional(),
    /**
     * The address the item itself is: present on every item of kind url or post, absent on the
     * other kinds. Set from the url input's `url` whatever its sourceUrl says; items.update never
     * changes it. Duplicates of a link go by this address. A link can carry a picture of its page
     * (contract 1.1.0): mime, byteSize, width, height, color and what analysis reads are then the
     * picture's. Without one it is 0 by 0 and has none of them.
     */
    url: HttpUrl.optional(),
    /** Where the item was found. A link added without one keeps its own address here too. */
    sourceUrl: HttpUrl.optional(),
    sourceTitle: z.string().max(500).optional(),
    author: z.string().max(200).optional(),
    /**
     * What a note has in place of a size: it is 0 by 0, for it has no pixels. Worked out as it is
     * read, never stored, so an edit of the note or its title changes it at once.
     */
    textAmount: z
      .int()
      .nonnegative()
      .optional()
      .describe(
        "On a note only: how much text it holds, to make room for its words without measuring them. The length of the words set in one line, in ems (an em is the type size; a letter is about 0.6), rounded up, plus 1000 for each line break between them. A run of white space is one space, and a title counts as a line of its own. Only the first 600 characters are read, so the part under 1000 is always the length and the thousands are the line breaks.",
      ),
    /** The original file name when the item came from a file. */
    fileName: z.string().max(255).optional(),
    mime: z.string().max(127).optional(),
    byteSize: z.int().nonnegative().optional(),
    width: z.int().nonnegative(),
    height: z.int().nonnegative(),
    /** Seconds, for video and animated items. */
    duration: z.number().nonnegative().optional(),
    /**
     * What stands in the picture's place until it is drawn, and behind it, once computed: its average
     * color, or for a picture with a clear ground, such as a logo, the neutral tile it is seen on.
     * Its own colors are in palette.
     */
    color: RGB24.optional(),
    /**
     * The picture's main colors, up to 6, the largest share first, once analysis is done.
     * Derived like color: not in the change feed, never changes rev or updatedAt.
     */
    palette: z.array(PaletteEntry).max(6).optional(),
    /**
     * Present on every item with a still picture of its own (an image, a GIF's first frame, a
     * video's poster frame, a PDF's first page since contract 1.1.0, a link or post with a preview
     * picture); absent on items that are never analyzed (notes, other files, a PDF behind a
     * password, links without a picture). An analysis.ready event names the item when it leaves
     * pending. Derived: not in the change feed, never changes rev.
     */
    analysis: AnalysisState.optional(),
    /**
     * Code points of the text read from the picture, present when analysis is done; 0 when it
     * holds no text, and always 0 for a PDF, whose words are on its pages (items.pageText).
     * items.imageText returns the text itself.
     */
    imageTextLength: z.int().nonnegative().optional(),
    /**
     * What the picture shows, as words the Mac's classifier gives (English), at most 12, the most
     * confident first; present once the picture is read, empty when it shows nothing the
     * classifier is sure of. Derived like palette: not in the change feed, never changes rev.
     * Search reads them; they are not tags.
     */
    labels: z.array(z.string().min(1).max(64)).max(12).optional(),
    /**
     * How many pages a PDF has, at most 10,000 (contract 1.1.0). Absent on everything else, on a
     * PDF not opened yet and on one that does not open; items.pages says which. A media.ready or
     * analysis.ready event names the item when it is known. Derived like palette: not in the
     * change feed, never changes rev.
     */
    pageCount: z.int().min(1).max(PDF_PAGES_MAX).optional(),
    capturedAt: Timestamp.optional(),
    addedAt: Timestamp,
    updatedAt: Timestamp,
    viewCount: z.int().nonnegative(),
    /** Set while the item is hidden. */
    hiddenAt: Timestamp.optional(),
    /**
     * Set while the item is out of sight because every collection it is in is (collections.hide;
     * contract 1.1.0). Derived: not in the change feed, never changes rev. Such an item does not
     * exist for an agent or the command line, so neither ever reads this.
     */
    outOfSight: z.literal(true).optional(),
    /** Set while the item is in the trash. */
    trashedAt: Timestamp.optional(),
    /**
     * Who moved the item to the trash, as an activity names its client: set with trashedAt.
     * Absent on items trashed before contract 0.16.0.
     */
    trashedBy: ClientStamp.optional(),
    rev: z.int().nonnegative(),
    tags: z.array(ItemTag),
    collectionIds: z.array(CollectionID),
    /**
     * The parts of its picture somebody pointed at, in the order they were made; absent when there
     * are none (contract 1.1.0). details.add says how many there can be; an answer sets no bound, so
     * that a client of today reads what a later core allows. A detail has a revision of its own: making, changing or removing
     * one leaves the item's rev and updatedAt as they are, as a tag does.
     */
    details: z.array(ItemDetail).min(1).optional(),
    /**
     * What its picture shows, in a sentence or two, by the person or an agent; absent when there is
     * none (contract 1.1.0). Writing, changing or removing it leaves the item's rev and updatedAt as
     * they are, as a tag does.
     */
    description: ItemDescription.optional(),
  }),
);

// items.query --------------------------------------------------------------

export const ItemScope = named(
  "ItemScope",
  z.enum(["library", "unsorted", "hidden", "trash", "all"]),
  {
    description:
      "library: not hidden and not trashed. unsorted: library items in no collection. hidden, trash: only those. all: everything not trashed.",
  },
);

export const ItemSort = named(
  "ItemSort",
  z.enum([
    "newest",
    "oldest",
    "most_viewed",
    "nearest_color",
    "best_match",
    "by_color",
    "by_likeness",
  ]),
  {
    description:
      "nearest_color: the closest match to filter.color first. Only with filter.color, where it is the order when sort is left out. best_match: the items that fit the words of filter.text best first: an item’s own words before words read in its picture or on a PDF’s pages, and those before its description, whole words before beginnings and other numbers of a word, then newest. Only with words in filter.text; it is never the order when sort is left out. by_color: pictures by the color that stands out in each, from pinks and reds through oranges, yellows, greens and blues to violets, then browns to creams, then whites to blacks; items without a picture that has been read come last, newest first. It is never the order when sort is left out. by_likeness: pictures that look alike near each other, one kind passing into the next, as one long walk through them all; items without a picture that has been read come last, newest first. The walk is worked out for the whole library and kept: a new picture takes its place beside its likes. It is never the order when sort is left out.",
  },
);

export const DescriptionFilter = named("DescriptionFilter", z.enum(["written", "wanted"]), {
  description:
    "written: only items that have a description, whoever wrote it. wanted: only library items (not hidden, not in the trash, whatever the scope says) with a picture of their own that an agent may still describe: there is no description, or one of an earlier picture, and the person neither wrote nor removed one.",
});

export const ItemFilter = named(
  "ItemFilter",
  z.object({
    scope: ItemScope.optional(),
    /**
     * Only items in every one of these collections. An id that names no collection makes the
     * result empty; it is not an error.
     */
    collectionIds: z.array(CollectionID).max(20).optional(),
    /**
     * Only items that carry every one of these tags. An id that names no tag makes the result
     * empty; it is not an error.
     */
    tagIds: z.array(TagID).max(20).optional(),
    /**
     * Only items that a change recorded in this batch added or changed; reads count for nothing.
     * A batch that names nothing, or holds only reads, makes the result empty; it is not an error.
     */
    batchId: BatchID.optional(),
    /**
     * Only items that one of these activities added or changed, as `batchId` does for a whole batch
     * (contract 1.1.0).
     */
    activityIds: z.array(ActivityID).min(1).max(1000).optional(),
    /** Any of these kinds. */
    kinds: z.array(ItemKind).max(7).optional(),
    /**
     * Words to find: an item matches when every word starts some word, or is the plural or the
     * singular of one, in its title, note, author, file name, source title and address, a link's
     * own url, the names of its tags, the words of its details, text read from its picture, what
     * its picture shows, or its description (where only a word of five letters or more finds one
     * that it starts), in any order, with case folded and accents ignored in Latin, Greek,
     * Cyrillic, Arabic and Hebrew; in Chinese, Japanese, Thai, Lao, Khmer and Myanmar, characters
     * typed together must stand together. Nothing is query syntax. Empty or white space only: no
     * filter. Other text with no words (punctuation) matches nothing. Words are defined in the API
     * README ("Text search").
     */
    text: z.string().max(500).optional(),
    /** Only items with no tags. */
    untagged: z.boolean().optional(),
    /** Strictly after: an item added at exactly this time is left out. */
    addedAfter: Timestamp.optional(),
    /** Strictly before: an item added at exactly this time is left out. */
    addedBefore: Timestamp.optional(),
    /**
     * true: only items with a still picture of their own, which are the ones that carry
     * `analysis` (an image, a GIF, a video, a PDF whose first page can be shown, a link or a post
     * with a picture). false: only the others. (Contract 1.1.0.)
     */
    picture: z.boolean().optional(),
    /** Only items with a description, or only those an agent may still describe (contract 1.1.0). */
    description: DescriptionFilter.optional(),
    /**
     * Only items whose picture has this color: one of its main colors, covering at least a
     * twentieth of the picture, is close to it, or its one vivid color, however small, goes by the
     * same name. How close is fixed and cannot be set.
     */
    color: RGB24.optional(),
  }),
);

/**
 * What stands beside a page of layout rows, since a row itself never grows: which of its links
 * carry a picture.
 */
const pagesBesideRows = z
  .array(z.int().nonnegative())
  .optional()
  .describe(
    "Which rows are links (kinds url and post) that carry a picture of their page: their positions in rows, ascending. Their width and height are the picture's. Absent when no row is one.",
  );

/** Default and largest page of layout rows. See packages/api/README.md for the measurement. */
export const LAYOUT_PAGE_DEFAULT = 2000;
export const LAYOUT_PAGE_MAX = 5000;

export const ItemsQueryParams = named(
  "ItemsQueryParams",
  z.object({
    filter: ItemFilter.optional(),
    sort: ItemSort.optional(),
    /** Rows per page; default 2000. */
    limit: z.int().min(1).max(LAYOUT_PAGE_MAX).optional(),
    /** Continue a query. The cursor carries the filter and sort, so leave those out. */
    cursor: Cursor.optional(),
    /**
     * What to do when no item has every word of filter.text. true: read the color words as colors,
     * and if an item has every word that way, list those that do; otherwise list the items that
     * come closest, those with most of the words. The answer then carries `closest`, which says
     * which of the two it is. Every other condition still holds. Without it, or without words,
     * nothing found is an empty answer. (Contract 1.1.0.)
     */
    closest: z.boolean().optional(),
  }),
);

/** Compact layout row on the wire: [id, width, height, color]. A tuple keeps 50k rows small. */
export const LayoutRow = named(
  "LayoutRow",
  z.tuple([ItemID, z.int().nonnegative(), z.int().nonnegative(), RGB24.nullable()]),
  {
    "x-fields": ["id", "width", "height", "color"],
    description:
      "[id, width, height, color]: color is the item’s color as 0xRRGGBB, or null until known.",
  },
);

export const ClosestAnswer = named(
  "ClosestAnswer",
  z.object({
    /** How many words were looked for, each once; filler words ("the", "with") are not. */
    words: z.int().min(1),
    /**
     * How many of them the first row has. The same as `words`: every row has them all, once the
     * words in `colors` are read as colors. Fewer: no item has them all, and the rows only come
     * closest.
     */
    most: z.int().min(1),
    /** The words that no item has, among those the other conditions admit, as they were typed. */
    missing: z.array(z.string()),
    /** The color words that some row has by its picture's color alone, as they were typed. */
    colors: z.array(z.string()),
  }),
  { description: "How the words were taken in an answer where no item has every one of them." },
);

export const ItemsQueryResult = named(
  "ItemsQueryResult",
  z.object({
    /** Items matching the filter, across all pages; with `closest`, the items listed instead. */
    total: z.int().nonnegative(),
    rows: z.array(LayoutRow),
    textAmounts: z
      .array(z.int().nonnegative())
      .optional()
      .describe(
        "How much text each note in rows holds, as Item.textAmount says it: one number per row, in the same order, 0 for a row that is not a note. Absent when no row is a note.",
      ),
    pages: pagesBesideRows,
    /** Pass back to get the next page; null on the last page. */
    cursor: Cursor.nullable(),
    closest: ClosestAnswer.optional().describe(
      "Present only when closest was asked for, no item has every word, and there are rows all the same: what they are. They come in an order of their own, whatever sort says, and that order may change between versions. (Contract 1.1.0.)",
    ),
  }),
);

// items.get ----------------------------------------------------------------

export const ItemsGetParams = named(
  "ItemsGetParams",
  z.object({
    ids: z.array(ItemID).min(1).max(500),
    /** Also say which boards the items are on (contract 1.1.0). */
    boards: z.boolean().optional(),
  }),
);

export const HoldingBoard = named(
  "HoldingBoard",
  z.object({
    id: BoardID,
    name: z.string(),
    /** Those of the items asked for that are on it, each once. */
    itemIds: z.array(ItemID),
  }),
  { description: "A board that holds some of the items asked for." },
);

export const ItemsGetResult = named(
  "ItemsGetResult",
  z.object({
    /** In the order asked for, missing ids left out. */
    items: z.array(Item),
    missing: z.array(ItemID),
    /**
     * When asked for: every board that holds one of them, the one changed last first; none of those
     * in the Trash. Absent for a client that may not use boards.
     */
    boards: z.array(HoldingBoard).optional(),
  }),
);

// items.add ----------------------------------------------------------------

const addDetails = {
  title: z.string().max(500).optional(),
  note: z.string().max(20000).optional(),
  sourceUrl: HttpUrl.optional(),
  sourceTitle: z.string().max(500).optional(),
  author: z.string().max(200).optional(),
  capturedAt: Timestamp.optional(),
};

export const UrlExpect = named("UrlExpect", z.enum(["link", "media"]), {
  description:
    "What a url input is. link: store a link, fetch nothing. media: download it during items.add and store the bytes as a data input would be stored.",
});

export const LinkPictureInput = named(
  "LinkPictureInput",
  z.object({
    /**
     * The picture's bytes: a still PNG, JPEG or WebP, at most LINK_PICTURE_MAX_SIDE px on a side.
     * What they are is read from the bytes alone, so no type is sent.
     */
    base64: z.base64().max(LINK_PICTURE_MAX_BASE64),
  }),
  { description: "A picture of the page a link points at." },
);

export const AddPicture = named(
  "AddPicture",
  z.enum(["added", "kept", "unreadable", "failed", "not_allowed"]),
  {
    description:
      "What became of the picture sent with a link. added: the link carries it. kept: the link already had one, which stays. unreadable: the bytes are not a picture a link can carry. failed: it could not be written (a full disk). not_allowed: the link was there already, and this client may add items and not change them. In every case but added the link is saved, or stays, as it is without this picture.",
  },
);

export const AddInput = named(
  "AddInput",
  z.discriminatedUnion("kind", [
    named(
      "AddFileInput",
      z.object({
        kind: z.literal("file"),
        /**
         * Absolute path of a regular file readable by the core. The file is copied; the source is
         * never changed. Only clients of kind app and cli may add by path: for any other client
         * (an agent, the extension, a phone) the input fails with SCOPE_DENIED, because the core
         * would otherwise read any file the user can read on that client's behalf. Those clients
         * send bytes as a data input. The core also refuses anything that is not a regular file
         * after resolving symbolic links (a FIFO or a device would never finish hashing).
         */
        path: z.string().min(2).max(4096).regex(/^\//),
        ...addDetails,
      }),
    ),
    named(
      "AddUrlInput",
      z.object({
        kind: z.literal("url"),
        /** An http or https address (HttpUrl). What the core does with it is `expect`. */
        url: HttpUrl,
        /**
         * link (the default): store a link item (its `url` is this address; sourceUrl, when not
         * given, defaults to it) and fetch nothing at add time; bookmark imports
         * and sync.upsert use this, so a bulk import makes no network request. media: download
         * the address during this command. The bytes must be an image or a video the core can
         * ingest, decided from the bytes alone (never Content-Type or the name). They are then
         * stored exactly as a data input would be (the same duplicate check by content, the same
         * ingest), with this input's details; sourceUrl defaults to `url`. Otherwise the input
         * fails on its own with FETCH_FAILED and details.reason. Limits: URL_FETCH_MAX_BYTES,
         * URL_FETCH_TIMEOUT_MS, URL_FETCH_MAX_REDIRECTS. Plain http is never requested: an
         * http address on the default port is fetched over https. For any client other than the app,
         * local and private addresses are refused (blocked_address). sync.upsert never fetches:
         * a record whose input asks for media fails with INVALID.
         */
        expect: UrlExpect.optional(),
        /**
         * A picture of the page, for the link to carry (contract 1.1.0). Never the reason a link is
         * not saved: the outcome's `picture` says what became of it. A link that is there already
         * and has none gets it, also in the trash or hidden, where it stays; an agent or a command
         * line client needs the organize scope for that as well. With expect media the input fails
         * with INVALID. sync.upsert takes it for a link it creates, and for
         * no other.
         */
        picture: LinkPictureInput.optional(),
        ...addDetails,
      }),
    ),
    named(
      "AddDataInput",
      z.object({
        kind: z.literal("data"),
        mime: z.string().min(3).max(127),
        /** The file's bytes. Keep it under about 20 MB; use a file input for anything larger. */
        base64: z.base64().max(28_000_000),
        fileName: z.string().max(255).optional(),
        ...addDetails,
      }),
    ),
    named(
      "AddNoteInput",
      z.object({
        kind: z.literal("note"),
        text: z.string().min(1).max(100_000),
        ...addDetails,
      }),
    ),
  ]),
);

export const ItemsAddParams = named(
  "ItemsAddParams",
  z.object({
    inputs: z.array(AddInput).min(1).max(200),
    /**
     * Also add every new item to this collection. Without it a save goes to the collection that
     * takes new saves, when one does (collections.saveHere; contract 1.1.0). What was in the
     * library already goes there too when a person saves it again, unless it is in the trash or
     * hidden. An agent's never does.
     */
    collectionId: CollectionID.optional(),
    /** Also tag every new item; tags are created when missing. */
    tags: z.array(z.string().min(1).max(100)).max(50).optional(),
  }),
);

export const AddOutcome = named(
  "AddOutcome",
  z.discriminatedUnion("status", [
    named(
      "AddAdded",
      z.object({
        status: z.literal("added"),
        index: z.int().nonnegative(),
        id: ItemID,
        /** Present when the input carried a picture. */
        picture: AddPicture.optional(),
      }),
    ),
    named(
      "AddDuplicate",
      z.object({
        status: z.literal("duplicate"),
        index: z.int().nonnegative(),
        /** The item that already holds these exact bytes (or this exact URL or note). */
        id: ItemID,
        /** The existing item is in the trash; items.restore brings it back. */
        trashed: z.boolean(),
        /** The existing item is hidden. */
        hidden: z.boolean(),
        /** Present when the input carried a picture; added when the link had none until now. */
        picture: AddPicture.optional(),
        /**
         * True when this call put it into the result's `collection`, which takes new saves
         * (contract 1.1.0). Absent when it was in there already, and otherwise.
         */
        filed: z.literal(true).optional(),
        /**
         * The collections it is in now, at most 20 (contract 1.1.0): none is the Inbox. Only a
         * client with the read scope is told, here and in `note`, and nobody of an item that is in the
         * trash or hidden.
         */
        collectionIds: z.array(CollectionID).max(20).optional(),
        /** The note it has (contract 1.1.0). */
        note: z.string().max(20000).optional(),
      }),
    ),
    named(
      "AddFailed",
      z.object({ status: z.literal("failed"), index: z.int().nonnegative(), error: ApiError }),
    ),
  ]),
  { description: "One per input, in input order (index is the input's position)." },
);

export const ItemsAddResult = named(
  "ItemsAddResult",
  z.object({
    outcomes: z.array(AddOutcome),
    /**
     * Undoes every item added by this call, and every picture it gave to a link that was there;
     * null when it did neither.
     */
    activityId: ActivityID.nullable(),
    /**
     * Where the new items went (contract 1.1.0): the collection the call named, or the one that
     * takes new saves. Absent when it was the Inbox.
     */
    collection: CollectionRef.optional(),
  }),
);

// items.amendSave ----------------------------------------------------------

export const ItemsAmendSaveParams = named(
  "ItemsAmendSaveParams",
  z.object({
    /** Items that this client's items.add answered with added or duplicate. */
    ids: z.array(ItemID).min(1).max(MAX_IDS),
    /** The items' own note: null clears it, a missing key keeps it. It needs `noteWas`. */
    note: z.string().max(20000).nullable().optional(),
    /**
     * The note as it stood when the new one was written, null for none. A `note` without it is
     * refused with INVALID, so that none is written over unseen.
     */
    noteWas: z.string().max(20000).nullable().optional(),
    /**
     * Where the save goes in place of where it went: a collection, or null for the Inbox. The items
     * leave the collection that the save put them in, and no other; a missing key keeps the place.
     * Refused once an item is in other collections than the save left it in.
     */
    collectionId: CollectionID.nullable().optional(),
  }),
  {
    description:
      "What is said of a save right after it: why, and where it goes. For the app and the browser extension, and for what they saved, or saved again, since Squurl was opened, at most the last 1000; for any other item the request fails with SCOPE_DENIED, details.reason not_own_save, and nothing changes. What a person touched since is theirs: another note than noteWas, another place, an undone save, an item in the trash or hidden all fail with CONFLICT, details.reason changed_since.",
  },
);

export const ItemsAmendSaveResult = named(
  "ItemsAmendSaveResult",
  z.object({
    /** With a `collectionId`: that collection. */
    collection: CollectionRef.optional(),
    /** In the batch of the save, unless the request names one. Null when nothing changed. */
    activityId: ActivityID.nullable(),
  }),
);

// items.update -------------------------------------------------------------

export const ItemsUpdateParams = named(
  "ItemsUpdateParams",
  z.object({
    id: ItemID,
    /** Fail with CONFLICT unless the item is still at this revision. */
    expectedRev: z.int().nonnegative().optional(),
    // Patch convention: leave a key out to keep the value, send null to clear it, send a value to set it.
    title: z.string().max(500).nullable().optional(),
    note: z.string().max(20000).nullable().optional(),
    sourceUrl: HttpUrl.nullable().optional(),
    sourceTitle: z.string().max(500).nullable().optional(),
    author: z.string().max(200).nullable().optional(),
    capturedAt: Timestamp.nullable().optional(),
    /**
     * null takes away the picture a link carries, and what was read from it (contract 1.1.0). It
     * cannot be set here. Nothing on any other item, whose picture is the item itself.
     */
    picture: z.null().optional(),
  }),
  {
    description:
      "A patch: a missing key keeps the value, null clears it, a value sets it. Empty strings are stored as cleared.",
  },
);

export const ItemsUpdateResult = named(
  "ItemsUpdateResult",
  z.object({
    item: Item,
    /** Null when the patch changed nothing. */
    activityId: ActivityID.nullable(),
  }),
);

// items.fetchPicture, items.stopPictures -----------------------------------

export const ItemsFetchPictureParams = named(
  "ItemsFetchPictureParams",
  z.object({
    /**
     * A link: an item of kind url or post. Any other item, and a link kept as a file, fails with
     * INVALID and details.reason not_a_link.
     */
    id: ItemID,
  }),
);

export const FetchedPicture = named(
  "FetchedPicture",
  z.enum(["added", "kept", "none", "unusable", "failed", "stopped"]),
  {
    description:
      "What became of the visit to a link's page. added: the link carries the picture the page offers for sharing. kept: it had one, and nothing was asked. none: the page offers none. unusable: it offers one that could not be had, or is no picture a link can carry. failed: the page could not be read. stopped: items.stopPictures, or the end of the session, cut the visit off or kept it from beginning.",
  },
);

export const ItemsFetchPictureResult = named(
  "ItemsFetchPictureResult",
  z.object({
    picture: FetchedPicture,
    /** The link had no title and has the page's now. Also true without a picture. */
    titled: z.boolean(),
    /**
     * With failed and unusable, why: FETCH_FAILED with the reasons of a url input's download
     * (API README, "Fetching a url input"), for the page or for its picture.
     */
    error: ApiError.optional(),
    /** Undoes the picture and the title together; null when the link is as it was. */
    activityId: ActivityID.nullable(),
  }),
);

export const ItemsStopPicturesParams = named(
  "ItemsStopPicturesParams",
  z.object({
    /** The batch the items.fetchPicture requests were made in. */
    batchId: BatchID,
  }),
);

export const ItemsStopPicturesResult = named(
  "ItemsStopPicturesResult",
  z.object({
    /** How many visits were cut off or kept from beginning. */
    stopped: z.int().nonnegative(),
  }),
);

// items.trash, items.restore, items.hide, items.unhide ---------------------

export const ItemIDsParams = named(
  "ItemIDsParams",
  z.object({ ids: z.array(ItemID).min(1).max(MAX_IDS) }),
);

export const ItemsStateResult = named(
  "ItemsStateResult",
  z.object({
    /** How many items changed state. */
    changed: z.int().nonnegative(),
    /** Already in the requested state. */
    unchanged: z.array(ItemID),
    missing: z.array(ItemID),
    /** Null when nothing changed. */
    activityId: ActivityID.nullable(),
  }),
);

// items.deleteForever, items.emptyTrash -------------------------------------

export const ItemsDeleteForeverResult = named(
  "ItemsDeleteForeverResult",
  z.object({
    /** How many items were deleted forever. */
    deleted: z.int().nonnegative(),
    /** Ids that are not in the trash: left alone (move them to the trash first). */
    notInTrash: z.array(ItemID),
    missing: z.array(ItemID),
    /** The activity recording the deletion (it cannot be undone); null when nothing was deleted. */
    activityId: ActivityID.nullable(),
  }),
);

export const ItemsEmptyTrashParams = named("ItemsEmptyTrashParams", z.object({}));

export const ItemsEmptyTrashResult = named(
  "ItemsEmptyTrashResult",
  z.object({
    /** How many items were deleted forever. */
    deleted: z.int().nonnegative(),
    /** Null when the trash was already empty. */
    activityId: ActivityID.nullable(),
  }),
);

// items.media --------------------------------------------------------------

export const MediaVariant = named("MediaVariant", z.enum(["thumbnail", "large", "original"]), {
  description:
    "thumbnail: long edge at most 256 px. large: long edge at most 1536 px. Neither is made larger than the picture. original: the stored file. Video and documents get a still image for thumbnail and large. The Mac core stores thumbnail and large as HEIC (PNG or JPEG where it cannot write HEIC), so read mime. An agent's view_image is sent thumbnail and large as JPEG at those sizes.",
});

export const ItemsMediaParams = named(
  "ItemsMediaParams",
  z.object({ ids: z.array(ItemID).min(1).max(50), variant: MediaVariant }),
);

export const MediaFile = named(
  "MediaFile",
  z.object({
    id: ItemID,
    variant: MediaVariant,
    /**
     * Absolute path of a readable file inside the library package, for host-side clients that
     * read the file themselves (the MCP shim, the CLI). Sent only to agent and cli sessions. The
     * reader resolves links, checks the result lies inside the library root and opens it without
     * following links. The shim never passes a path on to the agent.
     */
    path: z.string().min(2).max(4096).regex(/^\//).optional(),
    mime: z.string().min(3).max(127),
    width: z.int().nonnegative(),
    height: z.int().nonnegative(),
    byteSize: z.int().nonnegative(),
    /** Which picture of the item this is, for who describes it (`descriptions.write`). */
    pictureVersion: PictureVersion.optional(),
  }),
);

export const ItemsMediaResult = named(
  "ItemsMediaResult",
  z.object({
    /** In the order asked for. */
    media: z.array(MediaFile),
    /**
     * Ids that do not exist or have no media of this kind (a note, a URL with no image, a file
     * that cannot be previewed). Trashed and hidden items are described like any other, as
     * items.get returns them.
     */
    missing: z.array(ItemID),
    /**
     * Ids whose variant is still being made; a media.ready event follows when it is. A later
     * core may also answer pending while it makes a variant on request (such as a JPEG for an
     * agent); the caller asks again after media.ready.
     */
    pending: z.array(ItemID),
  }),
);

// items.sheet --------------------------------------------------------------

export const ItemsSheetParams = named(
  "ItemsSheetParams",
  z.object({
    /**
     * These items, in this order, each once: one sheet. Hidden and trashed items are shown like any
     * other, as items.media describes them. Not together with filter, sort, limit or cursor.
     */
    ids: z.array(ItemID).min(1).max(SHEET_ITEMS_MAX).optional(),
    /** The items items.query finds with it. Without it and without ids: the whole library. */
    filter: ItemFilter.optional(),
    /** Their order, as items.query has it. */
    sort: ItemSort.optional(),
    /** The most items on one sheet; default 50. Fewer are each drawn larger. */
    limit: z.int().min(1).max(SHEET_ITEMS_MAX).optional(),
    /**
     * The next sheet. The cursor carries the filter, the sort and the number reached, so leave the
     * first two out; it is of use to this command alone.
     */
    cursor: Cursor.optional(),
    /** false draws the sheet without its numbers; the list keeps them. Default true. */
    numbers: z.boolean().optional(),
    /** No side of the picture is longer than this many pixels; default 1568. */
    maxSide: z.int().min(SHEET_SIDE_MIN).max(SHEET_SIDE_MAX).optional(),
  }),
);

export const SheetShows = named(
  "SheetShows",
  z.enum(["picture", "words", "pending", "unavailable"]),
  {
    description:
      "What stands in an item's place on a contact sheet. picture: its picture (a link's page, a PDF's first page, a video's still). words: it has no picture of its own, so a note's words, or the name of a link or a file. pending: its picture is not ready yet; ask again shortly. unavailable: its picture cannot be shown. The last two are marked as such on the sheet.",
  },
);

export const SheetEntry = named(
  "SheetEntry",
  z.object({
    /** The number beneath it on the sheet. It goes on from sheet to sheet, so one names one item. */
    number: z.int().min(1),
    id: ItemID,
    kind: ItemKind,
    /**
     * What a person sees it called: its title, or without one a link's short address, a file's
     * name, a note's first line or the page a picture came from; cut to 200 characters. Absent when
     * nothing names it.
     */
    name: z.string().min(1).max(SHEET_NAME_MAX).optional(),
    /** It moves or sounds: a video or an animation, of which the sheet shows a still. */
    plays: z.boolean(),
    shows: SheetShows,
    /** With `picture`: which one of the item it is, for who describes it (`descriptions.write`). */
    pictureVersion: PictureVersion.optional(),
  }),
);

export const SheetPicture = named(
  "SheetPicture",
  z.object({
    width: z.int().min(1).max(SHEET_SIDE_MAX),
    height: z.int().min(1).max(SHEET_SIDE_MAX),
    mime: z.string().min(3).max(127),
    byteSize: z.int().min(1),
    /**
     * The picture inside the library's package, for agent and cli sessions only (as in
     * items.media). It is there to be read at once, not to be kept.
     */
    path: z.string().min(2).max(4096).regex(/^\//).optional(),
  }),
);

export const ItemsSheetResult = named(
  "ItemsSheetResult",
  z.object({
    /** Items across all sheets, as items.query counts them; with ids, how many of them exist. */
    total: z.int().nonnegative(),
    /** Every item on this sheet, in its order. None is left out: `shows` says what stands there. */
    entries: z.array(SheetEntry).max(SHEET_ITEMS_MAX),
    /** Ids that do not exist; they have no place on the sheet. */
    missing: z.array(ItemID),
    /** null when there is nothing to draw. */
    picture: SheetPicture.nullable(),
    /** Pass back for the next sheet; null on the last one, and with ids. */
    cursor: Cursor.nullable(),
  }),
);

// items.imageText ----------------------------------------------------------

export const ItemsImageTextParams = named(
  "ItemsImageTextParams",
  z.object({ ids: z.array(ItemID).min(1).max(20) }),
);

export const ImageText = named(
  "ImageText",
  z.object({
    id: ItemID,
    /**
     * The text read from the item's picture, lines joined by "\n". At most 20,000 code points:
     * longer text is cut at the end of the last whole line that fits (or at 20,000 code points
     * when its first line is longer), and truncated is true.
     */
    text: z.string().min(1).max(IMAGE_TEXT_MAX),
    truncated: z.boolean(),
    /** BCP 47 tags of the languages the text was read as ("en", "zh-Hans"), most text first. */
    languages: z.array(z.string().min(2).max(35)).max(10),
  }),
);

export const ItemsImageTextResult = named(
  "ItemsImageTextResult",
  z.object({
    /** Items whose picture holds text, in the order asked for. */
    texts: z.array(ImageText),
    /** Analysis still to come; an analysis.ready event names each when it is done. */
    pending: z.array(ItemID),
    /** Analyzed with no text found, failed, or never analyzed (no picture of its own). */
    none: z.array(ItemID),
    /** Ids that do not exist. Trashed and hidden items are answered like any other. */
    missing: z.array(ItemID),
  }),
);

// items.pages --------------------------------------------------------------

export const ItemsPagesParams = named(
  "ItemsPagesParams",
  z.object({
    id: ItemID,
    /** The page the sizes begin at, from 1; default 1. For what one answer did not hold (next). */
    from: z.int().min(1).max(PDF_PAGES_MAX).optional(),
  }),
);

export const PagesState = named(
  "PagesState",
  z.enum(["ready", "pending", "locked", "unreadable", "none"]),
  {
    description:
      "ready: the PDF opens and its pages are counted. pending: not opened yet; a media.ready or analysis.ready event names the item when it is. locked: it opens only with a password. unreadable: it is damaged, or it brought down the helper that reads PDFs or kept it too long, and was set aside: asked for by the app itself, one set aside is tried once more. none: the item is not a PDF.",
  },
);

export const PageSize = named(
  "PageSize",
  z.object({
    /** The first page of this size: it holds to the page before the next entry's, or the last. */
    page: z.int().min(1).max(PDF_PAGES_MAX),
    /** In points (72 to the inch), as the page is looked at: cropped, and turned if it is turned. */
    width: z.number().min(0.01),
    height: z.number().min(0.01),
  }),
);

export const ItemsPagesResult = named(
  "ItemsPagesResult",
  z.object({
    state: PagesState,
    /** How many pages it has, at most 10,000; 0 unless the state is ready. */
    count: z.int().nonnegative().max(PDF_PAGES_MAX),
    /**
     * The pages' sizes, an entry only where the size changes, so a PDF whose pages are all alike
     * has one. The first is for the page asked for (from). Empty unless the state is ready.
     */
    sizes: z.array(PageSize).max(PAGE_SIZES_MAX),
    /** Present when sizes stops short of the last page: the page to ask from for the rest. */
    next: z.int().min(1).max(PDF_PAGES_MAX).optional(),
    /** The words of pages 1 to this one are kept, for search and items.pageText. */
    textPages: z.int().nonnegative().max(PDF_PAGES_MAX),
    /**
     * The words are all read that will be. With textPages below count the PDF held more than is
     * kept: at most 1,000,000 characters of one PDF.
     */
    textDone: z.boolean(),
  }),
);

// items.pageText -----------------------------------------------------------

export const ItemsPageTextParams = named(
  "ItemsPageTextParams",
  z.object({
    id: ItemID,
    /** The pages' numbers, from 1. */
    pages: z.array(z.int().min(1).max(PDF_PAGES_MAX)).min(1).max(PAGE_TEXT_PAGES_MAX),
  }),
);

export const PageText = named(
  "PageText",
  z.object({
    page: z.int().min(1).max(PDF_PAGES_MAX),
    /**
     * The words the page itself holds, lines joined by "\n"; words in a picture on it are not
     * among them. At most 20,000 code points: longer text is cut at the end of the last whole
     * line that fits (or at 20,000 when its first line is longer), and truncated is true.
     */
    text: z.string().min(1).max(PAGE_TEXT_MAX),
    truncated: z.boolean(),
  }),
);

export const ItemsPageTextResult = named(
  "ItemsPageTextResult",
  z.object({
    /** The pages that hold words, in the order asked for. */
    texts: z.array(PageText).max(PAGE_TEXT_PAGES_MAX),
    /** Pages with no words of their own: a scan, a picture, an empty page, one macOS cannot read. */
    none: z.array(z.int().min(1).max(PDF_PAGES_MAX)),
    /** Not read yet; an analysis.ready event names the item when all its pages are. */
    pending: z.array(z.int().min(1).max(PDF_PAGES_MAX)),
    /** Past what is kept of a very long PDF: their words are not read. */
    beyond: z.array(z.int().min(1).max(PDF_PAGES_MAX)),
    /** Pages the item does not have; all of them when it is not a PDF or does not open. */
    missing: z.array(z.int().min(1).max(PDF_PAGES_MAX)),
  }),
);

// items.matches ------------------------------------------------------------

export const ItemsMatchesParams = named(
  "ItemsMatchesParams",
  z.object({
    /** The words, as filter.text takes them. */
    text: z.string().max(500),
    ids: z.array(ItemID).min(1).max(200),
  }),
);

export const MatchField = named(
  "MatchField",
  z.enum([
    "title",
    "note",
    "author",
    "fileName",
    "source",
    "url",
    "tag",
    "imageText",
    "label",
    "pageText",
    "detail",
    "description",
  ]),
  {
    description:
      "One of an item's texts: source is the source's title and address, url a link's own address, tag the names of its tags, imageText the text read from its picture, label what its picture shows, pageText the words on a PDF's pages, detail the words of its details, description what somebody wrote its picture shows (all three contract 1.1.0).",
  },
);

export const PageMatch = named(
  "PageMatch",
  z.object({
    /** The page's number, from 1. */
    page: z.int().min(1).max(PDF_PAGES_MAX),
    /** The first place on the page where a word matched, cut as imageTextSnippet is. */
    snippet: z.string().min(1).max(120),
  }),
);

export const DetailMatch = named(
  "DetailMatch",
  z.object({
    id: DetailID,
    /** The first place in the detail's words where a word matched, cut as imageTextSnippet is. */
    snippet: z.string().min(1).max(120),
  }),
);

export const DescriptionMatch = named(
  "DescriptionMatch",
  z.object({
    /** The first place in the description where a word matched, cut as imageTextSnippet is. */
    snippet: z.string().min(1).max(120),
    /** Who wrote it. */
    origin: DescriptionOrigin,
  }),
);

export const ItemMatch = named(
  "ItemMatch",
  z.object({
    id: ItemID,
    /**
     * The item's texts in which at least one of the words matched, by the rule of filter.text,
     * in the order of MatchField. Empty when none matched, and for every item when the text has
     * no words.
     */
    fields: z.array(MatchField),
    /**
     * Only when fields holds imageText: the first place in the picture's text where a word
     * matched, as the matched word or phrase with up to 40 characters before and after it, cut at word
     * ends, line breaks turned into spaces, at most 120 characters (API README, "Why an item
     * matched").
     */
    imageTextSnippet: z.string().min(1).max(120).optional(),
    /**
     * Only when fields holds pageText: the page to open, and its words (contract 1.1.0). It is
     * the first page that holds every word of the text, or the first that holds any.
     */
    page: PageMatch.optional(),
    /**
     * Only when fields holds detail: which of its details, and its words (contract 1.1.0). It is
     * the first, in the order of Item.details, that holds every word of the text, or the first
     * that holds any.
     */
    detail: DetailMatch.optional(),
    /** Only when fields holds description (contract 1.1.0). */
    description: DescriptionMatch.optional(),
  }),
);

export const ItemsMatchesResult = named(
  "ItemsMatchesResult",
  z.object({
    /** One for each id that exists, in the order asked for. Trashed and hidden items too. */
    matches: z.array(ItemMatch),
    /** Ids that do not exist. */
    missing: z.array(ItemID),
  }),
);

// items.similar ------------------------------------------------------------

export const ItemsSimilarParams = named(
  "ItemsSimilarParams",
  z.object({
    /** The item whose picture the others are compared with. */
    id: ItemID,
    /** At most this many rows, nearest first; default 50. */
    limit: z.int().min(1).max(SIMILAR_LIMIT_MAX).optional(),
    /**
     * Which items are compared: every condition must hold, as in items.query; with no scope,
     * the library (not hidden, not trashed).
     */
    filter: ItemFilter.optional(),
  }),
);

export const SimilarState = named("SimilarState", z.enum(["ready", "pending", "none"]), {
  description:
    "ready: the item and every item the filter admits that has a picture have been analyzed. pending: the item, or an item the filter admits, is not analyzed yet; the rows are what can be said now (none while the item itself is pending). none: the item has no picture to compare (a note, a link without a picture, or a picture that could not be read), so there are no rows.",
});

export const ItemsSimilarResult = named(
  "ItemsSimilarResult",
  z.object({
    /** The items whose pictures look most like the item's, nearest first; never the item itself. */
    rows: z.array(LayoutRow).max(SIMILAR_LIMIT_MAX),
    /**
     * One per row, in the same order: the cosine distance between the two pictures' vectors, 0
     * for the same direction up to 2 for the opposite, to four decimal places. No cutoff: judging
     * what is close enough is the caller's.
     */
    distances: z.array(z.number().min(0).max(2)).max(SIMILAR_LIMIT_MAX),
    pages: pagesBesideRows,
    state: SimilarState,
  }),
);

// items.likePicture --------------------------------------------------------

export const GivenPicture = named(
  "GivenPicture",
  z.discriminatedUnion("kind", [
    named(
      "GivenPictureFile",
      z.object({
        kind: z.literal("file"),
        /** Absolute path of a regular file. It is read, never copied or changed. */
        path: z.string().min(2).max(4096).regex(/^\//),
      }),
    ),
    named(
      "GivenPictureData",
      z.object({
        kind: z.literal("data"),
        /** The picture's bytes; what they are is read from the bytes alone. */
        base64: z.base64().max(28_000_000),
      }),
    ),
    named(
      "GivenPictureLook",
      z.object({
        kind: z.literal("look"),
        /** What an answer before this one gave: the picture itself need not be sent or read again. */
        look: z.base64().max(LIKE_LOOK_MAX),
      }),
    ),
  ]),
  { description: "A picture that is not in the library." },
);

export const ItemsLikePictureParams = named(
  "ItemsLikePictureParams",
  z.object({
    picture: GivenPicture,
    /** At most this many rows, nearest first; default 50. */
    limit: z.int().min(1).max(SIMILAR_LIMIT_MAX).optional(),
    /** Which items are compared, as in items.similar. */
    filter: ItemFilter.optional(),
  }),
);

export const PicturePreview = named(
  "PicturePreview",
  z.object({
    /** image/jpeg, or image/png where the picture is clear in places. */
    mime: z.string(),
    base64: z.base64(),
    width: z.int().min(1).max(LIKE_PREVIEW_SIDE),
    height: z.int().min(1).max(LIKE_PREVIEW_SIDE),
  }),
  { description: "A small copy of a picture, at most LIKE_PREVIEW_SIDE px on its longer side." },
);

export const ItemsLikePictureResult = named(
  "ItemsLikePictureResult",
  z.object({
    /** The items whose pictures look most like it, nearest first. */
    rows: z.array(LayoutRow).max(SIMILAR_LIMIT_MAX),
    /** One per row, in the same order, as in items.similar. */
    distances: z.array(z.number().min(0).max(2)).max(SIMILAR_LIMIT_MAX),
    pages: pagesBesideRows,
    /**
     * As in items.similar. none: the bytes are no picture the core can read, or one past its limits
     * (those of items.add), so there are no rows.
     */
    state: SimilarState,
    /** The item that holds this very file, where the filter admits it: the first of the rows. */
    same: ItemID.optional(),
    /**
     * What the picture looks like, as the core measured it: sent as a `look`, it asks again, for more
     * rows or under another filter. It cannot be turned back into the picture. Absent with state none.
     */
    look: z.base64().max(LIKE_LOOK_MAX).optional(),
    /** Answered to a file and to data; absent with state none. */
    preview: PicturePreview.optional(),
  }),
);
