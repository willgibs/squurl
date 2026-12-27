// Changes shown before the core has made them, and taken back if it refuses.
import type { ItemID } from "@squurl/api/types";
import { PartialChangeError } from "./actions.ts";
import type { CollectionsChange, LibraryStore } from "./library.ts";
import type { ItemQuery } from "./query.ts";

/**
 * Runs a change to collections with its effect shown at once: it stays shown once the core
 * confirms (until a fresh list includes it) and is taken back if the core refuses.
 */
export async function withOptimisticCollections<T>(
  store: LibraryStore | null,
  apply: CollectionsChange,
  change: () => Promise<T>,
): Promise<T> {
  const token = store?.changeCollections(apply) ?? 0;
  try {
    const result = await change();
    void store?.commitCollections(token);
    return result;
  } catch (error) {
    store?.rollbackCollections(token);
    throw error;
  }
}

/**
 * Runs a change that takes `ids` out of the current view (trash, restore, hide, unhide): they
 * leave the grid at once, come back if the core refuses, and stay gone once it confirms. When
 * only part of a split change went through, that part stays gone and the rest comes back.
 */
export async function withOptimisticRemoval<T>(
  query: ItemQuery | null,
  ids: readonly ItemID[],
  change: () => Promise<T>,
): Promise<T> {
  const token = query?.removeOptimistic(ids) ?? 0;
  try {
    const result = await change();
    query?.commit(token);
    return result;
  } catch (error) {
    if (error instanceof PartialChangeError) query?.commit(token, error.doneIds);
    else query?.rollback(token);
    throw error;
  }
}
