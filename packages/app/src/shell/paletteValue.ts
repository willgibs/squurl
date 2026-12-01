// How a palette color reads in the Inspector (round 10, board 3): the caption under a swatch is
// six upper-case hex digits ("F05A28"); what a click copies and the confirmation name is the
// same value with its "#" ("#F05A28"), the form a design tool takes.
import type { RGB24 } from "@squurl/api/types";

/** Six upper-case hex digits, without "#". Anything outside 24 bits is cut to them. */
export function paletteCaption(color: RGB24): string {
  return (Math.trunc(color) & 0xffffff).toString(16).padStart(6, "0").toUpperCase();
}

/** The value a swatch copies: "#" and six upper-case hex digits. */
export function paletteValue(color: RGB24): string {
  return `#${paletteCaption(color)}`;
}
