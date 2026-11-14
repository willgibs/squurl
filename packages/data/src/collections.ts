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
