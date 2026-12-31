/**
 * Where a lifted thing is solid: what is clear around it is not there, for a press as for the eye. Read
 * once from the small file of it; until then, and where it cannot be read, all of its box counts.
 */

import type { BoardLift } from "@squurl/api/types";
import { shownPart } from "./crop.ts";
import type { BoardDoc, BoardItem, BoardNode, Point } from "./model.ts";

/** Pixels across and down that are looked at, whatever the shape of the box. */
const SIDE = 160;
/** What is as thin as a wire is taken from this far beside it, in those pixels. */
const REACH = 3;
/** Less solid than this is a shadow or a breath of an edge. */
const LEAST = 40;
/** As much of its height counts as touching the ground. */
const FOOT = 0.05;

export type LiftedOf = (item: BoardItem, lift: BoardLift, pixels: number) => string | null;

export class Solids {
  /** By address and crop; null when it could not be read. */
  readonly #read = new Map<string, Uint8Array | null>();
  readonly #src: LiftedOf;
  readonly #more: () => void;

  constructor(src: LiftedOf, more: () => void) {
    this.#src = src;
    this.#more = more;
  }

  /** Whether a point of the board inside the box of `n` is on what stands there. */
  at(n: BoardNode, doc: BoardDoc, p: Point): boolean {
    const mask = this.#maskOf(n, doc);
    if (!mask) return true;
    const x = Math.floor(((p.x - n.x) / n.w) * SIDE);
    const y = Math.floor(((p.y - n.y) / n.h) * SIDE);
    for (let row = Math.max(0, y - REACH); row <= Math.min(SIDE - 1, y + REACH); row++)
      for (let col = Math.max(0, x - REACH); col <= Math.min(SIDE - 1, x + REACH); col++)
        if ((mask[row * SIDE + col] as number) > LEAST) return true;
    return false;
  }

  /**
   * Where it stands, in shares of its box: the middle and the width of what touches the ground, and how
   * far down that is. Null while it is not known, and for one that its picture's lower edge cuts off.
   */
  foot(n: BoardNode, doc: BoardDoc): { x: number; y: number; w: number } | null {
    const crop = n.item?.crop;
    if (!crop || crop.y + crop.h > 0.996) return null;
    const mask = this.#maskOf(n, doc);
    if (!mask) return null;
    const last = mask.findLastIndex((v) => v > 128);
    if (last === -1) return null;
    const low = Math.floor(last / SIDE);
    let [left, right] = [SIDE, 0];
    for (let row = Math.max(0, low - Math.round(SIDE * FOOT)); row <= low; row++)
      for (let col = 0; col < SIDE; col++)
        if ((mask[row * SIDE + col] as number) > 128) {
          left = Math.min(left, col);
          right = Math.max(right, col + 1);
        }
    return { x: (left + right) / 2 / SIDE, y: (low + 1) / SIDE, w: (right - left) / SIDE };
  }

  /** Some are being read. */
  get busy(): boolean {
    return this.#reading > 0;
  }
  #reading = 0;

  /** Null for a picture with its ground, and while nothing is known. */
  #maskOf(n: BoardNode, doc: BoardDoc): Uint8Array | null {
    const lift = n.item?.lift;
    const item = lift && doc.itemOf(n);
    const src = item && this.#src(item, lift, SIDE);
    if (!src || !item) return null;
    const part = shownPart(n, n.item?.crop, item.width / Math.max(1, item.height));
    const key = `${src} ${[part.x, part.y, part.w, part.h].map((v) => v.toFixed(3)).join()}`;
    const known = this.#read.get(key);
    if (known !== undefined) return known;
    this.#read.set(key, null);
    const img = new Image();
    // Its pixels may be read only so (samples.ts).
    img.crossOrigin = "anonymous";
    img.src = src;
    this.#reading += 1;
    const read = () => {
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [SIDE, SIDE];
      const g = canvas.getContext("2d", { willReadFrequently: true });
      if (!g) return;
      const [w, h] = [img.naturalWidth, img.naturalHeight];
      g.drawImage(img, part.x * w, part.y * h, part.w * w, part.h * h, 0, 0, SIDE, SIDE);
      try {
        const { data } = g.getImageData(0, 0, SIDE, SIDE);
        this.#read.set(
          key,
          Uint8Array.from({ length: SIDE * SIDE }, (_, i) => data[i * 4 + 3] as number),
        );
      } catch {
        // Stays unread: its box counts.
      }
    };
    img
      .decode()
      .then(read)
      .catch(() => {})
      .finally(() => {
        this.#reading -= 1;
        this.#more();
      });
    return null;
  }
}
