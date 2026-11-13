import { z } from "zod";
import { ActivityID, BatchID, ClientID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";

export const Activity = named(
  "Activity",
  z.object({
    id: ActivityID,
    batchId: BatchID,
    clientId: ClientID,
    clientName: z.string().max(120).optional(),
    /** The command that made the change, such as items.trash or history.undo. */
    command: z.string().max(64),
    summary: z.string().max(500).optional(),
    at: Timestamp,
    /** Set when this activity is an undo. */
    undoes: ActivityID.optional(),
    /** Set while this activity is undone. */
    undoneBy: ActivityID.optional(),
  }),
);

export const HistoryListParams = named(
  "HistoryListParams",
  z.object({
    batchId: BatchID.optional(),
    clientId: ClientID.optional(),
    /** Only activities older than this one (for paging). */
    before: ActivityID.optional(),
    limit: z.int().min(1).max(500).optional(),
  }),
);

export const HistoryListResult = named(
  "HistoryListResult",
  z.object({
    /** Newest first. */
    activities: z.array(Activity),
    hasMore: z.boolean(),
  }),
);

export const UndoTarget = named(
  "UndoTarget",
  z.discriminatedUnion("kind", [
    named("UndoActivity", z.object({ kind: z.literal("activity"), id: ActivityID })),
    named("UndoBatch", z.object({ kind: z.literal("batch"), id: BatchID })),
  ]),
  { description: "One activity, or every not-yet-undone activity in a batch (newest first)." },
);

export const HistoryUndoParams = named(
  "HistoryUndoParams",
  z.object({
    target: UndoTarget,
    /**
     * Also remove what other clients added later on top of the undone change (an agent's tags on
     * an item whose add is undone); that cascade is itself undoable. Without it the core fails
     * with CONFLICT (details.reason "depends_on_later"). Records edited since the change always
     * fail with CONFLICT "changed_since", force or not: undo never overwrites later edits.
     */
    force: z.boolean().optional(),
  }),
);

export const HistoryUndoResult = named(
  "HistoryUndoResult",
  z.object({
    /** The activities that were undone. */
    undone: z.array(ActivityID),
    /** The new activities recording the undo; undoing them redoes the change. */
    activityIds: z.array(ActivityID),
  }),
);
