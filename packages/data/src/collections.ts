// Changes to collections themselves (create, rename, recolour, cover, reorder, delete), each
// undoable through `history.undo` with the `undo` it returns. Membership changes (add and
// remove items) are in actions.ts, split into runs like every other item change.
import type {
  ActivityID,
  BatchID,
  Collection,
  CollectionID,
  CollectionsHideResult,
  CollectionsUpdateParams,
  HexColor,
  UndoTarget,
} from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";

export interface CollectionResult {
  collection: Collection;
  /** What takes it back; absent when nothing changed. */
  undo?: UndoTarget;
}

const wrote = (id: ActivityID | null | undefined): { undo?: UndoTarget } =>
  id ? { undo: { kind: "activity", id } } : {};

/** `batchId`: the action this begins, when items go into the new collection too. */
export async function createCollection(
  client: CoreClient,
  params: { name: string; color?: HexColor },
  batchId?: BatchID,
): Promise<CollectionResult> {
  const r = await client.call("collections.create", params, batchId ? { batchId } : {});
  return { collection: r.collection, ...wrote(r.activityId) };
}

export type CollectionPatch = Omit<CollectionsUpdateParams, "id" | "expectedRev">;

export async function updateCollection(
  client: CoreClient,
  id: CollectionID,
  patch: CollectionPatch,
): Promise<CollectionResult> {
  const r = await client.call("collections.update", { id, ...patch });
  return { collection: r.collection, ...wrote(r.activityId) };
}

/** Deletes a collection (and any inside it). Items are never deleted. */
export async function deleteCollection(
  client: CoreClient,
  id: CollectionID,
): Promise<{ deletedIds: CollectionID[]; undo?: UndoTarget }> {
  const r = await client.call("collections.delete", { id });
  return { deletedIds: r.deletedIds, ...wrote(r.activityId) };
}

/** Keeps a collection out of sight, with those inside it and every item no other one holds. */
export async function hideCollection(
  client: CoreClient,
  id: CollectionID,
): Promise<CollectionsHideResult & { undo?: UndoTarget }> {
  const r = await client.call("collections.hide", { id });
  return { ...r, ...wrote(r.activityId) };
}

/** Brings a hidden collection back to the place it had. */
export async function unhideCollection(
  client: CoreClient,
  id: CollectionID,
): Promise<CollectionResult> {
  const r = await client.call("collections.unhide", { id });
  return { collection: r.collection, ...wrote(r.activityId) };
}

/** The collections that share a parent with `c`, in the core's order (position). */
function siblingsOf(list: readonly Collection[], c: Collection): Collection[] {
  return list.filter((x) => (x.parentId ?? null) === (c.parentId ?? null));
}

const sameParent = (a: Collection, b: Collection) => (a.parentId ?? null) === (b.parentId ?? null);

/** One level of collections in a new order: what `collections.reorder` takes. */
export interface ReorderPlan {
  /** The level's parent; absent for the top level. */
  parentId?: CollectionID;
  /** Every collection of that level, in the new order. */
  ids: CollectionID[];
}

/**
 * What to send so `id` lands at `toIndex` in `list` (the order shown): every collection that
 * shares its parent, in the new order. Positions are per parent, so only siblings count. Null
 * when nothing would move.
 */
export function reorderPlan(
  list: readonly Collection[],
  id: CollectionID,
  toIndex: number,
): ReorderPlan | null {
  const moving = list.find((c) => c.id === id);
  if (!moving) return null;
  const rest = list.filter((c) => c.id !== id);
  const at = Math.max(0, Math.min(rest.length, toIndex));
  // The nearest sibling before the drop point; the moving one goes right after it.
  const before = [...rest.slice(0, at)].reverse().find((c) => sameParent(c, moving));
  const sibs = siblingsOf(list, moving);
  const below = before ? siblingsOf(rest, moving).indexOf(before) + 1 : 0;
  const order = moveCollection(sibs, id, below).map((c) => c.id);
  if (order.every((x, i) => x === sibs[i]?.id)) return null;
  return { ...(moving.parentId ? { parentId: moving.parentId } : {}), ids: order };
}

