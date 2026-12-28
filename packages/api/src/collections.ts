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

export const CollectionRef = named(
  "CollectionRef",
  z.object({ id: CollectionID, name: CollectionName }),
  { description: "A collection as a message names it: its id, and its name at that moment." },
);

export const CollectionsListParams = named("CollectionsListParams", z.object({}));

export const CollectionsListResult = named(
  "CollectionsListResult",
  z.object({
    /** Parents before their children, each level by position. */
    collections: z.array(Collection),
    /**
     * The collection that new saves go to while they name no place (collections.saveHere;
     * contract 1.1.0): always one of `collections`. Absent while they go to the Inbox.
     */
    savesTo: CollectionID.optional(),
  }),
);

export const CollectionsSaveHereParams = named(
  "CollectionsSaveHereParams",
  z.object({
    /** The collection that new saves go to from now on; null for the Inbox. */
    id: CollectionID.nullable(),
  }),
  {
    description:
      "One collection of the library at a time, for every window and every way in, until this is asked again or the collection is deleted. Fails with NOT_FOUND for a collection that is not there.",
  },
);

export const CollectionsSaveHereResult = named(
  "CollectionsSaveHereResult",
  z.object({
    /** Absent while new saves go to the Inbox. */
    savesTo: CollectionRef.optional(),
    /** Null when it was so already. */
    activityId: ActivityID.nullable(),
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

export const CollectionsReorderParams = named(
  "CollectionsReorderParams",
  z.object({
    /** Whose children to reorder; absent for the top level. */
    parentId: CollectionID.optional(),
    /** Every one of those collections, once each, in the new order. */
    ids: z.array(CollectionID).min(1).max(1000),
  }),
  {
    description:
      "Renumbers one level's positions 1, 2, 3... in the given order, as one activity (one undo). Fails with NOT_FOUND for an unknown parentId, and with CONFLICT (details.reason siblings_changed) when ids is not exactly that level's collections, such as after another client added or moved one; nothing changes then.",
  },
);

export const CollectionsReorderResult = named(
  "CollectionsReorderResult",
  z.object({
    /** Null when the order was already this one. */
    activityId: ActivityID.nullable(),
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
