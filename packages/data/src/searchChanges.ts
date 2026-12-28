// What is done with a kept search: it is kept, changed, moved, deleted, and gives what it asks for to
// the items dropped on it. Each is undoable through `history.undo`.

import type {
  ActivityID,
  ItemID,
  KeptSearch,
  SearchCondition,
  SearchID,
  UndoTarget,
} from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import { type ActionResult, addTag, addToCollection, PartialChangeError } from "./actions.ts";
import { type Condition, RANGES } from "./conditions.ts";
import type { Asked, Given } from "./searches.ts";
import { undoOf } from "./undo.ts";

/** Chips as the contract keeps them; null with a chip of what an app did, which is not kept. */
export function conditionsToKeep(list: readonly Condition[]): SearchCondition[] | null {
  const out: SearchCondition[] = [];
  for (const c of list) {
    if (c.type === "batch" || c.type === "change" || c.type === "picture") return null;
    if (c.type !== "added") out.push(c);
    else if ("range" in c) out.push({ type: "added", range: RANGES[c.range] });
    else out.push({ ...c, type: "dates" });
  }
  return out;
}

/** The title of the picture a kept search is for the like of, as the core has it now. */
export const likeTitleOf = (kept: KeptSearch): string | undefined =>
  kept.conditions.flatMap((c) => (c.type === "like" && c.name ? [c.name] : []))[0];

export interface SearchChanged {
  search: KeptSearch;
  /** What takes it back; absent when nothing changed. */
  undo?: UndoTarget;
}

const wrote = (id: ActivityID | null): { undo?: UndoTarget } =>
  id ? { undo: { kind: "activity", id } } : {};

/** The part of a kept search's parameters that says what it asks for. */
function asks(search: Asked) {
  const conditions = conditionsToKeep(search.conditions);
  if (!conditions) throw new Error("a session of an app is not kept as a search");
  return { words: search.words.trim().slice(0, 500), conditions };
}

export async function keepSearch(
  client: CoreClient,
  name: string,
  search: Asked,
): Promise<SearchChanged> {
  const { words, conditions } = asks(search);
  const r = await client.call("searches.create", {
    name,
    conditions,
    ...(words ? { words } : {}),
    ...(search.sort ? { sort: search.sort } : {}),
  });
  return { search: r.search, ...wrote(r.activityId) };
}

/** Sets what a kept search asks for, its name, or both. */
export async function changeSearch(
  client: CoreClient,
  id: SearchID,
  change: { name?: string; asks?: Asked },
): Promise<SearchChanged> {
  const next = change.asks && asks(change.asks);
  const r = await client.call("searches.update", {
    id,
    ...(change.name ? { name: change.name } : {}),
    ...(next
      ? {
          words: next.words || null,
          conditions: next.conditions,
          sort: change.asks?.sort ?? null,
        }
      : {}),
  });
  return { search: r.search, ...wrote(r.activityId) };
}

export async function deleteSearch(
  client: CoreClient,
  id: SearchID,
): Promise<{ undo?: UndoTarget }> {
  return wrote((await client.call("searches.delete", { id })).activityId);
}

export async function reorderSearches(
  client: CoreClient,
  ids: readonly SearchID[],
): Promise<{ undo?: UndoTarget }> {
  return wrote((await client.call("searches.reorder", { ids: [...ids] })).activityId);
}

const NOTHING: ActionResult = { changed: 0, activityIds: [] };

/**
 * Puts items into collections and gives them tags, all as one action with one Undo. When a later
 * part fails, the error carries the Undo of what was done, and says of no item that it was finished.
 */
export async function give(
  client: CoreClient,
  to: Given,
  ids: readonly ItemID[],
): Promise<ActionResult> {
  const batchId = newBatchId();
  const done: ActionResult = { changed: 0, activityIds: [] };
  const parts = [
    ...to.collections.map((id) => () => addToCollection(client, id, ids, batchId)),
    ...to.tags.map((tag) => () => addTag(client, tag.name, ids, batchId)),
  ];
  for (const part of parts) {
    let failed: PartialChangeError | null = null;
    const did = await part().catch((error: unknown) => {
      const some = error instanceof PartialChangeError;
      failed = some ? error : new PartialChangeError(error, NOTHING, [], ids.length);
      return failed.done;
    });
    // Each part may reach items that another did not.
    done.changed = Math.max(done.changed, did.changed);
    done.activityIds.push(...did.activityIds);
    Object.assign(done, undoOf(batchId, done.activityIds));
    if (failed) {
      const { reason } = failed as PartialChangeError;
      throw done.activityIds.length > 0
        ? new PartialChangeError(reason, done, [], ids.length)
        : reason;
    }
  }
  return done;
}
