import type { Item } from "@squurl/api/types";
import type { MediaUse } from "./host.ts";

/**
 * What a card says of a video or an animated picture, as its `data-plays`: the address of a small
 * still, that of what plays, and its type. It is all that alive.ts knows of a card.
 */
export function playsOf(
  item: Item,
  mediaOf: (item: Item, use: MediaUse) => string | undefined,
): string | undefined {
  if (item.kind !== "video" && item.kind !== "gif") return undefined;
  const plays = mediaOf(item, "play");
  const mime = item.mime ?? (item.kind === "gif" ? "image/gif" : "video/mp4");
  return plays && `${mediaOf(item, "mark")} ${plays} ${mime}`;
}
