// What the two one-at-a-time places, Sort and Rediscover, both ask of the core: which pictures are
// nearest to one, and the records of a few items. The rules that judge the answers are pure and
// stand apart (offers.ts, chain.ts); the stores that ask one step ahead are sorting.ts and
// rediscover.ts.
import type { Item, ItemFilter, ItemID, ItemKind } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";

/** What has a picture, a saved page's too: what both places compare by look, and show first. */
export const PICTURES: ItemFilter = { picture: true };
/** Everything else, which Rediscover may show between pictures: at most one in a set. */
export const WORDS: ItemFilter = { picture: false };
/** The kinds that are an address: judged by their site first. */
export const LINK_KINDS: readonly ItemKind[] = ["url", "post"];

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

/** Whether an item has a still picture of its own, as `filter.picture` asks for. */
export const isPicture = (item: Item): boolean => item.analysis !== undefined;

/** A link's site: its host without "www.", or null for anything that is not a link. */
export function siteOf(item: Item): string | null {
  if (!item.url || !LINK_KINDS.includes(item.kind)) return null;
  try {
    return new URL(item.url).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}
