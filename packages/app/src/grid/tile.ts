// A picture whose own ground is clear, a logo above all, stands on a tile (`tileOf`) with some room
// around it: most are cut to their last pixel, and would run into what is beside the card.
import { tileOf } from "@squurl/data";
import type { CSSProperties } from "react";
import type { Rect } from "./layout.ts";

/** How much of its card's width and height it takes. */
const SHOWN = 0.88;

/**
 * Where all of a picture stands in a place of `aspect`, as parts of the place's width and height: as
 * on its card.
 */
export function wholeOn(picture: { w: number; h: number }, aspect: number): Rect {
  const wide = picture.w / picture.h / aspect;
  const [w, h] = [SHOWN * Math.min(1, wide), SHOWN * Math.min(1, 1 / wide)];
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** For the `<img>` on such a card or mark: whole, also in a square; undefined for every other picture. */
export function roomOn(color: number | string | null | undefined): CSSProperties | undefined {
  return tileOf(color) ? { objectFit: "contain", scale: SHOWN } : undefined;
}

/** Where that `<img>` is in its card. */
export function pictureOnTile(card: Rect): Rect {
  const [w, h] = [card.w * SHOWN, card.h * SHOWN];
  return { x: card.x + (card.w - w) / 2, y: card.y + (card.h - h) / 2, w, h };
}
