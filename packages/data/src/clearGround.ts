// The tile behind a picture whose own ground is clear, a logo above all. The core chooses it so that
// the picture is seen on it (ClearGround.swift), and gives it as the item's color: whatever draws an
// item's color behind its picture shows the tile already. This is for the places that draw none, where
// the ground of the window would take a white logo or a black one in.
import type { RGB24 } from "@squurl/api/types";

/** The core's three: light, dark and gray. */
const TILES: readonly RGB24[] = [0xf0f0ee, 0x2c2c2e, 0x808080];
const CSS = TILES.map((color) => `#${color.toString(16)}`);

/**
 * The tile as CSS, for a color as the core gives it or as CSS; undefined for a picture that covers its
 * place. An opaque one that happens to have just this color gets it too, and hides it.
 */
export function tileOf(color: RGB24 | string | null | undefined): string | undefined {
  if (typeof color === "string") return CSS.includes(color) ? color : undefined;
  return typeof color === "number" ? CSS[TILES.indexOf(color)] : undefined;
}
