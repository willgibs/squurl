// Which family of color each row of the order `by_color` is of, without reading every palette: the
// families follow one another, so it is enough to find where each begins. A few hundred records in at
// most four questions, for a library of any size.
import { COLOR_FAMILIES, colorPlace, NO_COLOR, oklab } from "@squurl/api/color-order";
import type { Item, ItemID } from "@squurl/api/types";
import type { GridColor, LayoutRow } from "../grid/layout.ts";
import type { WallThings } from "./layout.ts";

/** Places in one family (the contract's `by_color`: lightness 0 to 1000). */
const PLACES = NO_COLOR / (COLOR_FAMILIES.length - 1);
export const NONE = COLOR_FAMILIES.length - 1;
const VIOLET = COLOR_FAMILIES.indexOf("violet");
/** Browns to creams; after them whites to blacks. */
const WARM = COLOR_FAMILIES.indexOf("warm");

export const familyOf = (item: Pick<Item, "palette">): number =>
  Math.floor(colorPlace(item.palette) / PLACES);

/** The most records one question asks for (`items.get`). */
const ASK = 200;

/**
 * Where each family begins among `count` rows in their order, and `count` at the end: family `f` has
 * the rows from `starts[f]` up to `starts[f + 1]`. `ask` reads the families of a few rows; null for one
 * that has gone meanwhile.
 */
export async function familyStarts(
  count: number,
  ask: (rows: readonly number[]) => Promise<readonly (number | null)[]>,
): Promise<Int32Array> {
  const known = new Map<number, number>();
  const read = async (rows: readonly number[]) => {
    const wanted = [...new Set(rows)].filter((r) => r >= 0 && r < count && !known.has(r));
    if (wanted.length === 0) return;
    const got = await ask(wanted);
    wanted.forEach((r, i) => {
      const family = got[i];
      if (family != null) known.set(r, family);
    });
  };
  const spread = (from: number, to: number, n: number) =>
    Array.from({ length: n }, (_, i) => Math.round(from + ((to - from) * (i + 1)) / (n + 1)));
  await read([0, count - 1, ...spread(0, count - 1, ASK - 2)]);

  /** The rows a family's beginning lies between: the last known before it, the first known in it. */
  const between = (family: number): [number, number] => {
    let lo = -1;
    let hi = count;
    for (const [row, f] of known) {
      if (f < family) lo = Math.max(lo, row);
      else hi = Math.min(hi, row);
    }
    return [lo, hi];
  };
  const starts = Array.from({ length: NONE }, (_, f) => f + 1);
  // Each round makes the gap about twenty times smaller; rows that went leave it where it is.
  for (let round = 0; round < 4; round++) {
    const gaps = starts.map(between).filter(([lo, hi]) => hi - lo > 1);
    if (gaps.length === 0) break;
    const each = Math.floor(ASK / gaps.length);
    await read(gaps.flatMap(([lo, hi]) => spread(lo, hi, Math.min(each, hi - lo - 1))));
  }
  return Int32Array.from([0, ...starts.map((f) => Math.max(0, between(f)[1])), count]);
}

/** Asks the core for the families of rows. */
export function askFamilies(
  idAt: (row: number) => ItemID,
  get: (ids: readonly ItemID[]) => Promise<readonly Item[]>,
) {
  return async (rows: readonly number[]): Promise<(number | null)[]> => {
    const found = new Map((await get(rows.map(idAt))).map((item) => [item.id, familyOf(item)]));
    return rows.map((r) => found.get(idAt(r)) ?? null);
  };
}

/** What stands for a thing with no color of its own. */
const GRAY = 0x808080;
export const shownColor = (c: GridColor): number =>
  typeof c === "number"
    ? c
    : typeof c === "string" && /^#[\da-f]{6}$/i.test(c)
      ? Number.parseInt(c.slice(1), 16)
      : GRAY;

/** Where the first family's hues begin, in degrees. */
const FIRST_HUE = 345;
/** The browns and creams go from rosy to olive: from this hue on, over so many degrees. */
const ROSY = -20;
const TO_OLIVE = 150;
/** The chroma past which a violet is as violet as any. */
const FULL = 0.2;

const degrees = (a: number, b: number) => (Math.atan2(b, a) * 180) / Math.PI;
const share = (v: number) => Math.min(1, Math.max(0, v));

/** Where a color stands in its family, from 0 to 1. */
function placeIn(family: number, { a, b }: { a: number; b: number }): number {
  // Whites, grays and blacks share one place: a tint nobody sees would part the light from the dark.
  if (family > WARM) return 0;
  // Beside the violets stand rosy browns, and of the violets those of the least color stand last:
  // colors go over into grays there.
  if (family === WARM) return share((degrees(a, b) - ROSY) / TO_OLIVE);
  if (family === VIOLET) return 1 - share(Math.hypot(a, b) / FULL);
  return ((degrees(a, b) - FIRST_HUE + 720) % 360) / 360;
}

/**
 * The rows as the wall lays them, from left to right: the families in their order, each by its hues,
 * and at the end what has no picture.
 */
export function wallThings(
  rows: ArrayLike<LayoutRow<ItemID>>,
  starts: Int32Array,
  aspectOf: (row: LayoutRow<ItemID>) => number,
): WallThings {
  const count = rows.length;
  const aspect = new Float32Array(count);
  const across = new Float32Array(count);
  const light = new Float32Array(count);
  let family = 0;
  for (let i = 0; i < count; i++) {
    const row = rows[i] as LayoutRow<ItemID>;
    while (family < NONE && i >= (starts[family + 1] as number)) family++;
    const color = oklab(shownColor(row[3]));
    aspect[i] = aspectOf(row);
    light[i] = color.l;
    across[i] = family + placeIn(family, color) * 0.999;
  }
  return { count, aspect, across, light };
}
