// Which picture is still recognized when it is as small as an icon: one with clear color, and not
// the color of paper, which old prints, pages and photographs of plain things share. The marks of
// collections and of boards both choose by it.
import type { Item, ItemID, ItemKind, RGB24, SearchID } from "@squurl/api/types";
import { tileOf } from "./clearGround.ts";

/** The picture each kept search is known by, as it is kept between launches (searchPictures.ts). */
export type SearchPicks = readonly (readonly [SearchID, ItemID])[];
/** A preference holds 16 KB, and one takes 68 bytes of it. */
export const SEARCH_PICKS_MOST = 200;

/** What is a picture itself; every other kind holds one of something else, a page or a sheet. */
export const PICTURE_KINDS: readonly ItemKind[] = ["image", "gif", "video"];

/** Whether an item's picture may be a mark's: it is in sight in the library, and its picture is ready. */
export const showable = (item: Item): boolean =>
  item.trashedAt === undefined &&
  item.hiddenAt === undefined &&
  // The core says a color once it has made the smallest thumbnail, which it reads after that.
  (item.color !== undefined || item.analysis === "done");

const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** Lightness, strength and hue (degrees) of a color as the eye takes them (OKLCH). */
function seen(color: RGB24): readonly [light: number, strong: number, hue: number] {
  const r = linear((color >> 16) / 255);
  const g = linear(((color >> 8) & 255) / 255);
  const b = linear((color & 255) / 255);
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b);
  const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b);
  const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  const x = 1.978 * l - 2.4286 * m + 0.4506 * s;
  const y = 0.0259 * l + 0.7828 * m - 0.8087 * s;
  const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, Math.hypot(x, y), hue];
}

/** How far a color is from gray, and a light tan one from paper: 0 for either, about 0.2 at most. */
function colored(color: RGB24): number {
  const [light, strong, hue] = seen(color);
  const tan = hue > 50 && hue < 105;
  const gray = !tan ? 0.025 : light > 0.6 ? 0.1 : 0.04;
  return Math.max(0, strong - gray) * (light < 0.2 ? 0.3 : 1);
}

/** Nearly white, cream included, or nearly black, or the tile behind a logo, which is not its color. */
export function blank(color: RGB24): boolean {
  if (tileOf(color)) return true;
  const [light, strong] = seen(color);
  return light > 0.87 ? strong < 0.05 : light < 0.28 && strong < 0.04;
}

/** A picture with this much is taken as soon as it is met: a red coat on white, a blue binding. */
export const CLEAR = 0.02;

/** A main color so strong that its picture has clear color, whatever the rest of it is. */
export const strong = (color: RGB24 | null | undefined): boolean =>
  typeof color === "number" && colored(color) >= 0.08;

/**
 * How well a picture is recognized, by the color in it: from 0, for one of which nothing is known,
 * to about 0.1. On white or black it has less to show for the same color, and among those without
 * any a tan print comes before a gray one.
 */
export function recognized(item: Pick<Item, "color" | "palette">): number {
  const { color, palette } = item;
  if (color === undefined) return 0;
  const colors = palette?.length ? palette : [{ color, share: 300 }];
  const sum = (of: (c: RGB24) => number) =>
    colors.reduce((all, c) => all + (of(c.color) * c.share) / 1000, 0);
  const plain = 0.02 * sum((c) => seen(c)[1]);
  return blank(color) ? 0.3 * sum(colored) + plain : sum(colored) + plain + 0.0005;
}

/** How much of a picture is close to a color, in thousandths of it; a hair where it is unknown. */
export function near(palette: Item["palette"], color: RGB24): number {
  const at = (c: RGB24): readonly [number, number, number] => {
    const [light, strong, hue] = seen(c);
    const turn = (hue * Math.PI) / 180;
    return [light, strong * Math.cos(turn), strong * Math.sin(turn)];
  };
  const [l, a, b] = at(color);
  return (palette ?? []).reduce((sum, { color: c, share }) => {
    const [x, y, z] = at(c);
    return Math.hypot(x - l, y - a, z - b) < CLOSE ? sum + share : sum;
  }, 0);
}

/** In `seen`'s lightness and strength: a teal beside a darker teal, and not beside a blue. */
const CLOSE = 0.1;
