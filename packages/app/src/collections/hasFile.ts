import type { Item } from "@squurl/api/types";

/** A save kept as a file (a picture, a GIF, a video, a document), not a link, post or note. */
export function hasFile(item: Item | undefined): boolean {
  return item !== undefined && item.kind !== "url" && item.kind !== "post" && item.kind !== "note";
}
