import type { Item } from "@squurl/api/types";
import { hasPicture } from "@squurl/data";

/** Whether the focused view shows an item in its own colors, to pick one from: not where only the
 * still of a video or of an animated picture would stand there. */
export function showsColors(item: Item): boolean {
  if (!hasPicture(item)) return false;
  if (item.kind === "gif") return typeof ImageDecoder !== "undefined";
  if (item.kind !== "video") return true;
  return document.createElement("video").canPlayType(item.mime ?? "video/mp4") !== "";
}