/** `list` with the plan's level at positions 1, 2, 3..., in the core's order. */
export function applyReorder(list: readonly Collection[], plan: ReorderPlan): Collection[] {
  const at = new Map(plan.ids.map((x, i) => [x, i + 1]));
  return coreOrder(
    list.map((c) => {
      const p = at.get(c.id);
      return p === undefined ? c : { ...c, position: p };
    }),
  );
}

/** Reorders one level as one change, so one undo puts the whole move back. */
export async function reorderCollections(
  client: CoreClient,
  plan: ReorderPlan,
): Promise<{ undo?: UndoTarget }> {
  const r = await client.call("collections.reorder", plan);
  return wrote(r.activityId);
}

/**
 * The core refused a reorder because the level is not what the plan was made from (another
 * client added, removed or moved one): nothing changed, and the list should be read again.
 */
export function isSiblingsChanged(error: unknown): boolean {
  return (
    error instanceof CoreError &&
    error.code === "CONFLICT" &&
    error.error.details?.reason === "siblings_changed"
  );
}

/**
 * Where in `list` (the order shown) to drop `id` so it moves `delta` places among its siblings
 * (the collections that share its parent), or null when it is already at that end. Keyboard and
 * menu moves step over a parent's children instead of landing among them.
 */
export function siblingIndex(
  list: readonly Collection[],
  id: CollectionID,
  delta: number,
): number | null {
  const moving = list.find((c) => c.id === id);
  if (!moving || delta === 0) return null;
  const sibs = siblingsOf(list, moving);
  const at = sibs.indexOf(moving);
  const to = Math.max(0, Math.min(sibs.length - 1, at + delta));
  const target = sibs[to];
  if (to === at || !target) return null;
  const rest = list.filter((c) => c.id !== id);
  const i = rest.indexOf(target);
  if (delta < 0) return i;
  // After the target and any collections inside it.
  let end = i + 1;
  while (end < rest.length && rest[end]?.parentId === target.id) end++;
  return end;
}

/** Where `id` stands among its siblings, and how many there are (for menu items). */
export function siblingPlace(
  list: readonly Collection[],
  id: CollectionID,
): { index: number; count: number } {
  const moving = list.find((c) => c.id === id);
  if (!moving) return { index: -1, count: 0 };
  const sibs = siblingsOf(list, moving);
  return { index: sibs.indexOf(moving), count: sibs.length };
}

/**
 * `list` in the core's order (`collections.list`): top-level collections by position, each
 * followed by the collections inside it. An optimistic change re-sorted this way shows exactly
 * what the core will, so a parent visibly takes its children along when it moves.
 */
export function coreOrder(list: readonly Collection[]): Collection[] {
  const byPos = (a: Collection, b: Collection) =>
    a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const ids = new Set(list.map((c) => c.id));
  const top = list.filter((c) => !c.parentId || !ids.has(c.parentId)).sort(byPos);
  const out: Collection[] = [];
  for (const t of top) {
    out.push(t);
    if (!t.parentId) out.push(...list.filter((c) => c.parentId === t.id).sort(byPos));
  }
  return out;
}

/** `id` and every collection inside it (collections nest one level). */
export function withChildren(list: readonly Collection[], id: CollectionID): Collection[] {
  return list.filter((c) => c.id === id || c.parentId === id);
}

/** `list` with `id` moved to `toIndex`, for an optimistic reorder. */
export function moveCollection(
  list: readonly Collection[],
  id: CollectionID,
  toIndex: number,
): Collection[] {
  const moving = list.find((c) => c.id === id);
  if (!moving) return [...list];
  const rest = list.filter((c) => c.id !== id);
  const at = Math.max(0, Math.min(rest.length, toIndex));
  return [...rest.slice(0, at), moving, ...rest.slice(at)];
}
