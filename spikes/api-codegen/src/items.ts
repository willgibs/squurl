import { z } from "zod";
import { named } from "./registry.ts";
import { ApiError } from "./envelope.ts";
import {
  ClientId,
  CollectionId,
  Cursor,
  ExternalRef,
  HexColor,
  ItemId,
  QueryId,
  SystemSlug,
  TagId,
  Timestamp,
} from "./primitives.ts";

export const ItemKind = named("ItemKind", z.enum(["image", "video", "gif", "link", "text", "pdf"]));

export const Provenance = named(
  "Provenance",
  z.object({
    by: named("ProvenanceSource", z.enum(["user", "agent", "extension", "phone", "import"])),
    clientId: ClientId.optional(),
    clientName: z.string().max(120).optional(),
  }),
);

export const Item = named(
  "Item",
  z.object({
    id: ItemId,
    kind: ItemKind,
    title: z.string().max(500).optional(),
    note: z.string().max(20000).optional(),
    sourceUrl: z.url().optional(),
    width: z.int().nonnegative(),
    height: z.int().nonnegative(),
    durationMs: z.int().nonnegative().optional(),
    mime: z.string().min(3).max(127),
    byteSize: z.int().nonnegative(),
    addedAt: Timestamp,
    updatedAt: Timestamp,
    rev: z.int().nonnegative(),
    inInbox: z.boolean(),
    /** Set while the item is in the trash. */
    trashedAt: Timestamp.optional(),
    collectionIds: z.array(CollectionId),
    tagIds: z.array(TagId),
    palette: z.array(HexColor).max(8).optional(),
    externalRefs: z.array(ExternalRef),
    provenance: Provenance,
    /** Free-form string metadata from importers. */
    attributes: z.record(z.string(), z.string()).optional(),
  }),
);

// items.query --------------------------------------------------------------

export const ItemSort = named(
  "ItemSort",
  z.enum(["added_desc", "added_asc", "updated_desc", "title_asc", "relevance", "random"]),
);

export const ColorFilter = named(
  "ColorFilter",
  z.object({ hex: HexColor, tolerance: z.int().min(0).max(100).optional() }),
);

export const ItemFilter = named(
  "ItemFilter",
  z.object({
    text: z.string().max(500).optional(),
    kinds: z.array(ItemKind).optional(),
    collectionIds: z.array(CollectionId).optional(),
    tagIds: z.array(TagId).optional(),
    tagMode: named("TagMatchMode", z.enum(["any", "all"])).optional(),
    colors: z.array(ColorFilter).max(4).optional(),
    addedAfter: Timestamp.optional(),
    addedBefore: Timestamp.optional(),
    sourceSystem: SystemSlug.optional(),
    inInbox: z.boolean().optional(),
    trashed: z.boolean().optional(),
    /** Any of these sub-filters may match. Recursive: exercises z.lazy-style recursion through a named type. */
    get anyOf() {
      return z.array(ItemFilter).max(8).optional();
    },
  }),
);

export const ItemsQueryParams = named(
  "ItemsQueryParams",
  z.object({
    filter: ItemFilter.optional(),
    sort: ItemSort.optional(),
    pageSize: z.int().min(1).max(5000).optional(),
    cursor: Cursor.optional(),
  }),
);

/** Compact layout row on the wire: [id, width, height]. A tuple keeps 50k rows small. */
export const LayoutRow = named("LayoutRow", z.tuple([ItemId, z.int().nonnegative(), z.int().nonnegative()]), {
  "x-fields": ["id", "width", "height"],
});

export const ItemsQueryResult = named(
  "ItemsQueryResult",
  z.object({
    queryId: QueryId,
    total: z.int().nonnegative(),
    rows: z.array(LayoutRow),
    /** null when there are no more rows. Present-but-null is deliberate: it is always sent. */
    nextCursor: Cursor.nullable(),
  }),
);

// items.get ----------------------------------------------------------------

export const ItemsGetParams = named(
  "ItemsGetParams",
  z.object({ ids: z.array(ItemId).min(1).max(500) }),
);

export const ItemsGetResult = named(
  "ItemsGetResult",
  z.object({ items: z.array(Item), missing: z.array(ItemId) }),
);

// items.add ----------------------------------------------------------------

const addCommon = {
  title: z.string().max(500).optional(),
  externalRef: ExternalRef.optional(),
};

export const AddInput = named(
  "AddInput",
  z.discriminatedUnion("kind", [
    named("AddUrlInput", z.object({ kind: z.literal("url"), url: z.url(), ...addCommon })),
    named("AddFileInput", z.object({ kind: z.literal("file"), path: z.string().min(1).max(4096), ...addCommon })),
    named(
      "AddDataInput",
      z.object({
        kind: z.literal("data"),
        mime: z.string().min(3).max(127),
        base64: z.base64(),
        filename: z.string().max(255).optional(),
        ...addCommon,
      }),
    ),
    named("AddTextInput", z.object({ kind: z.literal("text"), text: z.string().min(1).max(100000), ...addCommon })),
  ]),
);

export const ItemsAddParams = named(
  "ItemsAddParams",
  z.object({
    inputs: z.array(AddInput).min(1).max(200),
    collectionId: CollectionId.optional(),
    tagIds: z.array(TagId).optional(),
    toInbox: z.boolean().optional(),
  }),
);

export const AddOutcome = named(
  "AddOutcome",
  z.discriminatedUnion("status", [
    named("AddCreated", z.object({ status: z.literal("created"), index: z.int().nonnegative(), id: ItemId })),
    named("AddUpdated", z.object({ status: z.literal("updated"), index: z.int().nonnegative(), id: ItemId })),
    named("AddUnchanged", z.object({ status: z.literal("unchanged"), index: z.int().nonnegative(), id: ItemId })),
    named(
      "AddConflict",
      z.object({ status: z.literal("conflict"), index: z.int().nonnegative(), id: ItemId, reason: z.string() }),
    ),
    named("AddFailed", z.object({ status: z.literal("failed"), index: z.int().nonnegative(), error: ApiError })),
  ]),
);

export const ItemsAddResult = named("ItemsAddResult", z.object({ outcomes: z.array(AddOutcome) }));

// items.trash --------------------------------------------------------------

export const ItemsTrashParams = named("ItemsTrashParams", z.object({ ids: z.array(ItemId).min(1).max(5000) }));

export const ItemsTrashResult = named(
  "ItemsTrashResult",
  z.object({ trashed: z.int().nonnegative(), alreadyTrashed: z.array(ItemId), missing: z.array(ItemId) }),
);
