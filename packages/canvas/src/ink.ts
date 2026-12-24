/**
 * Which ink words without a color of their own take on what lies under them. On the bare board and
 * on a frame that is the appearance's, as ever. A picture or a color is the same in both
 * appearances, and so is the ink on it: the light or the dark one, whichever reads better there.
 */

import { isPage, pageFoot } from "@squurl/api/page-card";
import { labOf, labOfRgb } from "./colors.ts";
import { intersects } from "./geometry.ts";
import type { BoardDoc, BoardItem, BoardNode, Box, NodeID } from "./model.ts";
import { SIZES } from "./text.ts";

export type Ink = "light" | "dark";

/** How light a picture is, from 0 to 255, in `SAMPLE` rows of as many, whatever its shape. */
export type Sample = Uint8Array;
export const SAMPLE = 64;
export type SampleOf = (item: BoardItem) => Sample | null;

/** A thing under the words, in the board's px from their corner. */
export interface Part extends Box {
  /** `null` is the appearance's own ink. */
  ink: Ink | null;
  /** It is light and dark by turns: the words need a soft shade to stand off from it. */
  soft: boolean;
}

export interface Inking {
  ink: Ink | null;
  /** Where the words leave one thing for another and no one ink reads on both: front to back. */
  parts: readonly Part[];
  /** Where they need a shade. */
  soft: readonly Part[];
}

export const PLAIN: Inking = { ink: null, parts: [], soft: [] };

/** Lightness of the two inks (`--sq-ref-grey-dark-text`, `--sq-ref-grey-900`). */
const LIGHT = 0.96;
const DARK = 0.2;
/** Light words carry further than the numbers say: on a middle tone they are the ones to take. */
const LEAN = 0.05;
/** So far apart in lightness, words read without effort; under the second, hardly. */
const ENOUGH = 0.42;
const POOR = 0.24;
/**
 * The other ink is taken only when it reads better by this much of lightness, so that a title and
 * the line under it seldom part.
 */
const CLEARLY = 0.05;
/**
 * Lighter than this, a ground carries the dark ink well and the light one badly, at less than 3 to
 * 1. Where so much of it is, the words are dark and need no help.
 */
const PALE = 0.64;
const MOSTLY = 0.8;
/** Where neither ink reads well everywhere, the light one is taken up to so much worse. */
const LEAN_SOFT = 1.8;

const farFrom = (light: number, ink: Ink) =>
  ink === "light" ? LIGHT - light + LEAN : light - DARK - LEAN;

/**
 * The ink for words over places so light, and whether some of them stay hard to read on. `own` is
 * the ink they would have anyway. `poor` is the share of places on which they may read poorly
 * before they need help.
 */
export function judge(
  places: readonly number[],
  own: Ink,
  poor: number,
): { ink: Ink; soft: boolean } {
  const pale = places.filter((l) => l > PALE).length;
  if (pale > 0 && pale >= places.length * MOSTLY) return { ink: "dark", soft: false };
  const read = (ink: Ink) => {
    let lack = 0;
    let hard = 0;
    for (const l of places) {
      const d = farFrom(l, ink);
      lack += Math.max(0, ENOUGH - d) ** 2;
      if (d < POOR) hard += 1;
    }
    const soft = hard > places.length * poor;
    return { ink, soft, lack: Math.sqrt(lack / Math.max(1, places.length)) };
  };
  const [light, dark] = [read("light"), read("dark")];
  const said = () => {
    // A dark shade around light words is hardly seen, a light one around dark words looks like fog.
    if (light.soft && dark.soft) return light.lack ** 2 < dark.lack ** 2 * LEAN_SOFT ? light : dark;
    if (light.soft !== dark.soft) return light.soft ? dark : light;
    const [mine, other] = own === "light" ? [light, dark] : [dark, light];
    return other.lack < mine.lack - CLEARLY ? other : mine;
  };
  const { ink, soft } = said();
  return { ink, soft };
}

