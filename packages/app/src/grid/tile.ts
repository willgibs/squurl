// A picture whose own ground is clear, a logo above all, stands on a tile (`tileOf`) with some room
// around it: most are cut to their last pixel, and would run into what is beside the card.
import { tileOf } from "@squurl/data";
import type { CSSProperties } from "react";
import type { Rect } from "./layout.ts";

/** How much of its card's width and height it takes. */
const SHOWN = 0.88;

/** For the `<img>` on such a card or mark: whole, also in a square; undefined for every other picture. */
export function roomOn(color: number | string | null | undefined): CSSProperties | undefined {
  return tileOf(color) ? { objectFit: "contain", scale: SHOWN } : undefined;
}

/** Where that `<img>` is in its card. */
export function pictureOnTile(card: Rect): Rect {
  const [w, h] = [card.w * SHOWN, card.h * SHOWN];
  return { x: card.x + (card.w - w) / 2, y: card.y + (card.h - h) / 2, w, h };
}
