import { z } from "zod";
import { ApiError } from "./envelope.ts";
import { AddInput } from "./items.ts";
import {
  ActivityID,
  ClientID,
  CollectionID,
  HttpUrl,
  ItemID,
  SystemSlug,
  Timestamp,
} from "./primitives.ts";
import { named } from "./registry.ts";

/**
 * A position in the change feed. `epoch` names one unbroken history of the feed; it changes when
 * the feed restarts (a snapshot restore, a rebuilt library). A cursor from another epoch gets
 * CURSOR_EXPIRED: resync from scratch.
 */
export const SyncCursor = named(
  "SyncCursor",
  z.object({
    epoch: z.string().min(1).max(64),
    seq: z.int().nonnegative(),
  }),
  {
    description:
      "A change-feed position. A cursor from another epoch fails with CURSOR_EXPIRED; resync from scratch.",
  },
);

export const ChangeEntity = named(
  "ChangeEntity",
  z.enum([
    "item",
    "item_media",
    "item_tag",
    "item_color",
    "item_text",
    "collection",
    "collection_item",
    "tag",
    "board",
    "board_node",
    "external_ref",
    "client",
    "item_detail",
    "search",
    "item_description",
  ]),
);

export const ChangeOp = named("ChangeOp", z.enum(["upsert", "delete"]));

export const Change = named(
  "Change",
  z.object({
    seq: z.int().nonnegative(),
    entity: ChangeEntity,
    /** The record's key. Composite keys are joined with "/", such as "col_.../itm_...". */
    key: z.string().min(1).max(512),
    op: ChangeOp,
    clientId: ClientID,
    activityId: ActivityID,
    at: Timestamp,
  }),
  { description: "One changed record. Fetch the record itself (items.get and so on) to see it." },
);

export const SyncChangesParams = named(
  "SyncChangesParams",
  z.object({
    /** Leave out to start at the beginning of the feed. */
    cursor: SyncCursor.optional(),
    limit: z.int().min(1).max(10_000).optional(),
    /** Leave out the calling client's own changes, so it does not see its own echoes. */
    excludeOwn: z.boolean().optional(),
    /** Only changes to these entities. Leave out for every entity. */
    entities: z.array(ChangeEntity).max(14).optional(),
  }),
);

export const SyncChangesResult = named(
  "SyncChangesResult",
  z.object({
    /** Oldest first. */
    changes: z.array(Change),
    /** Pass back to continue. It moves past excluded changes too. */
    cursor: SyncCursor,
    hasMore: z.boolean(),
  }),
);

// sync.upsert --------------------------------------------------------------

export const UpsertRecord = named(
  "UpsertRecord",
  z.object({
    /** The record's id in the external system. */
    externalId: z.string().min(1).max(256),
    /**
     * Where the record lives in the external system: http or https only (HttpUrl), so it is safe
     * to render as a link. A system that only has app links leaves it out.
     */
    externalUrl: HttpUrl.optional(),
    /** Used to create the item; on later upserts only its details (title, note...) are compared. */
    input: AddInput,
    tags: z.array(z.string().min(1).max(100)).max(50).optional(),
  }),
);

export const SyncUpsertParams = named(
  "SyncUpsertParams",
  z.object({
    system: SystemSlug,
    records: z.array(UpsertRecord).min(1).max(200),
    /** New items are also added to this collection. */
    collectionId: CollectionID.optional(),
    /**
     * Overwrite items edited in Squurl since their last upsert instead of reporting conflict.
     * Needs the organize scope as well as add: without it the whole request fails with
     * SCOPE_DENIED (details.scope "organize") before anything is applied.
     */
    force: z.boolean().optional(),
  }),
  {
    description: "Idempotent by (system, externalId): sending the same record twice is unchanged.",
  },
);

export const UpsertOutcome = named(
  "UpsertOutcome",
  z.discriminatedUnion("status", [
    named(
      "UpsertCreated",
      z.object({ status: z.literal("created"), index: z.int().nonnegative(), id: ItemID }),
    ),
    named(
      "UpsertUpdated",
      z.object({ status: z.literal("updated"), index: z.int().nonnegative(), id: ItemID }),
    ),
    named(
      "UpsertUnchanged",
      z.object({ status: z.literal("unchanged"), index: z.int().nonnegative(), id: ItemID }),
    ),
    named(
      "UpsertConflict",
      z.object({
        status: z.literal("conflict"),
        index: z.int().nonnegative(),
        id: ItemID,
        /**
         * edited_locally: changed in Squurl since the last upsert, or already in the library
         * (same content) with other details before this record ever named it; force overwrites.
         * linked_elsewhere: the bytes belong to an item linked to another record.
         */
        reason: named("UpsertConflictReason", z.enum(["edited_locally", "linked_elsewhere"])),
      }),
    ),
    named(
      "UpsertFailed",
      z.object({ status: z.literal("failed"), index: z.int().nonnegative(), error: ApiError }),
    ),
  ]),
  { description: "One per record, in record order." },
);

export const SyncUpsertResult = named(
  "SyncUpsertResult",
  z.object({
    outcomes: z.array(UpsertOutcome),
    activityId: ActivityID.nullable(),
  }),
);
