// Details: the parts of an item's picture somebody pointed at, each with words or none (README,
// "Details").
import { z } from "zod";
import { ClientStamp } from "./history.ts";
import { DETAIL_WORDS_MAX, PDF_PAGES_MAX } from "./limits.ts";
import { ActivityID, DetailID, ItemID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

export { DETAIL_WORDS_MAX, DETAILS_MAX, DETAILS_WORDS_MAX } from "./limits.ts";

/** The least a detail measures each way: places are kept to six decimals. */
const LEAST = 0.000001;

export const DetailPlace = named(
  "DetailPlace",
  z.object({
    /** Its left edge, as a fraction of the picture's width from the left. */
    x: z.number().min(0).max(1),
    /** Its top edge, as a fraction of the picture's height from the top. */
    y: z.number().min(0).max(1),
    /** As a fraction of the picture's width; x and width together are at most 1. */
    width: z.number().min(LEAST).max(1),
    /** As a fraction of the picture's height; y and height together are at most 1. */
    height: z.number().min(LEAST).max(1),
    /** On a PDF only: the page it is on, from 1. Left out it is 1; it is always answered. */
    page: z.int().min(1).max(PDF_PAGES_MAX).optional(),
    /**
     * On a video only: the moment it shows, in seconds from the start. Without it the detail is of
     * the still the library shows.
     */
    at: z.number().min(0).optional(),
  }),
  {
    description:
      "Where a detail is: a frame on the picture as it is seen now (turned as it is shown, with its clear ground), in fractions of its width and height from the top left corner, kept to six decimals. When the item's file is replaced, the same fractions are of the new picture.",
  },
);

export const ItemDetail = named(
  "ItemDetail",
  z.object({
    id: DetailID,
    place: DetailPlace,
    /** What was said of it; absent when nothing was. How long it may be is asked where it is set. */
    words: z.string().min(1).optional(),
    /** Who made it, as an activity names its client. */
    madeBy: ClientStamp,
    createdAt: Timestamp,
    updatedAt: Timestamp,
    rev: z.int().nonnegative(),
  }),
  { description: "A part of an item's picture somebody pointed at, and what they said of it." },
);

export const DetailsAddParams = named(
  "DetailsAddParams",
  z.object({
    itemId: ItemID,
    place: DetailPlace,
    /** What it is about, best in a line. */
    words: z.string().max(DETAIL_WORDS_MAX).optional(),
  }),
);

export const DetailsAddResult = named(
  "DetailsAddResult",
  z.object({ itemId: ItemID, detail: ItemDetail, activityId: ActivityID }),
);

export const DetailsUpdateParams = named(
  "DetailsUpdateParams",
  z.object({
    id: DetailID,
    /** Fail with CONFLICT unless the detail is still at this revision. */
    expectedRev: z.int().nonnegative().optional(),
    /** The whole new place, its page and its moment included. */
    place: DetailPlace.optional(),
    words: z.string().max(DETAIL_WORDS_MAX).nullable().optional(),
  }),
  {
    description:
      "A patch: a missing key keeps the value, a value sets it, and null clears the words. Empty words are stored as cleared.",
  },
);

export const DetailsUpdateResult = named(
  "DetailsUpdateResult",
  z.object({
    itemId: ItemID,
    detail: ItemDetail,
    /** Null when the patch changed nothing. */
    activityId: ActivityID.nullable(),
  }),
);

export const DetailsRemoveParams = named("DetailsRemoveParams", z.object({ id: DetailID }));

export const DetailsRemoveResult = named(
  "DetailsRemoveResult",
  z.object({ itemId: ItemID, activityId: ActivityID }),
);
