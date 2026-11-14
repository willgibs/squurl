// Changes to collections themselves (create, rename, recolour, cover, reorder, delete), each
// undoable through `history.undo` with the activities it returns. Membership changes (add and
// remove items) are in actions.ts, split into runs like every other item change.
import type {
  ActivityID,
  Collection,
  CollectionID,
  CollectionsUpdateParams,
  HexColor,
  Item,
  ItemID,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";

export interface CollectionResult {
  collection: Collection;
  /** Activities to pass to `undo`; empty when nothing changed. */
  activityIds: ActivityID[];
}

const ids = (id: ActivityID | null | undefined): ActivityID[] => (id ? [id] : []);

export async function createCollection(
  client: CoreClient,
  params: { name: string; color?: HexColor },
): Promise<CollectionResult> {
  const r = await client.call("collections.create", params);
  return { collection: r.collection, activityIds: ids(r.activityId) };
}

export type CollectionPatch = Omit<CollectionsUpdateParams, "id" | "expectedRev">;

export async function updateCollection(
  client: CoreClient,
  id: CollectionID,
  patch: CollectionPatch,
): Promise<CollectionResult> {
  const r = await client.call("collections.update", { id, ...patch });
  return { collection: r.collection, activityIds: ids(r.activityId) };
}

/** Deletes a collection (and any inside it). Items are never deleted. */
export async function deleteCollection(
  client: CoreClient,
  id: CollectionID,
): Promise<{ deletedIds: CollectionID[]; activityIds: ActivityID[] }> {
  const r = await client.call("collections.delete", { id });
  return { deletedIds: r.deletedIds, activityIds: [r.activityId] };
}

/** The collections that share a parent with `c`, in the core's order (position). */
function siblingsOf(list: readonly Collection[], c: Collection): Collection[] {
  return list.filter((x) => (x.parentId ?? null) === (c.parentId ?? null));
}

/**
 * Where to move collection `id` so it lands at `toIndex` in `list` (the order shown), as a
 * `position` between its new neighbours. Positions are per parent, so only neighbours with the
 * same parent count. Null when nothing would move.
 */
export function reorderPosition(
  list: readonly Collection[],
  id: CollectionID,
  toIndex: number,
): number | null {
  const from = list.findIndex((c) => c.id === id);
  const moving = list[from];
  if (!moving) return null;
  const rest = list.filter((c) => c.id !== id);
  const at = Math.max(0, Math.min(rest.length, toIndex));
  // The nearest siblings before and after the drop point.
  const before = [...rest.slice(0, at)].reverse().find((c) => sameParent(c, moving));
  const after = rest.slice(at).find((c) => sameParent(c, moving));
  const sibs = siblingsOf(list, moving);
  const now = sibs.indexOf(moving);
  const prev = sibs[now - 1];
  const next = sibs[now + 1];
  if ((before?.id ?? null) === (prev?.id ?? null) && (after?.id ?? null) === (next?.id ?? null)) {
    return null;
  }
  if (before && after) return (before.position + after.position) / 2;
  if (before) return before.position + 1;
  if (after) return after.position - 1;
  return null;
}

const sameParent = (a: Collection, b: Collection) => (a.parentId ?? null) === (b.parentId ?? null);

/** A position to send for one collection. */
export interface PositionChange {
  id: CollectionID;
  position: number;
}

/**
 * What to send so `id` lands at `toIndex` in `list`: one new position between the neighbours,
 * or, once repeated moves have halved that gap down to nothing (about 50 moves into the same
 * place), fresh whole positions for every sibling in the new order. Null when nothing moves.
 */
export function reorderPlan(
  list: readonly Collection[],
  id: CollectionID,
  toIndex: number,
): PositionChange[] | null {
  const position = reorderPosition(list, id, toIndex);
  if (position === null) return null;
  const moving = list.find((c) => c.id === id) as Collection;
  const rest = list.filter((c) => c.id !== id);
  const at = Math.max(0, Math.min(rest.length, toIndex));
  const before = [...rest.slice(0, at)].reverse().find((c) => sameParent(c, moving));
  const sibs = siblingsOf(rest, moving);
  const below = before ? sibs.indexOf(before) + 1 : 0;
  const prev = sibs[below - 1];
  const next = sibs[below];
  const squeezed =
    (prev !== undefined && !(position > prev.position)) ||
    (next !== undefined && !(position < next.position));
  if (!squeezed) return [{ id, position }];
  // Respace: the siblings in their new order, at 1, 2, 3…; only those that change are sent.
  const order = moveCollection(siblingsOf(list, moving), id, below);
  return order
    .map((c, i) => ({ id: c.id, position: i + 1, was: c.position }))
    .filter((c) => c.position !== c.was)
    .map(({ id: x, position: p }) => ({ id: x, position: p }));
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

/** Up to three items per collection for its cover: the chosen cover first, then the newest. */
export type Covers = ReadonlyMap<CollectionID, readonly Item[]>;

export const COVER_TILES = 3;

export async function loadCovers(
  client: CoreClient,
  collections: readonly Collection[],
): Promise<Map<CollectionID, Item[]>> {
  const wanted = new Map<CollectionID, ItemID[]>();
  await Promise.all(
    collections.map(async (c) => {
      const res = await client.call("items.query", {
        filter: { collectionId: c.id },
        sort: "newest",
        limit: COVER_TILES,
      });
      const list = res.rows.map((r) => r[0]);
      const cover = c.coverItemId;
      wanted.set(
        c.id,
        cover ? [cover, ...list.filter((id) => id !== cover)].slice(0, COVER_TILES) : list,
      );
    }),
  );
  const all = [...new Set([...wanted.values()].flat())];
  const records = new Map<ItemID, Item>();
  for (const part of chunk(all, LIMITS.getIds)) {
    const res = await client.call("items.get", { ids: part });
    for (const item of res.items) records.set(item.id, item);
  }
  const out = new Map<CollectionID, Item[]>();
  for (const [id, list] of wanted) {
    out.set(
      id,
      list.map((x) => records.get(x)).filter((x): x is Item => x !== undefined),
    );
  }
  return out;
}
