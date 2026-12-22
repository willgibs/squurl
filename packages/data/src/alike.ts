// What the two one-at-a-time places, Sort and Rediscover, both ask of the core: which pictures are
// nearest to one, and the records of a few items. The rules that judge the answers are pure and
// stand apart (offers.ts, chain.ts); the stores that ask one step ahead are sorting.ts and
// rediscover.ts.
import type { Item, ItemFilter, ItemID, ItemKind } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";

/** The kinds that are pictures: what both places compare by look, and show first. */
export const PICTURE_KINDS: readonly ItemKind[] = ["image", "gif", "video"];
/** The kinds that are an address: judged by their site, never by a preview picture's look. */
export const LINK_KINDS: readonly ItemKind[] = ["url", "post"];
/** Everything Rediscover may show between pictures: at most one in a set. */
export const WORD_KINDS: readonly ItemKind[] = ["note", "url", "post", "file"];

/**
 * The farthest apart (`items.similar`'s distance) two pictures may be and still be called alike in
 * words: "like the last one", "Similar items are in". On the sample pictures a sixth of all pairs
 * are within it, and all but 4 of 177 have one that near. Run scripts/choosing.ts for another set.
 */
export const ALIKE_WITHIN = 0.4;

/** A picture and how far it looks from another: 0 the same, up to 2. */
export interface Near {
  id: ItemID;
  distance: number;
}

/** What the core says of a picture's look now. */
export type Look =
  | { state: "ready"; near: readonly Near[] }
  /** Its picture has not been read yet; an `analysis.ready` event says when. */
  | { state: "unread" }
  /** No picture to compare, or the item is gone. */
  | { state: "none" };

/** The nearest to one picture among the items the filter admits, nearest first. */
export async function lookOf(
  client: CoreClient,
  id: ItemID,
  filter: ItemFilter,
  limit: number,
): Promise<Look> {
  try {
    const res = await client.call("items.similar", { id, filter, limit });
    if (res.state === "none") return { state: "none" };
    // Pending with rows: only some other picture is unread, and these rows are true now.
    if (res.state === "pending" && res.rows.length === 0) {
      const own = (await recordsOf(client, [id])).get(id);
      if (own?.analysis === "pending") return { state: "unread" };
    }
    return {
      state: "ready",
      near: res.rows.map((r, i) => ({ id: r[0], distance: res.distances[i] ?? 2 })),
    };
  } catch (error) {
    if (error instanceof CoreError && error.code === "NOT_FOUND") return { state: "none" };
    throw error;
  }
}

/** Full records by id; an id that is gone is left out. */
export async function recordsOf(
  client: CoreClient,
  ids: readonly ItemID[],
): Promise<Map<ItemID, Item>> {
  const out = new Map<ItemID, Item>();
  const parts = chunk(ids, LIMITS.getIds);
  for (const res of await Promise.all(parts.map((p) => client.call("items.get", { ids: p })))) {
    for (const item of res.items) out.set(item.id, item);
  }
  return out;
}

/** Where a save is now. Being in the Inbox is being in none of the other places. */
export type Place = "inbox" | "filed" | "trashed" | "hidden" | "deleted";

export function placeOf(item: Item | undefined): Place {
  if (!item) return "deleted";
  if (item.trashedAt !== undefined) return "trashed";
  if (item.hiddenAt !== undefined) return "hidden";
  return item.collectionIds.length > 0 ? "filed" : "inbox";
}

export const isPicture = (item: Item): boolean => PICTURE_KINDS.includes(item.kind);

/** A link's site: its host without "www.", or null for anything that is not a link. */
export function siteOf(item: Item): string | null {
  if (!item.url || !LINK_KINDS.includes(item.kind)) return null;
  try {
    return new URL(item.url).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}
