// How a palette color reads in the Inspector: "#" and six upper-case hex digits ("#F05A28"), the
// form a design tool takes, on screen, to a screen reader and on the clipboard.
import type { Item, PaletteEntry, RGB24 } from "@squurl/api/types";

/** The most colors a palette holds (the contract's limit; the row has room for six). */
const MOST = 6;

/** A color's value. Anything outside 24 bits is cut to them. */
export function paletteValue(color: RGB24): string {
  return `#${(Math.trunc(color) & 0xffffff).toString(16).padStart(6, "0").toUpperCase()}`;
}

/** The least part of the strip a color takes: 16 of its 264 px, enough to see and to press. */
const LEAST = 16 / 264;

/**
 * Each color's part of the strip, in the palette's order and adding up to 1: its true share of the
 * colors found, except that a sliver is drawn at the least a pointer can hit and the others give
 * it that room in proportion. A share that is no number counts as none.
 */
export function stripShares(palette: readonly PaletteEntry[]): number[] {
  const share = palette.map((e) => (e.share > 0 && Number.isFinite(e.share) ? e.share : 0));
  const total = share.reduce((a, b) => a + b, 0);
  if (total === 0) return share.map(() => 1 / share.length);
  const of = share.map((s) => s / total);
  const small = of.map((s) => s < LEAST);
  const taken = small.filter(Boolean).length * LEAST;
  const rest = of.reduce((a, s, i) => (small[i] ? a : a + s), 0);
  return of.map((s, i) => (small[i] ? LEAST : (s / rest) * (1 - taken)));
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
