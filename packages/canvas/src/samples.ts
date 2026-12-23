/**
 * How light the pictures under words are. Each is read once from a small file of it, and only when
 * words without a color of their own lie on it: nothing here is done while something moves.
 */

import { labOfRgb } from "./colors.ts";
import { SAMPLE, type Sample } from "./ink.ts";
import type { BoardItem } from "./model.ts";

/** Pictures loaded at once. */
const AT_ONCE = 24;
/**
 * Pictures read together, in a square of so many a side. Each reading waits for all the page has to
 * draw, and one of many takes longer than a frame.
 */
const ACROSS = 4;
/** One slow to load holds the others up no longer than this. */
const PATIENCE_MS = 100;

interface Loaded {
  src: string;
  img: HTMLImageElement;
  color: number;
}

export class Samples {
  /** By address; null when it could not be read. */
  readonly #read = new Map<string, Sample | null>();
  readonly #waiting = new Map<string, number>();
  readonly #loading = new Set<string>();
  #loaded: Loaded[] = [];
  #soon: ReturnType<typeof setTimeout> | undefined;
  #waits = false;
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
    if (read === undefined && !this.#loading.has(src) && !this.#loaded.some((l) => l.src === src)) {
      this.#waiting.set(src, item.color ?? 0xffffff);
      this.#next();
    }
    return read ?? null;
  };

  get busy(): boolean {
    return this.#loading.size + this.#loaded.length > 0;
  }

  /** Nothing is read while the page has more to do: a board that opens, a view that moves. */
  set waits(on: boolean) {
    if (on === this.#waits) return;
    this.#waits = on;
    if (on) return;
    this.#next();
    if (this.#loaded.length > 0) this.#ready();
  }

  /** What could not be read may be there now. */
  again(): void {
    for (const [src, read] of this.#read) if (!read) this.#read.delete(src);
  }

  #next(): void {
    if (this.#waits) return;
    for (const [src, color] of this.#waiting) {
      if (this.#loading.size >= AT_ONCE) return;
      this.#waiting.delete(src);
      this.#loading.add(src);
      const img = new Image();
      // The app serves pictures from an address of their own, whose pixels a page may read only so.
      img.crossOrigin = "anonymous";
      img.src = src;
      img
        .decode()
        .then(
          () => void this.#loaded.push({ src, img, color }),
          () => void this.#read.set(src, null),
        )
        .then(() => {
          this.#loading.delete(src);
          this.#next();
          this.#ready();
        });
    }
  }

  #ready(): void {
    if (this.#waits || (this.#loaded.length === 0 && this.#loading.size > 0)) return;
    if (this.#loading.size === 0 || this.#loaded.length >= ACROSS ** 2) this.#take();
    else this.#soon ??= setTimeout(() => this.#take(), PATIENCE_MS);
  }

  #take(): void {
    clearTimeout(this.#soon);
    this.#soon = undefined;
    if (this.#waits) return;
    const taken = this.#loaded.splice(0, ACROSS ** 2);
    const samples = samplesOf(taken);
    for (const [i, { src }] of taken.entries()) this.#read.set(src, samples?.[i] ?? null);
    // The page gets its turn between two portions.
    if (this.#loaded.length > 0) this.#soon = setTimeout(() => this.#take());
    this.#more();
  }
}

/** Null where the page cannot read what it drew. */
function samplesOf(pictures: readonly Loaded[]): Sample[] | null {
  const across = Math.min(ACROSS, pictures.length);
  const sheet = document.createElement("canvas");
  sheet.width = across * SAMPLE;
  sheet.height = Math.ceil(pictures.length / ACROSS) * SAMPLE;
  const g = sheet.getContext("2d", { willReadFrequently: true });
  if (!g || pictures.length === 0) return null;
  g.imageSmoothingQuality = "high";
  const at = (i: number) => [(i % ACROSS) * SAMPLE, Math.floor(i / ACROSS) * SAMPLE] as const;
  try {
    for (const [i, { img, color }] of pictures.entries()) {
      // What is clear in it shows its color, as on the board.
      g.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
      g.fillRect(...at(i), SAMPLE, SAMPLE);
      g.drawImage(img, ...at(i), SAMPLE, SAMPLE);
    }
    const { data } = g.getImageData(0, 0, sheet.width, sheet.height);
    return pictures.map((_, i) => {
      const [left, top] = at(i);
      return Uint8Array.from({ length: SAMPLE * SAMPLE }, (_, k) => {
        const p = ((top + Math.floor(k / SAMPLE)) * sheet.width + left + (k % SAMPLE)) * 4;
        const { light } = labOfRgb(data[p] ?? 0, data[p + 1] ?? 0, data[p + 2] ?? 0);
        return Math.round(light * 255);
      });
    });
  } catch {
    return null;
  }
}
