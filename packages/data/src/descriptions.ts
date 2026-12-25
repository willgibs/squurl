import type { ActivityID } from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import { type ActionResult, PartialChangeError } from "./actions.ts";
import { undoOf } from "./undo.ts";

/** Takes away every description agents wrote, a part at a time; one Undo brings all of them back. */
export async function removeDescriptions(client: CoreClient): Promise<ActionResult> {
  const batchId = newBatchId();
  const activityIds: ActivityID[] = [];
  let changed = 0;
  const done = () => ({ changed, activityIds, ...undoOf(batchId, activityIds) });
  for (;;) {
    try {
      const r = await client.call("descriptions.removeAll", {}, { batchId });
      changed += r.removed;
      if (r.activityId) activityIds.push(r.activityId);
      if (r.left === 0 || r.removed === 0) return done();
    } catch (reason) {
      if (changed === 0) throw reason;
      throw new PartialChangeError(reason, done(), [], 0);
    }
  }
}
