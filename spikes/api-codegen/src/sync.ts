import { z } from "zod";
import { named } from "./registry.ts";
import { CanvasId, ClientId, CollectionId, Cursor, ItemId, TagId, Timestamp } from "./primitives.ts";
import { Item } from "./items.ts";
import { Collection, Tag } from "./collections.ts";

export const SyncEntity = named("SyncEntity", z.enum(["item", "collection", "tag", "canvas"]));

const changeCommon = {
  seq: z.int().nonnegative(),
  at: Timestamp,
  by: ClientId.optional(),
};

export const ChangeRecord = named(
  "ChangeRecord",
  z.discriminatedUnion("type", [
    named("ItemUpsertedChange", z.object({ type: z.literal("item.upserted"), item: Item, ...changeCommon })),
    named("ItemDeletedChange", z.object({ type: z.literal("item.deleted"), id: ItemId, ...changeCommon })),
    named(
      "CollectionUpsertedChange",
      z.object({ type: z.literal("collection.upserted"), collection: Collection, ...changeCommon }),
    ),
    named("CollectionDeletedChange", z.object({ type: z.literal("collection.deleted"), id: CollectionId, ...changeCommon })),
    named("TagUpsertedChange", z.object({ type: z.literal("tag.upserted"), tag: Tag, ...changeCommon })),
    named("TagDeletedChange", z.object({ type: z.literal("tag.deleted"), id: TagId, ...changeCommon })),
    named(
      "CanvasChangedChange",
      z.object({ type: z.literal("canvas.changed"), canvasId: CanvasId, rev: z.int().nonnegative(), ...changeCommon }),
    ),
  ]),
);

export const SyncChangesParams = named(
  "SyncChangesParams",
  z.object({
    cursor: Cursor.optional(),
    limit: z.int().min(1).max(1000).optional(),
    /** Hide changes made by the calling client, so an agent does not see its own echoes. */
    excludeOwn: z.boolean().optional(),
    entities: z.array(SyncEntity).optional(),
  }),
);

export const SyncChangesResult = named(
  "SyncChangesResult",
  z.object({ changes: z.array(ChangeRecord), cursor: Cursor, hasMore: z.boolean() }),
);
