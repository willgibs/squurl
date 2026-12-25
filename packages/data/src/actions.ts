// Changes the shell makes to items, each undoable through `history.undo`. A person's action may take
// several calls (a selection beyond the contract's id limit, a new collection and what goes into
// it). Whoever starts it makes one batch for it, and every call carries that, so the core undoes the
// action in one call: all of it, or nothing. When a later call fails, the earlier ones have still
// happened: the error says which ids changed and carries their Undo.
import type {
  ActivityID,
  BatchID,
  CollectionID,
  ItemID,
  TagID,
  UndoTarget,
} from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";

export type StateChange = "trash" | "restore" | "hide" | "unhide";

export interface ActionResult {
  /** Items the core changed (others were already in that state, or are gone). */
  changed: number;
  /** The activities it wrote, in the order they happened. */
  activityIds: ActivityID[];
  /** What takes all of it back in one call; absent when nothing changed. */
  undo?: UndoTarget;
}

/** The one Undo of an action whose calls carried `batchId`; none when they wrote nothing. */
export const undoOf = (
  batchId: BatchID,
  activityIds: readonly ActivityID[],
): { undo?: UndoTarget } =>
  activityIds.length > 0 ? { undo: { kind: "batch", id: batchId } } : {};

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
 * Runs `call` once per run of ids, all in one batch. Throws the first error as is when nothing
 * changed yet, or as a `PartialChangeError` when earlier runs went through.
 */
async function inRuns(
  ids: readonly ItemID[],
  call: (
    part: ItemID[],
    options: { batchId: BatchID },
  ) => Promise<{ changed: number; activityId?: ActivityID | null }>,
  batchId = newBatchId(),
): Promise<ActionResult> {
  const result: ActionResult = { changed: 0, activityIds: [] };
  const doneIds: ItemID[] = [];
  for (const part of chunk(ids, LIMITS.ids)) {
    let res: { changed: number; activityId?: ActivityID | null };
    try {
      res = await call(part, { batchId });
    } catch (error) {
      if (doneIds.length === 0) throw error;
      throw new PartialChangeError(error, result, doneIds, ids.length);
    }
    result.changed += res.changed;
    if (res.activityId) result.activityIds.push(res.activityId);
    Object.assign(result, undoOf(batchId, result.activityIds));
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
  return inRuns(ids, (part, options) => client.call(command, { ids: part }, options));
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

/** `batchId`: the action this is a part of, when there is more to it. */
export function addToCollection(
  client: CoreClient,
  collectionId: CollectionID,
  ids: readonly ItemID[],
  batchId?: BatchID,
): Promise<ActionResult> {
  return inRuns(
    ids,
    async (part, options) => {
      const params = { id: collectionId, itemIds: part };
      const res = await client.call("collections.addItems", params, options);
      return { changed: res.added, activityId: res.activityId };
    },
    batchId,
  );
}

/** Takes items out of a collection; the items themselves stay in the library. */
export function removeFromCollection(
  client: CoreClient,
  collectionId: CollectionID,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  return inRuns(ids, async (part, options) => {
    const params = { id: collectionId, itemIds: part };
    const res = await client.call("collections.removeItems", params, options);
    return { changed: res.removed, activityId: res.activityId };
  });
}

/**
 * Tags items by name; the tag is created when it does not exist. `batchId`: the action this is a
 * part of, when there is more to it.
 */
export function addTag(
  client: CoreClient,
  name: string,
  ids: readonly ItemID[],
  batchId?: BatchID,
): Promise<ActionResult> {
  return inRuns(
    ids,
    async (part, options) => {
      const res = await client.call("tags.add", { name, itemIds: part }, options);
      return { changed: res.added, activityId: res.activityId };
    },
    batchId,
  );
}

/** Takes a tag off items; the tag itself stays (with its other items). */
export function removeTag(
  client: CoreClient,
  id: TagID,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  return inRuns(ids, async (part, options) => {
    const res = await client.call("tags.remove", { id, itemIds: part }, options);
    return { changed: res.removed, activityId: res.activityId };
  });
}

/** Takes away the picture a link carries of its page. The link stays. */
export function removePicture(client: CoreClient, id: ItemID): Promise<ActionResult> {
  return inRuns([id], async (_, options) => {
    const { activityId } = await client.call("items.update", { id, picture: null }, options);
    return { changed: activityId ? 1 : 0, activityId: activityId ?? null };
  });
}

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
