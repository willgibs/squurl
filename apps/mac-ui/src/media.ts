// Where the Mac app's media lives, in one place. The interface only says what an image is for
// (a card in the grid, the focused view); this maps that to the shell's media scheme.
//
// The address's shape is the shell's (`squurl-media://media/<id>/<variant>`, BRIDGE.md) and the
// variants are the core's `MediaVariant`; nothing else in the interface knows either.

import type { AgentAppSetup, BoardLift, BrowserId, Item, ItemID } from "@squurl/api/types";
import type { MediaUse, PageAsk } from "@squurl/app";

/** A mark (a collection's in the sidebar, 18 px) decodes no more than it needs. */
const MARK_VARIANT = "thumb256";
/** Cards are at most 380 CSS px wide (Large) at 2x, so the 768 px thumbnail is sharp enough. */
const CARD_VARIANT = "thumb768";
/** A board's picture from near, and the focused view's when the original is not one the web view
 * can show. */
const LARGE_VARIANT = "thumb1536";

/** Originals WebKit on macOS shows in an `<img>`; anything else (PSD, PDF, RAW…) gets the large
 * thumbnail in the focused view instead of a broken image. */
const DISPLAYABLE = new Set([
  "image/png",
  "image/apng",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/heic",
  "image/heif",
  "image/tiff",
  "image/bmp",
]);

/** The shell never hands over an SVG itself (BRIDGE.md, media): what is shown are its previews, once
 * there are some, which its color says. */
const SVG = "image/svg+xml";

export const macSmallPictures = (ids: readonly ItemID[], side: number): string =>
  `squurl-media://media/small/${side}?ids=${ids.map(encodeURIComponent).join(",")}`;

/** The icons this Mac has of the agent apps and browsers Settings knows (BRIDGE.md, media). Claude Code
 * is a command line and has none. */
export const macAppIcon = (app: AgentAppSetup | BrowserId): string | undefined =>
  app === "claude_code" ? undefined : `squurl-media://icon/${app}`;

/** Whose media: the library's, or those of a collection file that is looked around in (BRIDGE.md). */
type Place = "media" | "opened";

export const macMediaUrl = (item: Item, use: MediaUse) => mediaIn("media", item, use);
export const macPageUrl = (item: Item, page: number, ask: PageAsk) =>
  pageIn("media", item, page, ask);
export const openedMediaUrl = (item: Item, use: MediaUse) => mediaIn("opened", item, use);
export const openedPageUrl = (item: Item, page: number, ask: PageAsk) =>
  pageIn("opened", item, page, ask);

function mediaIn(place: Place, item: Item, use: MediaUse): string | undefined {
  // Text items (notes, links without a preview) have no media; their colour stands in. A picture has
  // one, also of a kind the system has no media type for (ICNS, EXR).
  if (!item.mime && item.kind !== "image") return undefined;
  const mime = item.mime?.toLowerCase() ?? "";
  if (mime === SVG && item.color === undefined) return undefined;
  // A video plays from its original (the scheme answers byte ranges); everywhere else its poster.
  const variant = mime.startsWith("video/")
    ? use === "play"
      ? "original"
      : use === "mark"
        ? MARK_VARIANT
        : "poster"
    : use === "mark"
      ? MARK_VARIANT
      : use === "card"
        ? CARD_VARIANT
        : use === "board"
          ? LARGE_VARIANT
          : DISPLAYABLE.has(mime)
            ? "original"
            : LARGE_VARIANT;
  return `squurl-media://${place}/${encodeURIComponent(item.id)}/${variant}`;
}

/** The original no larger than so many pixels on its longer side, for the page a board is drawn in. */
export const macFittedUrl = (item: Item, most: number): string =>
  `squurl-media://media/${encodeURIComponent(item.id)}/page.most${most}`;

/** The sizes the core keeps what is lifted out of a picture at, by the longer side of the picture. */
const LIFTED_SIDES = [512, 1536, 4096] as const;

/** What is lifted out of a picture, made by the core when it is asked for (BRIDGE.md, media). */
export function macLiftedUrl(item: Item, { from, at }: BoardLift, pixels: number): string {
  // To a nine-thousandth, in four digits each.
  const digits = (...shares: number[]) =>
    shares.map((v) => String(Math.round(Math.min(1, v) * 9999)).padStart(4, "0")).join("");
  const side = LIFTED_SIDES.find((s) => s >= pixels) ?? 4096;
  const part = from ? digits(from.x, from.y, from.w, from.h) : "0";
  const points = (at ?? []).map((p) => `.${digits(p.x, p.y)}`).join("");
  return `squurl-media://media/${encodeURIComponent(item.id)}/cutout.${side}.${part}${points}`;
}

/** A page of a saved PDF, drawn by the shell when it is asked for (BRIDGE.md, media). */
function pageIn(place: Place, item: Item, page: number, ask: PageAsk): string {
  const what =
    "width" in ask ? `w${ask.width}` : `z${ask.scale}.${ask.x}.${ask.y}.${ask.w}.${ask.h}`;
  return `squurl-media://${place}/${encodeURIComponent(item.id)}/page.${page}.${what}`;
}
