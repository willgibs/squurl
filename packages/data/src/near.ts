import type { Item, RGB24 } from "@squurl/api/types";
import { seen } from "./markPick.ts";

/** In `seen`'s lightness and strength: a teal beside a darker teal, and not beside a blue. */
const CLOSE = 0.1;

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
