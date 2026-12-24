/** Cropping: a picture stays where it is on the board while the box over it changes. */

import type { BoardCrop } from "@squurl/api/types";
import type { Box } from "./model.ts";

export type { BoardCrop };

export const WHOLE: BoardCrop = { x: 0, y: 0, w: 1, h: 1 };
/** The contract's smallest crop. */
const LEAST = 0.001;

/**
 * The part of the picture a box really shows: its crop, cut evenly where the shapes differ.
 * `ratio` is the whole picture's width over its height.
 */
export function shownPart(box: Box, crop: BoardCrop | undefined, ratio: number): BoardCrop {
  const c = crop ?? WHOLE;
  // In units of the picture's height, the part is c.w * ratio by c.h.
  const have = (c.w * ratio) / c.h;
  const want = box.w / Math.max(box.h, 1e-6);
  if (Math.abs(have / want - 1) < 1e-4) return c;
  if (have > want) {
    const w = (c.h * want) / ratio;
    return { x: c.x + (c.w - w) / 2, y: c.y, w, h: c.h };
  }
  const h = (c.w * ratio) / want;
  return { x: c.x, y: c.y + (c.h - h) / 2, w: c.w, h };
}

/**
 * The part of a box its picture fills: all of it, but for one that is whole on its tile
 * (`PictureOptions.tile`) in a box of another shape.
 */
export function filledPart(
  box: Box,
  crop: BoardCrop | undefined,
  ratio: number,
  whole: boolean,
): Box {
  const h = Math.min(box.h, box.w / ratio);
  const w = Math.min(box.w, box.h * ratio);
  if (!whole || crop || (box.w - w < 0.02 && box.h - h < 0.02)) return box;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** Where the whole picture lies on the board, most of it hidden when the box shows a part. */
export function wholePicture(box: Box, crop: BoardCrop | undefined, ratio: number): Box {
  const c = shownPart(box, crop, ratio);
  const [w, h] = [box.w / c.w, box.h / c.h];
  return { x: box.x - c.x * w, y: box.y - c.y * h, w, h };
}

/** A box kept within the picture under it. */
export function withinPicture(box: Box, picture: Box): Box {
  const x0 = Math.max(box.x, picture.x);
  const y0 = Math.max(box.y, picture.y);
  const x1 = Math.min(box.x + box.w, picture.x + picture.w);
  const y1 = Math.min(box.y + box.h, picture.y + picture.h);
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** The crop that shows what lies under `box`; null when that is the whole picture. */
export function cropUnder(box: Box, picture: Box): BoardCrop | null {
  const part = (at: number, len: number, start: number, whole: number): [number, number] => {
    let from = Math.min(Math.max((at - start) / whole, 0), 1 - LEAST);
    let size = Math.min(Math.max(len / whole, LEAST), 1 - from);
    // A picture dragged back to its edge is whole again, whatever a hundredth of a pixel says.
    if (from * whole < 0.02) from = 0;
    if ((1 - from - size) * whole < 0.02) size = 1 - from;
    return [from, size];
  };
  const [x, w] = part(box.x, box.w, picture.x, picture.w);
  const [y, h] = part(box.y, box.h, picture.y, picture.h);
  return x === 0 && y === 0 && w === 1 && h === 1 ? null : { x, y, w, h };
}
