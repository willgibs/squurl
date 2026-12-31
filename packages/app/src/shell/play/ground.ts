// The ground a picture stands on: its own color, so far taken back that it is only felt.
import { oklab } from "@squurl/api/color-order";
import type { Item, RGB24 } from "@squurl/api/types";

/** What a picture is remembered by: of its main colors the one that is both much and vivid. */
export function ownColor({ palette, color }: Pick<Item, "palette" | "color">): RGB24 | undefined {
  let best = color;
  let most = 0;
  for (const entry of palette ?? []) {
    const { a, b } = oklab(entry.color);
    const pull = Math.hypot(a, b) * entry.share ** 0.75;
    if (pull <= most) continue;
    most = pull;
    best = entry.color;
  }
  return best;
}

/** Lightness, and how much of the color stays: a part of its own, and so much at the most. */
const DARK = { l: 0.165, of: 0.3, most: 0.027 };
const LIGHT = { l: 0.94, of: 0.22, most: 0.018 };

function backTo({ l, of, most }: typeof DARK, color: RGB24): string {
  const { a, b } = oklab(color);
  const own = Math.hypot(a, b);
  const chroma = Math.min(most, own * of);
  const hue = (Math.atan2(b, a) * 180) / Math.PI;
  return `oklch(${l} ${chroma.toFixed(4)} ${((hue + 360) % 360).toFixed(1)})`;
}

/** The ground in each appearance, as the custom properties play.css chooses between. */
export const groundOf = (color: RGB24): Record<string, string> => ({
  "--sq-play-dark": backTo(DARK, color),
  "--sq-play-light": backTo(LIGHT, color),
});
