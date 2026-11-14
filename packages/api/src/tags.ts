import { z } from "zod";
import { ActivityID, HexColor, ItemID, MAX_IDS, TagID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

const TagName = z.string().min(1).max(100);

export const Tag = named(
  "Tag",
  z.object({
    id: TagID,
    /** Unique ignoring case. */
    name: TagName,
    color: HexColor.optional(),
    /** Items with the tag that are not trashed. */
    itemCount: z.int().nonnegative(),
    createdAt: Timestamp,
    rev: z.int().nonnegative(),
  }),
);

export const TagsListParams = named("TagsListParams", z.object({}));

export const TagsListResult = named(
  "TagsListResult",
  z.object({
    /** By name, ignoring case. */
    tags: z.array(Tag),
  }),
);

export const TagsAddParams = named(
  "TagsAddParams",
  z.object({
    /**
     * The tag's name; it is created when no tag has this name (ignoring case). When none of the
     * items exist the call fails with NOT_FOUND (details.missing lists them) and creates no tag;
     * otherwise missing items are listed in the result.
     */
    name: TagName,
    itemIds: z.array(ItemID).min(1).max(MAX_IDS),
    /** For agent tags: how sure the agent is, 0 to 1. The origin comes from the client's kind. */
    confidence: z.number().min(0).max(1).optional(),
  }),
);

export const TagsAddResult = named(
  "TagsAddResult",
  z.object({
    tag: Tag,
    /** The tag did not exist before this call. */
    created: z.boolean(),
    added: z.int().nonnegative(),
    alreadyTagged: z.int().nonnegative(),
    missing: z.array(ItemID),
    activityId: ActivityID.nullable(),
  }),
);

export const TagsRemoveParams = named(
  "TagsRemoveParams",
  z.object({ id: TagID, itemIds: z.array(ItemID).min(1).max(MAX_IDS) }),
);

export const TagsRemoveResult = named(
  "TagsRemoveResult",
  z.object({
    removed: z.int().nonnegative(),
    notTagged: z.int().nonnegative(),
    activityId: ActivityID.nullable(),
  }),
);

export const TagsRenameParams = named("TagsRenameParams", z.object({ id: TagID, name: TagName }), {
  description:
    "Fails with CONFLICT (details.existingId) when another tag already has the name, ignoring case.",
});

export const TagsRenameResult = named(
  "TagsRenameResult",
  z.object({ tag: Tag, activityId: ActivityID.nullable() }),
);

export const TagsUpdateParams = named(
  "TagsUpdateParams",
  z.object({
    id: TagID,
    /** Fail with CONFLICT unless the tag is still at this revision. */
    expectedRev: z.int().nonnegative().optional(),
    color: HexColor.nullable().optional(),
  }),
  {
    description:
      "A patch: a missing key keeps the value, null clears it, a value sets it. Rename with tags.rename.",
  },
);

export const TagsUpdateResult = named(
  "TagsUpdateResult",
  z.object({
    tag: Tag,
    /** Null when the patch changed nothing. */
    activityId: ActivityID.nullable(),
  }),
);

export const TagsDeleteParams = named("TagsDeleteParams", z.object({ id: TagID }));

export const TagsDeleteResult = named(
  "TagsDeleteResult",
  z.object({
    /** Items the tag was removed from. */
    untagged: z.int().nonnegative(),
    activityId: ActivityID,
  }),
);
