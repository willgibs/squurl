// What the window says of kept searches.
import type { KeptSearch } from "@squurl/api/types";
import { displayName } from "../collections/names.ts";
import type { ViewId } from "../shell/views.ts";

/** What a kept search asks for that is deleted, as a sentence names it; the first of it. */
export function goneWord(kept: KeptSearch): "tag" | "collection" | "picture" | undefined {
  const gone = kept.conditions.find((c) => "gone" in c && c.gone);
  if (!gone) return undefined;
  return gone.type === "tag" ? "tag" : gone.type === "collection" ? "collection" : "picture";
}

/** What stands in its shelf while it finds nothing. */
export function whyEmpty(kept: KeptSearch): string {
  if (kept.newer) return "It needs a newer Squurl";
  const gone = goneWord(kept);
  return gone ? `It asks for a deleted ${gone}` : "Nothing fits this search yet";
}

/** The search that is on, where it cannot be kept. */
export interface Nothing {
  /** The name of the kept search that shows, as it is kept. */
  kept: string | undefined;
  view: ViewId;
  asks: boolean;
  /** The search is for what one session of an app did. */
  session: boolean;
  /** It is for what looks like a picture that is not saved. */
  picture: boolean;
  /** No item has all of the words: the closest ones show. */
  closest: boolean;
}

/** Why there is nothing to keep, in one line, for whoever asked for it with the key. */
export function nothingToKeep(o: Nothing): string {
  if (o.kept !== undefined) return `“${displayName({ name: o.kept })}” is kept as it is.`;
  if (!o.asks) return "Search for something, then keep it.";
  if (o.view === "inbox") return "A search in the Inbox cannot be kept.";
  if (o.view === "hidden") return "A search in Hidden cannot be kept.";
  if (o.view === "trash") return "A search in the Trash cannot be kept.";
  if (o.picture) return "A picture that is not saved cannot be kept in a search. Save it first.";
  if (o.session) return "What an app just did cannot be kept as a search.";
  if (o.closest) return "Nothing has all of these words, so there is nothing to keep.";
  return "Nothing fits this search, so there is nothing to keep.";
}
