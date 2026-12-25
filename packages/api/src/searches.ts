// Kept searches: what somebody looked for, under a name, answered anew each time it is opened
// (README, "Kept searches").
import { z } from "zod";
import { ItemFilter, ItemKind, ItemSort, RGB24 } from "./items.ts";
import { ActivityID, CollectionID, ItemID, SearchID, TagID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";
import { SEARCH_RANGES } from "./search-days.ts";

/** The name of what a condition asks for, and that there is none any more: answered, never taken. */
const known = {
  /**
   * In an answer: its name now, or, once it is deleted, the one it had when the search's conditions
   * were last set. Sent, it is ignored.
   */
  name: z.string().optional(),
  /**
   * In an answer: true once it is deleted for good. The search then finds nothing, until an undo
   * brings it back or the condition is taken away. Sent, it is ignored.
   */
  gone: z.boolean().optional(),
};

/** "2026-03-09". A day that is none in the calendar is INVALID as well. */
const SearchDay = named("SearchDay", z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/), {
  description: "A calendar day where the library is open, yyyy-MM-dd.",
});

export const SearchRange = named("SearchRange", z.enum(SEARCH_RANGES), {
  description:
    "Days that go by today and move on with it. last_7_days and last_30_days count today. this_year is next year's in January; before_this_year ends with the last day of the year before.",
});

export const TagCondition = named(
  "TagCondition",
  z.object({ type: z.literal("tag"), id: TagID, ...known }),
);
export const CollectionCondition = named(
  "CollectionCondition",
  z.object({ type: z.literal("collection"), id: CollectionID, ...known }),
);
export const KindsCondition = named(
  "KindsCondition",
  z.object({
    type: z.literal("kinds"),
    /** Any of these. */
    kinds: z.array(ItemKind).min(1).max(7),
  }),
);
export const AddedCondition = named(
  "AddedCondition",
  z.object({ type: z.literal("added"), range: SearchRange }),
);
export const DatesCondition = named(
  "DatesCondition",
  z.object({
    type: z.literal("dates"),
    /** The first day. Without it, everything until `to`. */
    from: SearchDay.optional(),
    /** The last day, itself included. Without it, everything since `from`. */
    to: SearchDay.optional(),
  }),
);
export const ColorCondition = named(
  "ColorCondition",
  z.object({
    type: z.literal("color"),
    color: RGB24,
    /** The word it was asked for by, such as teal; a client shows it. */
    word: z.string().min(1).max(40).optional(),
  }),
);
export const LikeCondition = named(
  "LikeCondition",
  z.object({ type: z.literal("like"), id: ItemID, ...known }),
);
export const UntaggedCondition = named(
  "UntaggedCondition",
  z.object({ type: z.literal("untagged") }),
);

export const SearchCondition = named(
  "SearchCondition",
  z.discriminatedUnion("type", [
    TagCondition,
    CollectionCondition,
    KindsCondition,
    AddedCondition,
    DatesCondition,
    ColorCondition,
    LikeCondition,
    UntaggedCondition,
  ]),
  { description: "One thing a kept search asks for besides its words. Every one must hold." },
);

const SearchName = z.string().min(1).max(200);
const SearchWords = z.string().max(500);
/** Twenty tags, twenty collections, and one of each of the others, is what a filter holds. */
const Conditions = z.array(SearchCondition).max(50);

export const KeptSearch = named(
  "KeptSearch",
  z.object({
    id: SearchID,
    name: z.string().min(1),
    /** Its words, as filter.text takes them; absent when it has none. */
    words: z.string().min(1).optional(),
    conditions: z.array(SearchCondition),
    /** The order it was kept with; absent when it was none in particular. */
    sort: ItemSort.optional(),
    /** Sort position among the kept searches, ascending. */
    position: z.number(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    rev: z.int().nonnegative(),
    /**
     * What it asks for at this moment, ready for items.query, items.sheet and library.colors: the
     * words, the conditions, and the days worked out for today where the library is open. Ask
     * again on another day. With `likeId`, it is the filter of items.similar.
     */
    filter: ItemFilter,
    /** Set when it asks for pictures like one: the id items.similar takes. */
    likeId: ItemID.optional(),
    /**
     * True when it asks for something this Squurl does not know, kept by a newer one. It then finds
     * nothing, and what it asks for stays as it is until its conditions are set anew.
     */
    newer: z.boolean().optional(),
  }),
  {
    description:
      "A search somebody kept: words and conditions under a name. It holds no items; what it finds is what fits it when it is asked.",
  },
);

export const SearchesListParams = named("SearchesListParams", z.object({}));

export const SearchesListResult = named(
  "SearchesListResult",
  z.object({
    /** By position. */
    searches: z.array(KeptSearch),
  }),
);

export const SearchesCreateParams = named(
  "SearchesCreateParams",
  z.object({
    name: SearchName,
    words: SearchWords.optional(),
    conditions: Conditions,
    sort: ItemSort.optional(),
  }),
  { description: "Words, a condition, or both: a search that asks for nothing is INVALID." },
);

export const SearchResult = named(
  "SearchResult",
  z.object({
    search: KeptSearch,
    /** Null when nothing was changed. */
    activityId: ActivityID.nullable(),
  }),
);

export const SearchesUpdateParams = named(
  "SearchesUpdateParams",
  z.object({
    id: SearchID,
    /** Fail with CONFLICT unless the search is still at this revision. */
    expectedRev: z.int().nonnegative().optional(),
    /** A name cannot be cleared, so this is set-or-keep. */
    name: SearchName.optional(),
    words: SearchWords.nullable().optional(),
    /** All of them, in place of those it had. */
    conditions: Conditions.optional(),
    sort: ItemSort.nullable().optional(),
  }),
  { description: "A patch: a missing key keeps the value, null clears it, a value sets it." },
);

export const SearchesReorderParams = named(
  "SearchesReorderParams",
  z.object({
    /** Every kept search, once each, in the new order. */
    ids: z.array(SearchID).min(1).max(1000),
  }),
  {
    description:
      "Renumbers the positions 1, 2, 3... in the given order, as one activity (one undo). Fails with CONFLICT (details.reason siblings_changed) when ids is not exactly the kept searches; nothing changes then.",
  },
);

export const SearchesReorderResult = named(
  "SearchesReorderResult",
  z.object({
    /** Null when the order was already this one. */
    activityId: ActivityID.nullable(),
  }),
);

export const SearchesDeleteParams = named("SearchesDeleteParams", z.object({ id: SearchID }));

export const SearchesDeleteResult = named(
  "SearchesDeleteResult",
  z.object({ activityId: ActivityID }),
);
