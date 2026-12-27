// What an action does to some saves, and what it says.
import type { ItemID, TagID, UndoTarget } from "@squurl/api/types";
import {
  addTag,
  addToCollection,
  changeState,
  PartialChangeError,
  removeFromCollection,
  removePicture,
  removeTag,
  updateCollection,
  withOptimisticRemoval,
} from "@squurl/data";
import { tagName } from "./labels.ts";
import { errorText, plural, refusalText } from "./messages.ts";
import type { BarAction } from "./SelectionBar.tsx";
import type { ItemActOptions } from "./useItemActions.ts";

/** True once the core has made the change, false when it was refused, which has been said. */
export async function actOn(
  { client, items, toast }: ItemActOptions,
  action: BarAction,
  ids: ItemID[],
): Promise<boolean> {
  const leaving = (run: () => Promise<{ undo?: UndoTarget }>) =>
    withOptimisticRemoval(items, ids, run);
  try {
    let r: { undo?: UndoTarget };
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
        else toast(done(action, added.changed), added.undo);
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
    toast(done(action, ids.length), r.undo);
    return true;
  } catch (e) {
    if (e instanceof PartialChangeError) {
      // Part of a large selection went through: say how much, and offer to undo that part.
      const rest = plural(e.requested - e.doneIds.length, "item");
      toast(
        `${done(action, e.doneIds.length)}. ${rest} could not be changed: ${errorText(e)}`,
        e.done.undo,
      );
    } else toast(`Could not change ${plural(ids.length, "item")}: ${errorText(e)}`);
    return false;
  }
}

/** Takes a tag off one save. */
export async function untag(
  { client, toast }: Pick<ItemActOptions, "client" | "toast">,
  tag: { id: TagID; name: string },
  id: ItemID,
): Promise<boolean> {
  try {
    const r = await removeTag(client, tag.id, [id]);
    toast(`Removed the tag “${tagName(tag)}”`, r.activityIds);
    return true;
  } catch (e) {
    toast(`Could not remove the tag “${tagName(tag)}”: ${errorText(e)}`);
    return false;
  }
}

/** Takes saves that lie on a board out of the Trash. */
export async function restoreItems(
  { client, toast }: Pick<ItemActOptions, "client" | "toast">,
  ids: readonly ItemID[],
): Promise<void> {
  try {
    const r = await changeState(client, "restore", ids);
    toast(`Restored ${plural(r.changed, "item")}`, r.activityIds);
  } catch (e) {
    toast(`Could not restore ${plural(ids.length, "item")}: ${refusalText(e)}`);
  }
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
