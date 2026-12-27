// What takes a change back, and what an undo wrote: apart from the changes themselves (actions.ts), which come
// after the first screen.
import type { ActivityID, BatchID, UndoTarget } from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";

/** The one Undo of an action whose calls carried `batchId`; none when they wrote nothing. */
export const undoOf = (
  batchId: BatchID,
  activityIds: readonly ActivityID[],
): { undo?: UndoTarget } =>
  activityIds.length > 0 ? { undo: { kind: "batch", id: batchId } } : {};

/**
 * Undoes an activity or a batch in one call: all of it, or nothing. Answers what does it again (the
 * undo's own batch, to undo in turn), or null when there was nothing left to change. `batchId`: the
 * one that several undos of a single press share.
 */
export async function undo(
  client: CoreClient,
  target: UndoTarget,
  batchId = newBatchId(),
): Promise<UndoTarget | null> {
  const { activityIds } = await client.call("history.undo", { target }, { batchId });
  return undoOf(batchId, activityIds).undo ?? null;
}
