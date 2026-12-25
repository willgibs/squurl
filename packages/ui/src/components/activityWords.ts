// An activity's words and the feed's hover hold: the shell's own words and the activity store
// need them on the first frame, without the feed itself.
import type { ActivityChangeView } from "./ActivityFeed.tsx";
import { cleanUntrustedText } from "./untrusted.ts";

/** Plain words for a change the core gave no summary for. */
export const WORDS: Record<string, string> = {
  "items.add": "Added items",
  "items.update": "Edited an item",
  "items.trash": "Moved items to Trash",
  "items.restore": "Restored items from Trash",
  "items.hide": "Hid items",
  "items.unhide": "Unhid items",
  "collections.create": "Created a collection",
  "collections.update": "Edited a collection",
  "collections.delete": "Deleted a collection",
  "collections.addItems": "Added items to a collection",
  "collections.removeItems": "Removed items from a collection",
  "collections.reorder": "Reordered collections",
  "tags.add": "Tagged items",
  "tags.remove": "Removed a tag from items",
  "tags.rename": "Renamed a tag",
  "tags.update": "Edited a tag",
  "tags.delete": "Deleted a tag",
  "descriptions.write": "Described pictures",
  "descriptions.removeAll": "Removed descriptions",
  "history.undo": "Undid a change",
  "sync.upsert": "Synced items",
};

/**
 * A change in words: the core's summary, cleaned and capped, or the table's words. A read the core
 * gave no summary for has no words (none are drawn), never "Changed your library".
 */
export function changeWords(c: Pick<ActivityChangeView, "command" | "summary" | "read">): string {
  const said = c.summary ? cleanUntrustedText(c.summary, 120) : "";
  if (said || c.read) return said;
  return WORDS[c.command] || "Changed your library";
}

/** Folders that were brought in, by their names (untrusted): the first of the `given`. */
export interface BroughtIn {
  names: readonly string[];
  given: number;
  from?: "folders" | "eagle" | undefined;
}

/**
 * What came in and how many: "Brought in “Posters” and “Type”, 310 items", "Brought in “Posters” and
 * 3 more, …", "Brought in the Eagle library “Work”, …".
 */
export function broughtInWords(items: number, { names, given, from }: BroughtIn): string {
  const [first = "", second = ""] = names.map(
    (name) => `“${cleanUntrustedText(name, 44) || "Folder"}”`,
  );
  const what =
    given > 2 ? `${first} and ${given - 1} more` : second ? `${first} and ${second}` : first;
  const n = `${items.toLocaleString("en-US")} ${items === 1 ? "item" : "items"}`;
  return `Brought in ${from === "eagle" ? "the Eagle library " : ""}${what}, ${n}`;
}

/**
 * Whether the pointer is on an Undo of a feed: the list then keeps still for an agent's reads,
 * which change nothing (the store's `holdReads`).
 */
export function pointerOnUndo(): boolean {
  return document.querySelector("[data-activity-undo]:hover") !== null;
}
