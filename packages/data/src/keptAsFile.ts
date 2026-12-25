import type { Item } from "@squurl/api/types";

const KEPT_AS_FILE: ReadonlySet<Item["kind"]> = new Set(["image", "gif", "video", "file"]);

/**
 * A save kept as a file (a picture, a GIF, a video, a document): the only ones that can go missing. A card
 * says so of itself on the first screen; who asks comes after it (missingFiles.ts).
 */
export function keptAsFile(item: Pick<Item, "kind">): boolean {
  return KEPT_AS_FILE.has(item.kind);
}
