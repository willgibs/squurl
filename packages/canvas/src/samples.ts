/**
 * How light the pictures under words are. Each is read once from a small file of it, and only when
 * words without a color of their own lie on it: nothing here is done while something moves.
 */

import { labOf } from "./colors.ts";
import { SAMPLE, type Sample } from "./ink.ts";
import type { BoardItem } from "./model.ts";

/** Pictures being read at once. */
const AT_ONCE = 8;

export class Samples {
  /** By address; null when it could not be read. */
  readonly #read = new Map<string, Sample | null>();
  readonly #waiting = new Map<string, BoardItem>();
  readonly #reading = new Set<string>();
  readonly #small: (item: BoardItem) => string | null;
  /** Some more have been read. */
  readonly #more: () => void;

  constructor(small: (item: BoardItem) => string | null, more: () => void) {
    this.#small = small;
    this.#more = more;
  }

  /** Null until it is read, and for good when it cannot be: its recorded color has to do. */
  readonly of = (item: BoardItem): Sample | null => {
    const src = this.#small(item);
    if (!src) return null;
    const read = this.#read.get(src);
    if (read === undefined && !this.#reading.has(src)) {
      this.#waiting.set(src, item);
      this.#next();
    }
    return read ?? null;
  };

  get busy(): boolean {
    return this.#reading.size > 0;
  }

  /** What could not be read may be there now. */
  again(): void {
    for (const [src, read] of this.#read) if (!read) this.#read.delete(src);
  }

  #next(): void {
    for (const [src, item] of this.#waiting) {
      if (this.#reading.size >= AT_ONCE) return;
      this.#waiting.delete(src);
      this.#reading.add(src);
      void sampleFrom(src, item.color).then((sample) => {
        this.#reading.delete(src);
        this.#read.set(src, sample);
        this.#next();
        this.#more();
      });
    }
  }
}

async function sampleFrom(src: string, color = 0xffffff): Promise<Sample | null> {
  try {
    const img = new Image();
    // The app serves pictures from an address of their own, whose pixels a page may read only so.
    img.crossOrigin = "anonymous";
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE;
    canvas.height = SAMPLE;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    // What is clear in it shows its color, as on the board.
    g.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
    g.fillRect(0, 0, SAMPLE, SAMPLE);
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, SAMPLE, SAMPLE);
    const { data } = g.getImageData(0, 0, SAMPLE, SAMPLE);
    const out = new Uint8Array(SAMPLE * SAMPLE);
    for (let i = 0; i < out.length; i++) {
      const [r = 0, gr = 0, b = 0] = data.subarray(i * 4, i * 4 + 3);
      out[i] = Math.round(lightOf(r, gr, b) * 255);
    }
    return out;
  } catch {
    return null;
  }
}

const known = new Map<number, number>();
/** `labOf`, kept for colors alike to the eye: a picture has four thousand places. */
function lightOf(r: number, g: number, b: number): number {
  const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
  let light = known.get(key);
  if (light === undefined) {
    light = labOf(`#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`).light;
    if (known.size > 20000) known.clear();
    known.set(key, light);
  }
  return light;
}
