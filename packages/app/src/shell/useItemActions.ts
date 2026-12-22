import type { ActivityID, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  addTag,
  addToCollection,
  changeState,
  type ItemQuery,
  PartialChangeError,
  removeFromCollection,
  removePicture,
  updateCollection,
  withOptimisticRemoval,
} from "@squurl/data";
import { useCallback } from "react";
import { tagName } from "./labels.ts";
import { errorText, plural } from "./messages.ts";
import type { BarAction } from "./SelectionBar.tsx";
import type { Toast } from "./useUndoLog.ts";

/**
 * Runs an action on some saves and says so in a toast with its Undo. Resolves true once the core
 * has made the change, false when it was refused (the toast says why).
 */
export type Act = (action: BarAction, ids: ItemID[]) => Promise<boolean>;

export function useItemActions(o: {
  client: CoreClient;
  /** The view's live query: what leaves the view leaves it at once. */
  items: ItemQuery | null;
  toast: Toast;
}): Act {
  const { client, items, toast } = o;
  return useCallback(
    async (action, ids) => {
      if (ids.length === 0) return false;
      const leaving = (run: () => Promise<{ activityIds: ActivityID[] }>) =>
        withOptimisticRemoval(items, ids, run);
      try {
        let r: { activityIds: ActivityID[] };
        switch (action.kind) {
          case "trash":
          case "restore":
          case "hide":
          case "unhide":
            r = await leaving(() => changeState(client, action.kind, ids));
            break;
          case "collection": {
            const added = await addToCollection(client, action.id, ids);
            // Dropping saves on the collection they are already in changes nothing: say so,
            // rather than claim they were added (and offer no Undo for a change not made).
            if (added.changed === 0)
              toast(
                ids.length === 1
                  ? `Already in ${action.name}`
                  : `${plural(ids.length, "item")} are already in ${action.name}`,
              );
            else toast(done(action, added.changed), added.activityIds);
            return true;
          }
          case "uncollect":
            r = await leaving(() => removeFromCollection(client, action.id, ids));
            break;
          case "cover":
            r = await updateCollection(client, action.id, { coverItemId: ids[0] ?? null });
            break;
          case "removePicture":
            r = await removePicture(client, ids[0] as ItemID);
            break;
          case "tag":
            r = await addTag(client, action.name, ids);
            break;
        }
        toast(done(action, ids.length), r.activityIds);
        return true;
      } catch (e) {
        if (e instanceof PartialChangeError) {
          // Part of a large selection went through: say how much, and offer to undo that part.
          const rest = plural(e.requested - e.doneIds.length, "item");
          toast(
            `${done(action, e.doneIds.length)}. ${rest} could not be changed: ${errorText(e)}`,
            e.done.activityIds,
          );
        } else toast(`Could not change ${plural(ids.length, "item")}: ${errorText(e)}`);
        return false;
      }
    },
    [client, items, toast],
  );
}

/** What an action did to `count` saves. */
function done(action: BarAction, count: number): string {
  const n = plural(count, "item");
  switch (action.kind) {
    case "trash":
      return `Moved ${n} to Trash`;
    case "restore":
      return `Restored ${n}`;
    case "hide":
      return `Hid ${n}`;
    case "unhide":
      return `Unhid ${n}`;
    case "collection":
      return `Added ${n} to ${action.name}`;
    case "uncollect":
      return `Removed ${n} from ${action.name}`;
    case "cover":
      return `Set the cover of ${action.name}`;
    case "removePicture":
      return "Removed the picture";
    case "tag":
      return `Tagged ${n} “${tagName(action)}”`;
  }
}
