// The three orders of everything: by color (families.ts), by likeness and by time. Each has the rows
// from the core in an order of its own, and says where a row belongs on the wall.
import { oklab } from "@squurl/api/color-order";
import { curvePlace } from "@squurl/api/likeness-order";
import type { ItemID } from "@squurl/api/types";
import type { LayoutRow } from "../grid/layout.ts";
import { shownColor } from "./families.ts";
import type { WallThings } from "./layout.ts";

type Rows = ArrayLike<LayoutRow<ItemID>>;

/** With so many slices side by side, pictures that touch are most alike, at five thousand and fifty. */
const SLICES = 60;

/**
 * The rows of `by_likeness`: laid along the curve they were walked for, with their likes on every
 * side. What has no picture that was read comes after it, in columns of its own.
 */
export function byLikeness(
  rows: Rows,
  hasPicture: (row: LayoutRow<ItemID>) => boolean,
  aspectOf: (row: LayoutRow<ItemID>) => number,
): WallThings {
  const count = rows.length;
  const aspect = new Float32Array(count);
  const across = new Float32Array(count);
  const light = new Float32Array(count);
  // The first without a picture ends the walk: one that is read has its place before it.
  let walked = 0;
  while (walked < count && hasPicture(rows[walked] as LayoutRow<ItemID>)) walked++;
  for (let i = 0; i < count; i++) {
    aspect[i] = aspectOf(rows[i] as LayoutRow<ItemID>);
    if (i < walked) {
      const { x, y } = curvePlace((i + 0.5) / walked);
      across[i] = x;
      light[i] = 1 - y;
    } else across[i] = 2;
  }
  const parts = walked < count ? [walked, count] : [count];
  return { count, aspect, across, light, parts, slices: SLICES };
}

/**
 * The rows of `oldest`: from left to right as they were saved, each column from light to dark, for a
 * column is a stretch of days in which nobody looks for an hour. `years` says how many were saved
 * before the end of each year.
 */
export function byTime(
  rows: Rows,
  years: readonly number[],
  aspectOf: (row: LayoutRow<ItemID>) => number,
): WallThings {
  const count = rows.length;
  return {
    count,
    aspect: Float32Array.from({ length: count }, (_, i) => aspectOf(rows[i] as LayoutRow<ItemID>)),
    across: Float32Array.from({ length: count }, (_, i) => i),
    light: Float32Array.from(
      { length: count },
      (_, i) => oklab(shownColor((rows[i] as LayoutRow<ItemID>)[3])).l,
    ),
    parts: years,
  };
}
