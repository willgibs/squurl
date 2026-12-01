// How a palette color reads in the Inspector (round 10, board 3): the caption under a swatch is
// six upper-case hex digits ("F05A28"); what a click copies and the confirmation name is the
// same value with its "#" ("#F05A28"), the form a design tool takes.
import type { Item, PaletteEntry, RGB24 } from "@squurl/api/types";

/** The most colors a palette holds (the contract's limit; the row has room for six). */
const MOST = 6;

/** Six upper-case hex digits, without "#". Anything outside 24 bits is cut to them. */
export function paletteCaption(color: RGB24): string {
  return (Math.trunc(color) & 0xffffff).toString(16).padStart(6, "0").toUpperCase();
}

/** The value a swatch copies: "#" and six upper-case hex digits. */
export function paletteValue(color: RGB24): string {
  return `#${paletteCaption(color)}`;
}

/**
 * The palette to show, or none while the picture is unread, failed or has no colors. The core is
 * trusted to keep the contract, but a broken value must not break the panel: an entry whose color
 * is not a 24-bit integer is left out, and no more than six are shown.
 */
export function shownPalette(item: Item): readonly PaletteEntry[] | null {
  if (item.analysis !== "done" || !Array.isArray(item.palette)) return null;
  const shown = item.palette
    .filter((e: unknown): e is PaletteEntry => isColor((e as PaletteEntry | null)?.color))
    .slice(0, MOST);
  return shown.length ? shown : null;
}

function isColor(color: unknown): color is RGB24 {
  return Number.isInteger(color) && (color as number) >= 0 && (color as number) <= 0xffffff;
}
