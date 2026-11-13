import { z } from "zod";
import { named } from "./registry.ts";
import { CollectionId, HexColor, ItemId, TagId, Timestamp } from "./primitives.ts";

export const Collection = named(
  "Collection",
  z.object({
    id: CollectionId,
    name: z.string().min(1).max(200),
    parentId: CollectionId.optional(),
    itemCount: z.int().nonnegative(),
    rev: z.int().nonnegative(),
    updatedAt: Timestamp,
  }),
);

export const Tag = named(
  "Tag",
  z.object({ id: TagId, name: z.string().min(1).max(100), color: HexColor.optional(), rev: z.int().nonnegative() }),
);

export const CollectionsAddItemsParams = named(
  "CollectionsAddItemsParams",
  z.object({ collectionId: CollectionId, itemIds: z.array(ItemId).min(1).max(5000) }),
);

export const CollectionsAddItemsResult = named(
  "CollectionsAddItemsResult",
  z.object({ added: z.int().nonnegative(), alreadyPresent: z.int().nonnegative(), rev: z.int().nonnegative() }),
);
