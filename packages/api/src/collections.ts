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
    /** Sort position among siblings, ascending. For an agent and the command line the place among those they know, from 1 (contract 1.1.0). */
    position: z.number(),
    color: HexColor.optional(),
    coverItemId: ItemID.optional(),
    /** Items in the collection that are not trashed. */
    itemCount: z.int().nonnegative(),
    /**
     * How many of `itemCount` are hidden themselves (items.hide), so that a query of the collection
     * finds that many fewer (contract 1.1.0). Absent when none is.
     */
    hiddenItems: z.int().min(1).optional(),
    /**
     * Set while a person keeps this collection out of sight (collections.hide; contract 1.1.0). One
     * that lies in a hidden collection is out of sight with it, and has this only when it was hidden
     * itself.
     */
    hiddenAt: Timestamp.optional(),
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
    /** Those in sight: parents before their children, each level by position. */
    collections: z.array(Collection),
    /**
     * Those out of sight, in the same order (collections.hide; contract 1.1.0); absent when there are
     * none. Only the app hears of all of them. The browser extension and a phone hear of the one that
     * `savesTo` names, so that they can say its name; an agent and the command line of none.
     */
    hidden: z.array(Collection).min(1).optional(),
    /**
     * The collection that new saves go to while they name no place (collections.saveHere;
     * contract 1.1.0): always one of `collections` or of `hidden`. Absent while they go to the Inbox,
     * and for an agent and the command line while that collection is out of sight.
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

export const CollectionsHideParams = named("CollectionsHideParams", z.object({ id: CollectionID }));

export const CollectionsStayInSight = named(
  "CollectionsStayInSight",
  z.object({
    items: z.int().min(1),
    /** The collections in sight that hold them, the one with the most of them first; at most 3. */
    collections: z.array(CollectionRef).min(1).max(3),
  }),
  { description: "Items of a hidden collection that a collection in sight holds too." },
);

export const CollectionsHideResult = named(
  "CollectionsHideResult",
  z.object({
    collection: Collection,
    /** Items in it and in the collections inside it, each once, that are neither hidden nor trashed. */
    items: z.int().nonnegative(),
    /** Those of them that stay in sight; absent when none does. */
    stay: CollectionsStayInSight.optional(),
    /** Null when it was hidden already. */
    activityId: ActivityID.nullable(),
  }),
);

export const CollectionsUnhideParams = named(
  "CollectionsUnhideParams",
  z.object({ id: CollectionID }),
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
    /** The collection and any collections inside it, but for one that is hidden itself: that one moves to the top level and stays hidden (contract 1.1.0). Items are never deleted. */
    deletedIds: z.array(CollectionID),
    activityId: ActivityID,
  }),
);

export const CollectionsReorderParams = named(
  "CollectionsReorderParams",
  z.object({
    /** Whose children to reorder; absent for the top level. */
    parentId: CollectionID.optional(),
    /**
     * Every one of those collections, once each, in the new order. Hidden ones are not named, unless
     * parentId is out of sight itself, and keep their places among the others.
     */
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
