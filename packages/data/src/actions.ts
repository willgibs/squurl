// Changes the shell makes to items, each undoable through `history.undo`. Large selections go in
// several calls within the contract's id limit; every call's activity is kept so one Undo
// reverses all of them. (A shared batchId would make them one activity, but the Mac bridge does
// not carry batch ids yet.) When a later call fails, the earlier ones have still happened: the
// error says which ids changed and carries their activities, so they can be shown and undone.
import type { ActivityID, CollectionID, ItemID, TagID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";

export type StateChange = "trash" | "restore" | "hide" | "unhide";

export interface ActionResult {
  /** Items the core changed (others were already in that state, or are gone). */
  changed: number;
  /** Activities to pass to `undo`, in the order they happened. */
  activityIds: ActivityID[];
}

/** Some calls of a split change succeeded before one failed. */
export class PartialChangeError extends Error {
  constructor(
    /** Why the failing call failed. */
    readonly reason: unknown,
    /** What the calls that succeeded did. */
    readonly done: ActionResult,
    /** The ids sent in the calls that succeeded. */
    readonly doneIds: readonly ItemID[],
    /** Every id asked for. */
    readonly requested: number,
  ) {
    super(reason instanceof Error ? reason.message : String(reason));
    this.name = "PartialChangeError";
  }
}

/**
 * Runs `call` once per run of ids. Throws the first error as is when nothing changed yet, or as
 * a `PartialChangeError` when earlier runs went through.
 */
async function inRuns(
  ids: readonly ItemID[],
  call: (part: ItemID[]) => Promise<{ changed: number; activityId?: ActivityID | null }>,
): Promise<ActionResult> {
  const result: ActionResult = { changed: 0, activityIds: [] };
  const doneIds: ItemID[] = [];
  for (const part of chunk(ids, LIMITS.ids)) {
    let res: { changed: number; activityId?: ActivityID | null };
    try {
      res = await call(part);
    } catch (error) {
      if (doneIds.length === 0) throw error;
      throw new PartialChangeError(error, result, doneIds, ids.length);
    }
    result.changed += res.changed;
    if (res.activityId) result.activityIds.push(res.activityId);
    for (const id of part) doneIds.push(id);
  }
  return result;
}

/** Moves items to the trash or back, or hides or shows them. */
export function changeState(
  client: CoreClient,
  change: StateChange,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  const command = `items.${change}` as const;
  return inRuns(ids, (part) => client.call(command, { ids: part }));
}

/** What a deletion forever did. It cannot be undone, so it carries no activity to undo. */
export interface DeleteResult {
  /** How many items the core deleted forever. */
  deleted: number;
  /** The ids asked for, less those the core left alone because they are not in the trash. */
  deletedIds: ItemID[];
}

/** Deletes items in the trash forever: one call per run of ids (one call up to 5,000). */
export async function deleteForever(
  client: CoreClient,
  ids: readonly ItemID[],
): Promise<DeleteResult> {
  const kept = new Set<ItemID>();
  const done = await inRuns(ids, async (part) => {
    const res = await client.call("items.deleteForever", { ids: part });
    for (const id of res.notInTrash) kept.add(id);
    return { changed: res.deleted };
  });
  return { deleted: done.changed, deletedIds: ids.filter((id) => !kept.has(id)) };
}

/** Deletes everything in the trash forever, in one call. Returns how many items went. */
export async function emptyTrash(client: CoreClient): Promise<number> {
  return (await client.call("items.emptyTrash", {})).deleted;
}

export function addToCollection(
  client: CoreClient,
  collectionId: CollectionID,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  return inRuns(ids, async (part) => {
    const res = await client.call("collections.addItems", { id: collectionId, itemIds: part });
    return { changed: res.added, activityId: res.activityId };
  });
}

/** Takes items out of a collection; the items themselves stay in the library. */
export function removeFromCollection(
  client: CoreClient,
  collectionId: CollectionID,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  return inRuns(ids, async (part) => {
    const res = await client.call("collections.removeItems", { id: collectionId, itemIds: part });
    return { changed: res.removed, activityId: res.activityId };
  });
}

/** Tags items by name; the tag is created when it does not exist. */
export function addTag(
  client: CoreClient,
  name: string,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  return inRuns(ids, async (part) => {
    const res = await client.call("tags.add", { name, itemIds: part });
    return { changed: res.added, activityId: res.activityId };
  });
}

/** Takes a tag off items; the tag itself stays (with its other items). */
export function removeTag(
  client: CoreClient,
  id: TagID,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  return inRuns(ids, async (part) => {
    const res = await client.call("tags.remove", { id, itemIds: part });
    return { changed: res.removed, activityId: res.activityId };
  });
}

/** Takes away the picture a link carries of its page. The link stays. */
export async function removePicture(client: CoreClient, id: ItemID): Promise<ActionResult> {
  const { activityId } = await client.call("items.update", { id, picture: null });
  return { changed: activityId ? 1 : 0, activityIds: activityId ? [activityId] : [] };
}

/** Undoes activities, newest first. Undoing what it answers, the undos' own activities, is the redo. */
export async function undo(
  client: CoreClient,
  activityIds: readonly ActivityID[],
): Promise<ActivityID[]> {
  const undos: ActivityID[] = [];
  for (const id of [...activityIds].reverse()) {
    const r = await client.call("history.undo", { target: { kind: "activity", id } });
    undos.push(...r.activityIds);
  }
  return undos;
}
