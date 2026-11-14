// Where the Mac app's media lives, in one place. The interface only says what an image is for
// (a card in the grid, the focused view); this maps that to the shell's media scheme.
//
// STAND-IN: the address shape is the shell's (`squurl-media://media/<id>/<variant>`, BRIDGE.md)
// and the variant names are the ingest lane's `MediaVariant` today. The core lane owns both; when
// they settle, this function is the only thing in the interface to change.

import type { Item } from "@squurl/api/types";
import type { MediaUse } from "@squurl/app";

/** Cards are at most 380 CSS px wide (Large) at 2x, so the 768 px thumbnail is sharp enough. */
const CARD_VARIANT = "thumb768";

export function macMediaUrl(item: Item, use: MediaUse): string | undefined {
  // Text items (notes, links without a preview) have no media; their colour stands in.
  if (!item.mime) return undefined;
  const video = item.mime.startsWith("video/");
  const variant = video ? "poster" : use === "card" ? CARD_VARIANT : "original";
  return `squurl-media://media/${encodeURIComponent(item.id)}/${variant}`;
}
