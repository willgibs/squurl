// The mock's stand-in for picture analysis ("Picture analysis"): a palette worked
// out from the item's colour by a fixed rule, and text taken from a PNG's "Squurl text" tEXt chunk
// or from the invented texts of a few sample items, and labels taken from a
// "Squurl labels" chunk or written by hand for those sample items. Nothing here looks at pixels:
// the sample labels illustrate, they are not claimed to be true of the generated pictures.

import { colorPlace, NO_COLOR } from "@squurl/api/color-order";
import { removeInvisible } from "@squurl/api/invisible";
import { IMAGE_TEXT_MAX } from "@squurl/api/limits";
import { isPage } from "@squurl/api/page-card";
import type { AnalysisState, ImageText, ItemID, ItemKind, PaletteEntry } from "@squurl/api/types";
import type { GivenReading } from "./fixtures.ts";
import { contentHash, textBytes } from "./ids.ts";
import type { ItemRow, Tables } from "./store.ts";

/** The tEXt keyword the mock reads a picture's text from. */
export const MOCK_TEXT_KEYWORD = "Squurl text";

/** The tEXt keyword the mock reads a picture's labels from, comma-separated. */
export const MOCK_LABELS_KEYWORD = "Squurl labels";

/** The tEXt keyword the mock reads a picture's palette from. */
export const MOCK_PALETTE_KEYWORD = "Squurl palette";

/** At most this many labels on one item, each at most LABEL_MAX code points (the contract's). */
const LABELS_MAX = 12;
const LABEL_MAX = 64;

export const isPdf = (row: ItemRow): boolean => row.mime === "application/pdf";

/**
 * Kinds with a still picture of their own; a link has one when it carries its page's (`isPage`), a
 * PDF when its first page can be shown.
 */
const PICTURE_KINDS: ReadonlySet<ItemKind> = new Set(["image", "gif", "video"]);

/** Whether an item has a picture to read. */
export function isRead(row: ItemRow): boolean {
  return (
    isPage(row) || ((PICTURE_KINDS.has(row.kind) || isPdf(row)) && row.ingest !== "no_preview")
  );
}

interface Reading {
  state: AnalysisState;
  /**
   * Revealed when the reading is done; empty when the picture holds no text. Already cut to
   * IMAGE_TEXT_MAX code points, so the mock never holds more text than the contract returns.
   */
  text: string;
  truncated: boolean;
  /** Code points of the whole text before the cut (imageTextLength). */
  length: number;
  languages: string[];
  /** What the picture shows, revealed when the reading is done; empty when nothing passed. */
  labels: string[];
  /** A PNG's pixels: two files with the same pixels get the same palette, as on the Swift core. */
  pixels?: string;
  /** A palette given with the item (MockOptions.library, `pngPalette`), in place of the rule's. */
  palette?: PaletteEntry[];
  /** Its distance to other items, measured by the Swift core and given with the library. */
  apart?: ReadonlyMap<ItemID, number>;
  /** Its place in the order `by_likeness`, worked out by the Swift core and given with the library. */
  likeness?: number;
}

/** The pictures without a given place in the order `by_likeness` begin here: past any that has one. */
const AFTER_GIVEN = 1_000_000;

/** A reading of `text` in `languages`, cut once to the contract's limit. */
function reading(
  state: AnalysisState,
  text: string,
  languages: string[],
  labels: string[],
): Reading {
  return { state, ...cutText(text), length: Array.from(text).length, languages, labels };
}

/** Shares for 3, 4 and 5 colours; each adds up to 1000, the largest first. */
const SHARES: Record<number, number[]> = {
  3: [560, 290, 150],
  4: [480, 260, 160, 100],
  5: [420, 240, 160, 110, 70],
};

const channels = (c: number): [number, number, number] => [
  (c >> 16) & 255,
  (c >> 8) & 255,
  c & 255,
];
const rgb = ([r, g, b]: number[]): number =>
  (Math.round(r as number) << 16) | (Math.round(g as number) << 8) | Math.round(b as number);
const mix = (c: number, to: number, t: number): number => {
  const a = channels(c);
  const b = channels(to);
  return rgb(a.map((v, i) => v + ((b[i] as number) - v) * t));
};

/**
 * The palette rule: the item's colour first, then a darker shade, a lighter tint, its channels
 * turned (r, g, b to g, b, r) and greyed, and a neutral of its lightness; 3 to 5 entries
 * (3 plus the colour modulo 3), fewer when two of them are the same colour.
 */
