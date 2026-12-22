// The colors a person is offered on a board: those it has already, then those of its pictures. As
// the contract writes each: a number in an item's palette, "#rrggbb" on a board.
import type { HexColor, Item, ItemID, NodeID } from "@squurl/api/types";
import { apart, type BoardDoc, chromaOf, hueOf, labOf, readingOrder } from "@squurl/canvas";
import { COLLECTION_COLORS } from "../collections/palette.ts";

export const hexOf = (rgb: number): HexColor => `#${rgb.toString(16).padStart(6, "0")}` as HexColor;

/** What was typed or pasted as a color: six digits, or three, with or without "#"; else null. */
export function typedHex(typed: string): HexColor | null {
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(typed.trim())?.[1]?.toLowerCase();
  if (!digits) return null;
  return `#${digits.length === 3 ? digits.replace(/./g, "$&$&") : digits}` as HexColor;
}

/** Swatches stand this many in a row. */
export const COLOR_COLUMNS = 8;
const MOST_ON_BOARD = COLOR_COLUMNS * 2;
const MOST_OF_PICTURES = COLOR_COLUMNS * 2;
/** Two colors nearer than this are one choice. */
const ALIKE = 0.05;
/** Under this a color is nearly gray, and its hue says little to the eye. */
const FAINT = 0.045;

export interface ColorChoices {
  onBoard: HexColor[];
  ofPictures: HexColor[];
  /** A few to begin with, where a board has nothing to take a color from. */
  first: HexColor[];
}

export function colorChoices(
  doc: BoardDoc,
  itemOf: (id: ItemID) => Pick<Item, "palette"> | undefined,
): ColorChoices {
  const onBoard = new Set<HexColor>();
  const weights = new Map<HexColor, number>();
  const seen = new Set<ItemID>();
  for (const id of readingOrder(doc)) {
    const n = doc.get(id as NodeID);
    const color = n?.color?.color ?? n?.text?.color;
    if (color) onBoard.add(color.toLowerCase() as HexColor);
    const item = n?.item?.itemId;
    if (!item || seen.has(item)) continue;
    seen.add(item);
    for (const { color, share } of itemOf(item)?.palette ?? []) {
      const hex = hexOf(color);
      // What fills most of one picture counts more than a trace in several.
      weights.set(hex, (weights.get(hex) ?? 0) + share);
    }
  }
  const has = [...onBoard].slice(0, MOST_ON_BOARD);
  const taken = has.map(labOf);
  const ofPictures: { hex: HexColor; lab: ReturnType<typeof labOf> }[] = [];
  for (const [hex] of [...weights].sort((a, b) => b[1] - a[1])) {
    if (ofPictures.length === MOST_OF_PICTURES) break;
    const lab = labOf(hex);
    if (taken.some((t) => apart(t, lab) < ALIKE)) continue;
    taken.push(lab);
    ofPictures.push({ hex, lab });
  }
  // Around the color circle, then those that are nearly gray from dark to light.
  const place = (c: (typeof ofPictures)[number]) =>
    chromaOf(c.lab) < FAINT ? 400 + c.lab.light : (hueOf(c.lab) + 340) % 360;
  ofPictures.sort((a, b) => place(a) - place(b));
  const none = has.length + ofPictures.length === 0;
  return {
    onBoard: has,
    ofPictures: ofPictures.map((c) => c.hex),
    first: none ? COLLECTION_COLORS.map((c) => c.hex) : [],
  };
}
