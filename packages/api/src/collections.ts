import { z } from "zod";
import { ActivityID, CollectionID, HexColor, ItemID, MAX_IDS, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

const CollectionName = z.string().min(1).max(200);

export const Collection = named(
  "Collection",
  z.object({
    id: CollectionID,
    name: CollectionName,
    /** Collections nest one level only. */
    parentId: CollectionID.optional(),
    /** Sort position among siblings, ascending. */
    position: z.number(),
    color: HexColor.optional(),
    coverItemId: ItemID.optional(),
    /** Items in the collection that are not trashed. */
    itemCount: z.int().nonnegative(),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    rev: z.int().nonnegative(),
  }),
);

export const CollectionsListParams = named("CollectionsListParams", z.object({}));

export const CollectionsListResult = named(
  "CollectionsListResult",
  z.object({
    /** Parents before their children, each level by position. */
    collections: z.array(Collection),
  }),
);

export const CollectionsCreateParams = named(
  "CollectionsCreateParams",
  z.object({
    name: CollectionName,
    parentId: CollectionID.optional(),
    color: HexColor.optional(),
  }),
);

export const CollectionResult = named(
  "CollectionResult",
  z.object({ collection: Collection, activityId: ActivityID.nullable() }),
);

export const CollectionsUpdateParams = named(
  "CollectionsUpdateParams",
  z.object({
    id: CollectionID,
    expectedRev: z.int().nonnegative().optional(),
    /** A name cannot be cleared, so this is set-or-keep. */
    name: CollectionName.optional(),
    /** null moves the collection to the top level. */
    parentId: CollectionID.nullable().optional(),
    color: HexColor.nullable().optional(),
    coverItemId: ItemID.nullable().optional(),
    position: z.number().optional(),
  }),
  { description: "A patch: a missing key keeps the value, null clears it, a value sets it." },
);

export const CollectionsDeleteParams = named(
  "CollectionsDeleteParams",
  z.object({ id: CollectionID }),
);

export const CollectionsDeleteResult = named(
  "CollectionsDeleteResult",
  z.object({
    /** The collection and any collections inside it. Items are never deleted. */
    deletedIds: z.array(CollectionID),
    activityId: ActivityID,
  }),
);

export const CollectionsAddItemsParams = named(
  "CollectionsAddItemsParams",
  z.object({ id: CollectionID, itemIds: z.array(ItemID).min(1).max(MAX_IDS) }),
);

export const CollectionsAddItemsResult = named(
  "CollectionsAddItemsResult",
  z.object({
    added: z.int().nonnegative(),
    alreadyPresent: z.int().nonnegative(),
    missing: z.array(ItemID),
    activityId: ActivityID.nullable(),
  }),
);

export const CollectionsRemoveItemsParams = named(
  "CollectionsRemoveItemsParams",
  z.object({ id: CollectionID, itemIds: z.array(ItemID).min(1).max(MAX_IDS) }),
);

export const CollectionsRemoveItemsResult = named(
  "CollectionsRemoveItemsResult",
  z.object({
    removed: z.int().nonnegative(),
    notPresent: z.int().nonnegative(),
    activityId: ActivityID.nullable(),
  }),
);