export function mockPalette(color: number): PaletteEntry[] {
  const [r, g, b] = channels(color);
  const grey = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  const colors = [
    color,
    mix(color, 0x000000, 0.45),
    mix(color, 0xffffff, 0.5),
    mix(rgb([g, b, r]), 0x808080, 0.4),
    rgb([grey, grey, grey]),
  ];
  const shares = SHARES[3 + (color % 3)] as number[];
  // A palette never holds the same colour twice: equal colours (a pure black or white item's
  // shade or tint) are merged and their shares added, the largest first.
  const merged: PaletteEntry[] = [];
  for (const [i, share] of shares.entries()) {
    const entry = merged.find((e) => e.color === colors[i]);
    if (entry) entry.share += share;
    else merged.push({ color: colors[i] as number, share });
  }
  return merged.sort((a, b) => b.share - a.share);
}

/**
 * The mock's stand-in for how far apart two pictures look (items.similar): the distance between
 * the share-weighted mean colors of their palettes, scaled so black to white is 2, to four
 * decimal places. Equal palettes give 0. The Swift core compares the pictures' vectors instead;
 * the sample library brings those distances with it (`GivenLibrary.apart`).
 */
export function paletteDistance(a: PaletteEntry[], b: PaletteEntry[]): number {
  const mean = (palette: PaletteEntry[]): number[] => {
    const sum = [0, 0, 0];
    let total = 0;
    for (const { color, share } of palette) {
      for (const [i, v] of channels(color).entries()) sum[i] = (sum[i] as number) + v * share;
      total += share;
    }
    return sum.map((v) => v / Math.max(total, 1));
  };
  const [x, y] = [mean(a), mean(b)];
  const apart = Math.hypot(...x.map((v, i) => v - (y[i] as number)));
  return Math.round((2 * apart * 10_000) / Math.hypot(255, 255, 255)) / 10_000;
}

/** At most IMAGE_TEXT_MAX code points, cut at the end of the last whole line that fits. */
export function cutText(text: string): { text: string; truncated: boolean } {
  const points = Array.from(text);
  if (points.length <= IMAGE_TEXT_MAX) return { text, truncated: false };
  const head = points.slice(0, IMAGE_TEXT_MAX).join("");
  if (points[IMAGE_TEXT_MAX] === "\n") return { text: head, truncated: true };
  const end = head.lastIndexOf("\n");
  return { text: end > 0 ? head.slice(0, end) : head, truncated: true };
}

/** Latin-1 bytes as a string, one byte at a time (no spread, so any length is safe). */
function latin1(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

/**
 * The text of a PNG's `Squurl text` tEXt chunk (Latin-1), or "" when it has none. A test
 * affordance of the mock only: the Swift core reads pixels.
 */
export function pngText(bytes: Uint8Array): string {
  return pngChunk(bytes, MOCK_TEXT_KEYWORD).replace(/\r\n?/g, "\n").trim();
}

/**
 * The labels of a PNG's `Squurl labels` tEXt chunk (Latin-1, comma-separated): each without the
 * characters nobody can see (`@squurl/api/invisible`), cut to 64 code points and trimmed, empty
 * ones dropped, at most 12 in the order given. A test affordance of
 * the mock only, like `pngText`.
 */
export function pngLabels(bytes: Uint8Array): string[] {
  return pngChunk(bytes, MOCK_LABELS_KEYWORD)
    .split(",")
    .map((label) => Array.from(removeInvisible(label)).slice(0, LABEL_MAX).join("").trim())
    .filter((label) => label.length > 0)
    .slice(0, LABELS_MAX);
}

/**
 * The palette of a PNG's `Squurl palette` tEXt chunk (`BA6C73 900, 101010 100`: a color and its
 * share in thousandths), or undefined when it has none. With it a scenario gives the mock the
 * palette the Swift core finds in the pixels. A test affordance of the mock only, like `pngText`.
 */
export function pngPalette(bytes: Uint8Array): PaletteEntry[] | undefined {
  return paletteIn(pngChunk(bytes, MOCK_PALETTE_KEYWORD));
}

/** The same of a PDF's first page, from a line of the file: `%Squurl palette: BA6C73 900, ...`. */
export function pdfPalette(bytes: Uint8Array): PaletteEntry[] | undefined {
  return paletteIn(new RegExp(`%${MOCK_PALETTE_KEYWORD}: (.*)`).exec(latin1(bytes))?.[1] ?? "");
}

function paletteIn(text: string): PaletteEntry[] | undefined {
  const entries = text.matchAll(/([0-9A-F]{6}) (\d{1,4})/g);
  const palette = [...entries].map(([, color, share]) => ({
    color: Number.parseInt(color as string, 16),
    share: Number(share),
  }));
  return palette.length ? palette : undefined;
}

/**
 * The text of the first tEXt chunk with this keyword, or "" when there is none. It reads only
 * inside `bytes` (a chunk whose length runs past the end is cut there), always moves forward, and
 * stops at IEND.
 */
function pngChunk(bytes: Uint8Array, keyword: string): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at);
    const type = latin1(bytes.subarray(at + 4, at + 8));
    if (type === "IEND") break;
    if (type === "tEXt") {
      const data = bytes.subarray(at + 8, Math.min(at + 8 + length, bytes.length));
      const zero = data.indexOf(0);
      // A tEXt keyword is 1 to 79 bytes.
      if (zero >= 1 && zero <= 79 && latin1(data.subarray(0, zero)) === keyword) {
        return latin1(data.subarray(zero + 1));
      }
    }
    at += 12 + length;
  }
  return "";
}

