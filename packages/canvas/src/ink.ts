/**
 * Which ink words without a color of their own take on what lies under them. On the bare board and
 * on a frame that is the appearance's, as ever. A picture or a color is the same in both
 * appearances, and so is the ink on it: the light or the dark one, whichever reads better there.
 */

import { isPage, pageFoot } from "@squurl/api/page-card";
import { labOf } from "./colors.ts";
import { intersects } from "./geometry.ts";
import type { BoardDoc, BoardNode, Box } from "./model.ts";
import { SIZES } from "./text.ts";

export type Ink = "light" | "dark";

/** How light a picture is, from 0 to 1, in `SAMPLE` rows of as many, whatever its shape. */
export type Sample = Float32Array;
export const SAMPLE = 64;

/** A part of the words, in the board's px from their corner, that has its own ink. */
export interface Part extends Box {
  ink: Ink | null;
}

/** `null` is the appearance's own ink. */
export interface Inking {
  ink: Ink | null;
  /** Where the words leave one thing for another, and no one ink reads on both: front to back. */
  parts: readonly Part[];
  /** What is under them is light and dark by turns: they need help to stand off from it. */
  soft: boolean;
}

export const PLAIN: Inking = { ink: null, parts: [], soft: false };

/** Lightness of the two inks (`--sq-ref-grey-dark-text`, `--sq-ref-grey-900`). */
const LIGHT = 0.96;
const DARK = 0.2;
/** Light words carry further than the numbers say: on a middle tone they are the ones to take. */
const LEAN = 0.05;
/** So far apart in lightness, words read without effort; under the second, hardly. */
const ENOUGH = 0.42;
const POOR = 0.24;
/** The share of what is under the words on which they may read poorly before they need help. */
const POOR_SHARE = 0.12;
/** Where neither ink reads well everywhere, the light one is taken up to so much worse. */
const LEAN_SOFT = 3;

const farFrom = (light: number, ink: Ink) =>
  ink === "light" ? LIGHT - light + LEAN : light - DARK - LEAN;

/** The ink for words over places so light, and whether some of them stay hard to read on. */
export function judge(places: readonly number[]): { ink: Ink; soft: boolean } {
  const read = (ink: Ink) => {
    let lack = 0;
    let far = 0;
    let poor = 0;
    for (const l of places) {
      const d = farFrom(l, ink);
      lack += Math.max(0, ENOUGH - d) ** 2;
      far += d;
      if (d < POOR) poor += 1;
    }
    return { ink, lack, far, soft: poor > places.length * POOR_SHARE };
  };
  const [light, dark] = [read("light"), read("dark")];
  // A dark shade around light words is hardly seen, a light one around dark words looks like fog.
  if (light.soft && dark.soft) return light.lack < dark.lack * LEAN_SOFT ? light : dark;
  if (light.lack !== dark.lack) return light.lack < dark.lack ? light : dark;
  return light.far >= dark.far ? light : dark;
}

/** A part of the board words can lie on, and nothing shows through. */
export interface Ground extends Box {
  /** How light it is at a point: null where it looks as the appearance does. */
  at(x: number, y: number): number | null;
}

const asBoard = (b: Box): Ground => ({ x: b.x, y: b.y, w: b.w, h: b.h, at: () => null });

export function groundsOf(
  n: BoardNode,
  doc: BoardDoc,
  sampleOf: (n: BoardNode) => Sample | null,
): Ground[] {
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
  const sample = sampleOf(n);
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
      return sample[at(top + ((y - n.y) / high) * sh) * SAMPLE + col] as number;
    },
  };
  if (foot === 0) return [picture];
  return [picture, asBoard({ x: n.x, y: n.y + high, w: n.w, h: foot })];
}

const hexOf = (rgb: number) => `#${rgb.toString(16).padStart(6, "0")}`;

/** Where the words run in their box: a short line in a wide one leaves a part of it bare. */
export function runOf(n: BoardNode, h: number): Box {
  const t = n.text;
  if (!t) return n;
  const { font } = SIZES[t.size];
  const longest = Math.max(...t.text.split("\n").map((line) => line.length));
  const w = Math.min(n.w, longest * font * 0.56 + font);
  const share = { left: 0, center: 0.5, right: 1 }[t.align];
  return { x: n.x + (n.w - w) * share, y: n.y, w, h };
}

/** The most places looked at under one text. */
const COLS = 24;
const ROWS = 12;

/** The ink of words in `box` on these things, front to back. */
export function inkOn(box: Box, font: number, under: readonly Ground[]): Inking {
  if (under.length === 0) return PLAIN;
  const cols = Math.min(COLS, Math.max(2, Math.round(box.w / (font / 2))));
  const rows = Math.min(ROWS, Math.max(2, Math.round(box.h / (font / 2))));
  // What shows at each place is the thing in front.
  const seen = under.map(() => ({ places: [] as number[], own: 0 }));
  let own = 0;
  for (let r = 0; r < rows; r++) {
    const y = box.y + ((r + 0.5) / rows) * box.h;
    for (let c = 0; c < cols; c++) {
      const x = box.x + ((c + 0.5) / cols) * box.w;
      const i = under.findIndex((g) => x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h);
      const there = seen[i];
      const light = under[i]?.at(x, y) ?? null;
      if (light === null) own += 1;
      if (light !== null) there?.places.push(light);
      else if (there) there.own += 1;
    }
  }
  const all = seen.flatMap((s) => s.places);
  if (all.length === 0) return PLAIN;
  const shows = seen.filter((s) => s.places.length + s.own > 0);
  if (own === 0) {
    const one = judge(all);
    if (!one.soft || shows.length === 1) return { ...one, parts: [] };
  }
  let soft = false;
  const parts = seen.flatMap(({ places, own }, i): Part[] => {
    if (places.length + own === 0) return [];
    const said = places.length === 0 ? null : judge(places);
    if (said?.soft) soft = true;
    const { x, y, w, h } = under[i] as Ground;
    return [{ x: x - box.x, y: y - box.y, w, h, ink: said?.ink ?? null }];
  });
  return { ink: null, parts, soft };
}

/** What lies under a text, front to back. */
export function groundsUnder(
  n: BoardNode,
  box: Box,
  doc: BoardDoc,
  sampleOf: (n: BoardNode) => Sample | null,
): Ground[] {
  const out: Ground[] = [];
  const { paint } = doc;
  for (let i = paint.indexOf(n.id) - 1; i >= 0; i--) {
    const g = doc.get(paint[i] as BoardNode["id"]) as BoardNode;
    if (g.text || g.arrow || !intersects(g, box)) continue;
    out.push(...groundsOf(g, doc, sampleOf));
  }
  return out;
}