/** The ink for a small mark over these pixels (`ImageData.data`), as `judge` finds it. */
export function inkOver(pixels: Uint8ClampedArray, own: Ink, poor: number) {
  const places: number[] = [];
  for (let i = 0; i < pixels.length; i += 4)
    places.push(labOfRgb(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0).light);
  return judge(places, own, poor);
}

/** A part of the board words can lie on, and nothing shows through. */
export interface Ground extends Box {
  /** How light it is at a point: null where it looks as the appearance does. */
  at(x: number, y: number): number | null;
}

const asBoard = (b: Box): Ground => ({ x: b.x, y: b.y, w: b.w, h: b.h, at: () => null });

export function groundsOf(n: BoardNode, doc: BoardDoc, sampleOf: SampleOf): Ground[] {
  if (n.color) {
    const { light } = labOf(n.color.color);
    return [{ x: n.x, y: n.y, w: n.w, h: n.h, at: () => light }];
  }
  if (n.frame) return [asBoard(n)];
  const item = doc.itemOf(n);
  if (!item || item.trashedAt !== undefined) return [];
  // A card of words has the appearance's own ground.
  if (item.width === 0 || item.kind === "note") return [asBoard(n)];
  const foot = isPage(item) ? pageFoot(n) : 0;
  const high = n.h - foot;
  const sample = sampleOf(item);
  const plain = item.color === undefined ? null : labOf(hexOf(item.color)).light;
  const crop = n.item?.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  // Cut evenly where the shapes differ, as `object-fit: cover`; a page shows its top.
  const [iw, ih] = [item.width * crop.w, item.height * crop.h];
  const fit = Math.min(iw / n.w, ih / high);
  const [sw, sh] = [(n.w * fit) / item.width, (high * fit) / item.height];
  const left = crop.x + (crop.w - sw) / 2;
  const top = foot > 0 ? 0 : crop.y + (crop.h - sh) / 2;
  const at = (part: number) => Math.min(SAMPLE - 1, Math.max(0, Math.floor(part * SAMPLE)));
  const picture: Ground = {
    x: n.x,
    y: n.y,
    w: n.w,
    h: high,
    at(x, y) {
      if (!sample) return plain;
      const col = at(left + ((x - n.x) / n.w) * sw);
      return (sample[at(top + ((y - n.y) / high) * sh) * SAMPLE + col] as number) / 255;
    },
  };
  if (foot === 0) return [picture];
  return [picture, asBoard({ x: n.x, y: n.y + high, w: n.w, h: foot })];
}

const hexOf = (rgb: number) => `#${rgb.toString(16).padStart(6, "0")}`;

/** Where words run in their box: a short line in a wide one leaves a part of it bare. */
export function runOf(n: BoardNode, h: number): Box {
  const t = n.text;
  if (!t) return n;
  const { font } = SIZES[t.size];
  let longest = 0;
  for (const line of t.text.split("\n")) longest = Math.max(longest, line.length);
  // Rather short than long: what lies beside the words says nothing of how they read.
  const w = Math.min(n.w, longest * font * 0.47);
  const share = { left: 0, center: 0.5, right: 1 }[t.align];
  return { x: n.x + (n.w - w) * share, y: n.y, w, h };
}

/** The most places looked at under one text. */
const COLS = 16;
const ROWS = 6;