/** A PNG's pixels (IHDR and IDAT chunks, not text chunks) hashed, or "" when it has none. */
export function pngPixels(bytes: Uint8Array): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pixels = "";
  for (let at = 8; at + 12 <= bytes.length; at += 12 + view.getUint32(at)) {
    const type = latin1(bytes.subarray(at + 4, at + 8));
    if (type === "IHDR" || type === "IDAT")
      pixels += latin1(bytes.subarray(at, at + 12 + view.getUint32(at)));
  }
  return pixels && contentHash(textBytes(pixels));
}

/**
 * Invented texts for the newest sample images (original words, written for Squurl), with labels
 * chosen by hand from the Mac classifier's own list (underscores read as spaces).
 */
const SAMPLE_TEXTS: { text: string; languages: string[]; labels: string[] }[] = [
  {
    text: "OPEN STUDIO\nSaturday the fourteenth\nKiln yard, north gate\nDoors at ten",
    languages: ["en"],
    labels: ["sign"],
  },
  {
    text: "Marché du soir\nfruits, fleurs, pain chaud\njusqu'à vingt et une heures",
    languages: ["fr"],
    labels: ["sign"],
  },
  {
    text: "LINEN & OCHRE\nA small catalogue of quiet colours\nVolume three",
    languages: ["en"],
    labels: ["book", "textile"],
  },
  {
    text: "SIGNAL/NOISE\nposter series one to twelve\nprinted in two inks",
    languages: ["en"],
    labels: ["printed page"],
  },
  {
    text: "Lantern Ferry\nboats leave every hour\nlast crossing 23:40",
    languages: ["en"],
    labels: ["printed page"],
  },
];

export class MockAnalysis {
  private readonly readings = new Map<ItemID, Reading>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * @param manual true: pending readings finish only when `finish` is called (tests drive the
   * tick); false: they finish on a timer right after the add, as the mock's other derived data.
   * @param emit announces items that left pending.
   */
  constructor(
    private readonly tables: Tables,
    private readonly manual: boolean,
    private readonly emit: (itemIds: ItemID[]) => void,
    /** Whether an item's picture is still to be made: none is read before that. */
    private readonly waits: (id: ItemID) => boolean,
  ) {}

  /** Drops what was read from an item deleted forever. */
  forget(id: ItemID): void {
    this.readings.delete(id);
  }

  /**
   * Seeded items are read already; the newest sample images in the library carry the texts. A
   * library given whole (`given`) carries its own readings instead.
   */
  seed(given?: Map<ItemID, GivenReading>): void {
    if (given) {
      for (const [id, { palette, text, languages, labels, apart, likeness }] of given) {
        this.readings.set(id, {
          ...reading("done", text, languages, labels),
          ...(palette ? { palette } : {}),
          ...(apart ? { apart } : {}),
          ...(likeness === undefined ? {} : { likeness }),
        });
      }
      return;
    }
    const pictures = [...this.tables.item.values()]
      .filter(isRead)
      .sort((a, b) => b.addedAt - a.addedAt);
    let images = 0;
    for (const row of pictures) {
      const shown = row.trashedAt === undefined && row.hiddenAt === undefined;
      const sample = row.kind === "image" && shown ? SAMPLE_TEXTS[images++] : undefined;
      const { text = "", languages = [], labels = [] } = sample ?? {};
      this.readings.set(row.id, reading("done", text, languages, labels));
    }
  }

