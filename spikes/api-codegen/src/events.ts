// Push events from the core to connected clients. Only ids and revisions travel; clients refetch.
import { z } from "zod";
import { named } from "./registry.ts";
import { CanvasId, ClientId, CollectionId, ItemId, QueryId } from "./primitives.ts";

export const Event = named(
  "Event",
  z.discriminatedUnion("type", [
    named("ItemsAddedEvent", z.object({ type: z.literal("items.added"), ids: z.array(ItemId), by: ClientId.optional() })),
    named("ItemsChangedEvent", z.object({ type: z.literal("items.changed"), ids: z.array(ItemId) })),
    named("ItemsTrashedEvent", z.object({ type: z.literal("items.trashed"), ids: z.array(ItemId) })),
    named(
      "CollectionChangedEvent",
      z.object({ type: z.literal("collection.changed"), id: CollectionId, rev: z.int().nonnegative() }),
    ),
    named(
      "CanvasChangedEvent",
      z.object({ type: z.literal("canvas.changed"), canvasId: CanvasId, rev: z.int().nonnegative(), by: ClientId.optional() }),
    ),
    named("QueryInvalidatedEvent", z.object({ type: z.literal("query.invalidated"), queryId: QueryId })),
    named(
      "AgentActivityEvent",
      z.object({
        type: z.literal("agent.activity"),
        clientId: ClientId,
        command: z.string(),
        summary: z.string().max(500),
      }),
    ),
  ]),
);
