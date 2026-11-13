// Push events from the core to connected clients. They carry positions and ids, not records:
// clients refetch what they show.
import { z } from "zod";
import { ActivityID, BatchID, ClientID, ItemID, Timestamp } from "./primitives.ts";
import { named } from "./registry.ts";
import { ChangeEntity, SyncCursor } from "./sync.ts";

export const JobState = named("JobState", z.enum(["queued", "running", "done", "failed"]));

export const Event = named(
  "Event",
  z.discriminatedUnion("event", [
    named(
      "ChangesEvent",
      z.object({
        event: z.literal("changes"),
        at: Timestamp,
        /** The feed now reaches this position; call sync.changes to read up to it. */
        cursor: SyncCursor,
        entities: z.array(ChangeEntity),
        /** Items touched, up to 1000; truncated is true when there were more. */
        itemIds: z.array(ItemID).max(1000),
        truncated: z.boolean(),
        clientId: ClientID,
        activityId: ActivityID,
      }),
    ),
    named(
      "JobProgressEvent",
      z.object({
        event: z.literal("job.progress"),
        at: Timestamp,
        jobId: z.int().nonnegative(),
        /** What the job does, such as thumbnails, import or ocr. */
        kind: z.string().min(1).max(64),
        state: JobState,
        done: z.int().nonnegative(),
        total: z.int().nonnegative(),
        message: z.string().max(500).optional(),
      }),
    ),
    named(
      "AgentActivityEvent",
      z.object({
        event: z.literal("agent.activity"),
        at: Timestamp,
        clientId: ClientID,
        clientName: z.string().max(120),
        command: z.string().max(64),
        summary: z.string().max(500).optional(),
        /** Set when the command changed the library. */
        activityId: ActivityID.optional(),
        batchId: BatchID.optional(),
      }),
    ),
  ]),
  {
    description:
      "changes: the change feed moved. job.progress: background work advanced. agent.activity: an agent ran a command.",
  },
);
