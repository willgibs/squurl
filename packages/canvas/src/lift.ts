/** What is lifted out of a picture: where it is, and where its picture was. */

import type { BoardCrop, BoardLift, PictureSubject } from "@squurl/api/types";
import { cropUnder, WHOLE } from "./crop.ts";
import type { BoardNode, Box, Point } from "./model.ts";
import type { BoardNodePatch } from "./ops.ts";

export type { BoardLift, PictureSubject };

/** One name for lifts that show the same. */
export const liftKey = (lift: BoardLift): string =>
  [
    ...(lift.at ?? []).map((p) => `${p.x} ${p.y}`),
    lift.from ? `${lift.from.x} ${lift.from.y} ${lift.from.w} ${lift.from.h}` : "",
  ].join();

/** Where a part of a picture lies on the board, the whole of it lying at `picture`. */
export const partOf = (picture: Box, part: BoardCrop): Box => ({
  x: picture.x + part.x * picture.w,
  y: picture.y + part.y * picture.h,
  w: part.w * picture.w,
  h: part.h * picture.h,
});

/** The smallest part of a picture with all of these in it. */
export function around(subjects: readonly PictureSubject[]): BoardCrop {
  const x = Math.min(...subjects.map((s) => s.crop.x));
  const y = Math.min(...subjects.map((s) => s.crop.y));
  const right = Math.max(...subjects.map((s) => s.crop.x + s.crop.w));
  const bottom = Math.max(...subjects.map((s) => s.crop.y + s.crop.h));
  // No longer than what is meant: a difference of two such numbers is seldom exact.
  const tidy = (v: number) => Math.round(v * 1e6) / 1e6;
  return { x, y, w: tidy(Math.min(1 - x, right - x)), h: tidy(Math.min(1 - y, bottom - y)) };
}

/**
 * The part of its picture that a box shows, absent when that is all of it: its crop, or what is left
 * of a picture of another shape than its box.
 */
export const seenPart = (n: BoardNode, picture: Box): BoardCrop | undefined =>
  n.item?.crop ?? cropUnder(n, picture) ?? undefined;

/**
 * Takes things out of a picture: they stay where they are on the board, and the box closes around
 * them. `picture` is where the whole of it lies.
 */
export function lifted(
  n: BoardNode,
  picture: Box,
  subjects: readonly PictureSubject[],
): BoardNodePatch {
  const crop = around(subjects);
  const from = n.item?.lift ? n.item.lift.from : seenPart(n, picture);
  return {
    ...partOf(picture, crop),
    item: { crop, lift: { at: subjects.map((s) => s.at), ...(from ? { from } : {}) } },
  };
}

/** Puts the picture back around what was lifted out of it, at the size that has now. */
export function putBack(n: BoardNode, picture: Box): BoardNodePatch {
  const box = partOf(picture, n.item?.lift?.from ?? WHOLE);
  return { ...box, item: { crop: cropUnder(box, picture), lift: null } };
}

/** An outline as the core gives it, in thousandths of the picture, laid over a picture on the board. */
export function outlineOn(outline: string, picture: Box, origin: Point = { x: 0, y: 0 }): string {
  let across = true;
  return outline.replace(/-?\d+(?:\.\d+)?/g, (v) => {
    const at = across
      ? picture.x - origin.x + (Number(v) / 1000) * picture.w
      : picture.y - origin.y + (Number(v) / 1000) * picture.h;
    across = !across;
    return at.toFixed(2);
  });
}

/** Its rings, each a path of its own, the longest first. */
export const ringsOf = (outline: string): string[] => outline.match(/M[^M]*/g) ?? [];

/** A ring with its corners rounded, `reach` px to each side: the core gives it in short straight steps. */
export function roundedRing(ring: string, reach: number): string {
  const at = (ring.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const points: Point[] = [];
  for (let i = 0; i + 1 < at.length; i += 2)
    points.push({ x: at[i] as number, y: at[i + 1] as number });
  if (points.length < 3) return ring;
  const corners = points.map((p, i) => {
    const toward = (q: Point): string => {
      const far = Math.hypot(q.x - p.x, q.y - p.y);
      const by = far === 0 ? 0 : Math.min(0.5, reach / far);
      return `${(p.x + (q.x - p.x) * by).toFixed(2)} ${(p.y + (q.y - p.y) * by).toFixed(2)}`;
    };
    const [before, after] = [points.at(i - 1) as Point, points[(i + 1) % points.length] as Point];
    return `${toward(before)}Q${p.x} ${p.y} ${toward(after)}`;
  });
  return `M${corners.join("L")}Z`;
}