  /**
   * An item's reading. One made of a picture that a link no longer carries counts for nothing; it
   * is kept, for an undo that brings the picture back.
   */
  private of(id: ItemID): Reading | undefined {
    const row = this.tables.item.get(id);
    return row && isRead(row) ? this.readings.get(id) : undefined;
  }

  /**
   * A new item: pending when it has a picture (failed when the mock could not measure it). `read`: its
   * palette, where somebody has read that from its pixels.
   */
  begin(row: ItemRow, file?: Uint8Array, read?: PaletteEntry[]): void {
    // As the real core: a video it cannot read but keeps by its name has no picture to read.
    if (!isRead(row)) return;
    // No text is read from the picture of a PDF's page: its words are on its pages (`MockPages`).
    const bytes = isPdf(row) ? undefined : file;
    const palette = read ?? (file && (isPdf(row) ? pdfPalette(file) : pngPalette(file)));
    const text = bytes ? pngText(bytes) : "";
    const state = row.width > 0 && row.height > 0 ? "pending" : "failed";
    const pixels = bytes ? pngPixels(bytes) : "";
    const labels = bytes ? pngLabels(bytes) : [];
    this.readings.set(row.id, {
      ...reading(state, text, text ? ["en"] : [], labels),
      pixels,
      ...(palette ? { palette } : {}),
    });
    if (state === "pending" && !this.manual && this.timer === undefined) {
      this.timer = setTimeout(() => this.finish(), 0);
    }
  }

  /** Finishes every pending reading of an item that still exists; returns their ids. */
  finish(): ItemID[] {
    clearTimeout(this.timer);
    this.timer = undefined;
    const done: ItemID[] = [];
    for (const [id, reading] of this.readings) {
      if (reading.state !== "pending" || !this.tables.item.has(id) || this.waits(id)) continue;
      reading.state = "done";
      done.push(id);
    }
    if (done.length) this.emit(done);
    return done;
  }

  pendingCount(): number {
    let n = 0;
    for (const id of this.readings.keys()) if (this.of(id)?.state === "pending") n++;
    return n;
  }

  /** The derived fields `Item` carries. */
  fields(row: ItemRow): {
    palette?: PaletteEntry[];
    analysis?: AnalysisState;
    imageTextLength?: number;
    labels?: string[];
  } {
    const reading = this.of(row.id);
    if (!reading) return {};
    if (reading.state !== "done") return { analysis: reading.state };
    return {
      // An item the mock gave no colour gets one from its content, the same on every run.
      palette:
        reading.palette?.map((entry) => ({ ...entry })) ??
        mockPalette(
          row.color ??
            Number.parseInt(
              contentHash(textBytes(reading.pixels || row.contentKey)).slice(0, 6),
              16,
            ),
        ),
      analysis: "done",
      imageTextLength: reading.length,
      labels: [...reading.labels],
    };
  }

  /** The palette of a picture no item has, by its content. */
  paletteOf(contentKey: string): PaletteEntry[] {
    return mockPalette(Number.parseInt(contentHash(textBytes(contentKey)).slice(0, 6), 16));
  }

  /** How far apart two pictures look, where the library came with that; else undefined. */
  measuredDistance(a: ItemID, b: ItemID): number | undefined {
    return this.readings.get(a)?.apart?.get(b);
  }

  /**
   * A picture's place in the order `by_likeness`: the one the library came with. The mock sees no
   * likeness in any other, and gathers those by color after them. What has no picture that was read
   * comes last.
   */
  likenessPlace(row: ItemRow): number {
    const place = this.readings.get(row.id)?.likeness;
    if (place !== undefined) return place;
    const color = colorPlace(this.fields(row).palette);
    return (color === NO_COLOR ? 2 : 1) * AFTER_GIVEN + color;
  }

  /** What a search reads as the picture's labels, once the reading is done. */
  searchLabels(id: ItemID): string[] {
    const reading = this.of(id);
    return reading?.state === "done" ? reading.labels : [];
  }

  /** The text a search reads, once the reading is done. */
  searchText(id: ItemID): string | undefined {
    const reading = this.of(id);
    return reading?.state === "done" && reading.text ? reading.text : undefined;
  }

  /** One id's answer for items.imageText. */
  answer(id: ItemID): ImageText | "pending" | "none" {
    const reading = this.of(id);
    if (reading?.state === "pending") return "pending";
    if (reading?.state !== "done" || !reading.text) return "none";
    return { id, text: reading.text, truncated: reading.truncated, languages: reading.languages };
  }
}
