import type { Item } from "@squurl/api/types";
import type { ViewId } from "./views.ts";

/**
 * Where Show in Squurl (the browser extension) shows a save: the Inbox while it is in no
 * collection, All once it is filed; nowhere when it is gone, in the Trash or hidden (the window
 * has already come forward, which is all that happens then).
 */
export function showItemView(
  item: Pick<Item, "collectionIds" | "trashedAt" | "hiddenAt"> | undefined,
): ViewId | null {
  if (!item || item.trashedAt !== undefined || item.hiddenAt !== undefined) return null;
  return item.collectionIds.length === 0 ? "inbox" : "all";
}