/** The ink of words of a size, which run in `box`, on these things from front to back. */
export function inkOn(box: Box, font: number, under: readonly Ground[], own: Ink): Inking {
  if (under.length === 0) return PLAIN;
  const cols = Math.min(COLS, Math.max(2, Math.round(box.w / (font / 4))));
  const rows = Math.min(ROWS, Math.max(2, Math.round(box.h / (font / 4))));
  // What shows at each place is the thing in front.
  const seen = under.map(() => ({ places: [] as number[], own: 0 }));
  let bare = 0;
  for (let r = 0; r < rows; r++) {
    const y = box.y + ((r + 0.5) / rows) * box.h;
    for (let c = 0; c < cols; c++) {
      const x = box.x + ((c + 0.5) / cols) * box.w;
      const i = under.findIndex((g) => x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h);
      const light = under[i]?.at(x, y) ?? null;
      const there = seen[i];
      if (light !== null) there?.places.push(light);
      else {
        bare += 1;
        if (there) there.own += 1;
      }
    }
  }
  const all = seen.flatMap((s) => s.places);
  if (all.length === 0) return PLAIN;
  // Thin strokes are lost on less.
  const poor = font < SIZES.l.font ? 0.05 : 0.12;
  const one = bare === 0 ? judge(all, own, poor) : null;
  const parts = seen.flatMap(({ places, own: asBoard }, i): Part[] => {
    if (places.length + asBoard === 0) return [];
    const said =
      places.length === 0
        ? { ink: null, soft: false }
        : one && !one.soft
          ? one
          : judge(places, own, poor);
    const { x, y, w, h } = under[i] as Ground;
    return [{ x: x - box.x, y: y - box.y, w, h, ...said }];
  });
  const soft = parts.filter((p) => p.soft);
  const [first] = parts;
  if (first && bare === 0 && parts.every((p) => p.ink === first.ink))
    return { ink: first.ink, parts: [], soft };
  return { ink: null, parts, soft };
}

const CELL = 512;
/** A thing over more cells than this is looked at for every text instead. */
const MOST_CELLS = 256;

interface Places {
  at: ReadonlyMap<NodeID, number>;
  cells: ReadonlyMap<string, readonly NodeID[]>;
  wide: readonly NodeID[];
}

/** What words can lie on, by where it is: a board may hold thousands of either. */
export class Grounds {
  readonly doc: BoardDoc;
  /** Made when first asked for. Null where all there is looks as the appearance does. */
  #places: Places | null | undefined;

  constructor(doc: BoardDoc) {
    this.doc = doc;
  }

  /**
   * What lies under a text whose words run in `box`, front to back. New words are in front, and so
   * is what stands over the whole board (`null`).
   */
  under(id: NodeID | null, box: Box): BoardNode[] {
    if (this.#places === undefined) this.#places = placesOn(this.doc);
    const places = this.#places;
    if (!places) return [];
    const at = (n: NodeID) => places.at.get(n) ?? Number.POSITIVE_INFINITY;
    const near = new Set(places.wide);
    for (const key of cellsOf(box) ?? []) for (const n of places.cells.get(key) ?? []) near.add(n);
    return [...near]
      .filter((n) => id === null || at(n) < at(id))
      .sort((a, b) => at(b) - at(a))
      .map((n) => this.doc.get(n) as BoardNode)
      .filter((n) => intersects(n, box));
  }
}

function placesOn(doc: BoardDoc): Places | null {
  let plain = true;
  for (const n of doc.nodes.values()) if (n.item || n.color) plain = false;
  if (plain) return null;
  const cells = new Map<string, NodeID[]>();
  const wide: NodeID[] = [];
  for (const id of doc.paint) {
    const n = doc.get(id) as BoardNode;
    if (!n.item && !n.color && !n.frame) continue;
    const keys = cellsOf(n);
    if (!keys) wide.push(id);
    for (const key of keys ?? []) {
      const there = cells.get(key);
      if (there) there.push(id);
      else cells.set(key, [id]);
    }
  }
  return { at: new Map(doc.paint.map((id, i) => [id, i])), cells, wide };
}

/** The cells a box touches; null when they are too many to name. */
function cellsOf(b: Box): string[] | null {
  const from = (v: number) => Math.floor(v / CELL);
  const [left, right, top, bottom] = [from(b.x), from(b.x + b.w), from(b.y), from(b.y + b.h)];
  if ((right - left + 1) * (bottom - top + 1) > MOST_CELLS) return null;
  const keys: string[] = [];
  for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) keys.push(`${x} ${y}`);
  return keys;
}
