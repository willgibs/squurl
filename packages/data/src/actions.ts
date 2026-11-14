// Changes the shell makes to items, each undoable through `history.undo`. Large selections go in
// several calls within the contract's id limit; every call's activity is kept so one Undo
// reverses all of them. (A shared batchId would make them one activity, but the Mac bridge does
// not carry batch ids yet.)
import type { ActivityID, CollectionID, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";

export type StateChange = "trash" | "restore" | "hide" | "unhide";

export interface ActionResult {
  /** Items the core changed (others were already in that state, or are gone). */
  changed: number;
  /** Activities to pass to `undo`, in the order they happened. */
  activityIds: ActivityID[];
}

/** Moves items to the trash or back, or hides or shows them. */
export async function changeState(
  client: CoreClient,
  change: StateChange,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  const command = `items.${change}` as const;
  const result: ActionResult = { changed: 0, activityIds: [] };
  for (const part of chunk(ids, LIMITS.ids)) {
    const res = await client.call(command, { ids: part });
    result.changed += res.changed;
    if (res.activityId) result.activityIds.push(res.activityId);
  }
  return result;
}

export async function addToCollection(
  client: CoreClient,
  collectionId: CollectionID,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  const result: ActionResult = { changed: 0, activityIds: [] };
  for (const part of chunk(ids, LIMITS.ids)) {
    const res = await client.call("collections.addItems", { id: collectionId, itemIds: part });
    result.changed += res.added;
    if (res.activityId) result.activityIds.push(res.activityId);
  }
  return result;
}

/** Tags items by name; the tag is created when it does not exist. */
export async function addTag(
  client: CoreClient,
  name: string,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  const result: ActionResult = { changed: 0, activityIds: [] };
  for (const part of chunk(ids, LIMITS.ids)) {
    const res = await client.call("tags.add", { name, itemIds: part });
    result.changed += res.added;
    if (res.activityId) result.activityIds.push(res.activityId);
  }
  return result;
}

/** Undoes activities, newest first. */
export async function undo(client: CoreClient, activityIds: readonly ActivityID[]): Promise<void> {
  for (const id of [...activityIds].reverse()) {
    await client.call("history.undo", { target: { kind: "activity", id } });
  }
}
