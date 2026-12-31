/**
 * Which ink words without a color of their own take on what lies under them. On the bare board and
 * on a frame that is the appearance's, as ever. A picture or a color is the same in both
 * appearances, and so is the ink on it: the light or the dark one, whichever reads better there.
 */

import { isPage, pageFoot } from "@squurl/api/page-card";
import { type Arrow, barbsOf, headOf, lengthOf, type Piece, pointOn } from "./arrow.ts";
import { labOf, labOfRgb } from "./colors.ts";
import { intersects } from "./geometry.ts";
import type { BoardDoc, BoardItem, BoardNode, Box, NodeID, Point } from "./model.ts";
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
  least = POOR,
): { ink: Ink; soft: boolean } {
  const pale = places.filter((l) => l > PALE).length;
  if (pale > 0 && pale >= places.length * MOSTLY) return { ink: "dark", soft: false };
  const read = (ink: Ink) => {
    let lack = 0;
    let hard = 0;
    for (const l of places) {
      const d = farFrom(l, ink);
      lack += Math.max(0, ENOUGH - d) ** 2;
      if (d < least) hard += 1;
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

const linear = (v: number) =>
  v <= 0.04045 * 255 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
/** WCAG's relative luminance, and its contrast between two of them. */
const luminance = ([r = 0, g = 0, b = 0]: readonly number[]) =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

/** As long as white has this much on a color, it is the ink there. */
const WHITE_HOLDS = 4;

/**
 * The ink on a color that a person has chosen, for whatever is written or drawn on it. The formula
 * flatters black on middle and strong colors, where the eye finds white as clear: so white goes on
 * past the place where the two are even. With `more`, the Mac's Increase Contrast, the number decides.
 */
export function inkOnColor(hex: string, more: boolean): Ink {
  const under = luminance(channels(hex));
  const [white, black] = [contrast(1, under), contrast(0, under)];
  return white >= black || (!more && white >= WHITE_HOLDS) ? "light" : "dark";
}

/** Small words need this much to be read without effort (WCAG 2.2, 1.4.3). */
const SMALL_WORDS = 4.5;

/** What a color's own hex is written in, on that color: soft where that reads well, else full. */
export function hexInk(hex: string, more: boolean): string {
  const ground = channels(hex);
  const [v, soft] = inkOnColor(hex, more) === "light" ? [255, 0.88] : [0, 0.72];
  const softly = luminance(ground.map((c) => c + (v - c) * soft));
  const isEnough = !more && contrast(softly, luminance(ground)) >= SMALL_WORDS;
  return `rgb(${v} ${v} ${v} / ${isEnough ? soft : 1})`;
}

/** A part of the board words can lie on, and nothing shows through. */
export interface Ground extends Box {
  /** How light it is at a point: null where it looks as the appearance does. */
  at(x: number, y: number): number | null;
  /** The ink on it is known, whatever its lightness says: it is one color. */
  ink?: Ink;
  /** Whether it is there at all at a point: around a lifted thing what lies behind shows. */
  holds?(x: number, y: number): boolean;
}

const covers = (g: Ground, x: number, y: number): boolean =>
  x >= g.x && x <= g.x + g.w && y >= g.y && y <= g.y + g.h && (g.holds?.(x, y) ?? true);

const asBoard = (b: Box): Ground => ({ x: b.x, y: b.y, w: b.w, h: b.h, at: () => null });

/**
 * `isWhole`: whether an item's picture is not cut to its box, and its color shows beside it. `isSolid`:
 * whether a thing that is lifted out of its picture is there, at a point in its box.
 */
export function groundsOf(
  n: BoardNode,
  doc: BoardDoc,
  sampleOf: SampleOf,
  isWhole: (item: BoardItem) => boolean = () => false,
  more = false,
  isSolid?: (n: BoardNode, p: Point) => boolean,
): Ground[] {
  if (n.color) {
    const { color } = n.color;
    const { light } = labOf(color);
    return [{ x: n.x, y: n.y, w: n.w, h: n.h, at: () => light, ink: inkOnColor(color, more) }];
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
  const whole = !n.item?.crop && foot === 0 && isWhole(item);
  const fit = Math[whole ? "max" : "min"](iw / n.w, ih / high);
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
      const across = left + ((x - n.x) / n.w) * sw;
      const down = top + ((y - n.y) / high) * sh;
      const isBeside = whole && (across < 0 || across > 1 || down < 0 || down > 1);
      if (!sample || isBeside) return plain;
      return (sample[at(down) * SAMPLE + at(across)] as number) / 255;
    },
    ...(n.item?.lift && isSolid ? { holds: (x: number, y: number) => isSolid(n, { x, y }) } : {}),
  };
  if (foot === 0) return [picture];
  return [picture, asBoard({ x: n.x, y: n.y + high, w: n.w, h: foot })];
}

export const hexOf = (rgb: number) => `#${rgb.toString(16).padStart(6, "0")}`;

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

type Said = Pick<Part, "ink" | "soft">;
const AS_BOARD: Said = { ink: null, soft: false };

/** The ink on one thing: `known`, or what its places say. */
const inkOf = (
  known: Ink | undefined,
  places: readonly number[],
  own: Ink,
  poor: number,
  least?: number,
): Said => (known ? { ink: known, soft: false } : judge(places, own, poor, least));

/** The most places looked at under one text. */
const COLS = 16;
const ROWS = 6;

/**
 * The ink of words of a size, which run in `box`, on these things from front to back. `faint` words
 * are drawn thinner than their ink, so they need a shade wherever that would not read easily.
 */
export function inkOn(
  box: Box,
  font: number,
  under: readonly Ground[],
  own: Ink,
  faint = false,
): Inking {
  const least = faint ? ENOUGH : POOR;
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
      const i = under.findIndex((g) => covers(g, x, y));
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
  // One ink for several things, where it reads on all of them.
  const shared = bare === 0 && seen.filter((s) => s.places.length > 0).length > 1;
  const one = shared ? judge(all, own, poor, least) : null;
  const parts = seen.flatMap(({ places, own: asBoard }, i): Part[] => {
    if (places.length + asBoard === 0) return [];
    const { x, y, w, h, ink } = under[i] as Ground;
    const said =
      places.length === 0
        ? AS_BOARD
        : one && !one.soft
          ? one
          : inkOf(ink, places, own, poor, least);
    return [{ x: x - box.x, y: y - box.y, w, h, ...said }];
  });
  const soft = parts.filter((p) => p.soft);
  const [first] = parts;
  if (first && bare === 0 && parts.every((p) => p.ink === first.ink))
    return { ink: first.ink, parts: [], soft };
  return { ink: null, parts, soft };
}

/** A piece of an arrow in its ink. */
export interface Stroke extends Piece {
  ink: Ink | null;
  /** As for words: it needs a soft shade. */
  soft: boolean;
}

/** An arrow in the appearance's own ink. */
export const WHOLE: readonly Stroke[] = [{ t0: 0, t1: 1, head: true, ...AS_BOARD }];

/** An arrow is looked at every so many of the board's px, but not in more places than this. */
const STEP = 5;
const MOST_STEPS = 160;
/** A shorter piece of the line keeps the ink beside it: it would look like a flaw in it. */
const LEAST_PIECE = 14;
/** A line may read poorly on this share of its places, and its head on this, before they need help. */
const POOR_LINE = 0.12;
const POOR_HEAD = 0.2;
/** A head that would be lost on more of its places than this leaves the ink of its line. */
const LOST_HEAD = 0.75;

/**
 * The inks of an arrow on these things from front to back, from its beginning to its tip. As words
 * do, it takes another where it leaves one thing for the next. Its head is one piece with the bit of
 * line in it: a head in two inks is not seen as one.
 */
export function inkAlong(a: Arrow, under: readonly Ground[], own: Ink): readonly Stroke[] {
  if (under.length === 0) return WHOLE;
  const long = lengthOf(a);
  const seen = (p: Point) => {
    const i = under.findIndex((g) => covers(g, p.x, p.y));
    const light = under[i]?.at(p.x, p.y) ?? null;
    // What looks as the board does is the board.
    return { on: light === null ? -1 : i, light };
  };
  const tip = long === 0 ? 0 : 1 - headOf(a) / long;
  const steps = Math.min(MOST_STEPS, Math.max(2, Math.ceil((long * tip) / STEP)));
  const at = (i: number) => (i / steps) * tip;
  const places = Array.from({ length: steps }, (_, i) => seen(pointOn(a, at(i + 0.5))));
  const head = headPlaces(a, tip).map(seen);
  if ([...places, ...head].every((p) => p.light === null)) return WHOLE;

  const runs = runsOf(places, LEAST_PIECE / Math.max(0.01, (long * tip) / steps));
  // One thing is one ink, however often the line comes back to it.
  const inks = new Map<number, Said>([[-1, AS_BOARD]]);
  for (const { on } of runs) {
    if (inks.has(on)) continue;
    const there = places.flatMap((p) => (p.on === on ? (p.light as number) : []));
    inks.set(on, inkOf(under[on]?.ink, there, own, POOR_LINE));
  }
  const strokes: Stroke[] = [];
  for (const run of runs) {
    const said = inks.get(run.on) as Said;
    const last = strokes.at(-1);
    if (last && last.ink === said.ink && last.soft === said.soft) {
      last.t1 = at(run.to);
      continue;
    }
    const t0 = last ? edgeBetween(a, seen, at(run.from - 0.5), at(run.from + 0.5)) : 0;
    if (last) last.t1 = t0;
    strokes.push({ t0, t1: at(run.to), head: false, ...said });
  }
  const line = strokes.at(-1);
  const on = head[0]?.on ?? -1;
  const isOnOne = head.every((p) => p.on === on);
  // The line comes to it over the same thing.
  const goesOn = isOnOne && on === runs.at(-1)?.on;
  const known = isOnOne ? under[on]?.ink : undefined;
  const said: Said = known
    ? { ink: known, soft: false }
    : headInk(
        head.map((p) => p.light),
        own,
        goesOn ? (line?.ink ?? null) : null,
      );
  if (line?.ink === said.ink && line.soft === said.soft)
    return [...strokes.slice(0, -1), { ...line, t1: 1, head: true }];
  return [...strokes, { t0: tip, t1: 1, head: true, ...said }];
}

/**
 * One ink for all of a head, `null` being a place on the bare board: that of its line where both lie
 * on one thing, unless the head would be lost in it.
 */
function headInk(places: readonly (number | null)[], own: Ink, line: Ink | null): Said {
  const here = places.filter((l) => l !== null);
  if (here.length === 0) return AS_BOARD;
  if (line) {
    const hard = here.filter((l) => farFrom(l, line) < POOR).length / here.length;
    if (hard <= LOST_HEAD) return { ink: line, soft: hard > POOR_HEAD };
  }
  if (here.length === places.length) return judge(here, own, POOR_HEAD);
  // The bare board is as far from the appearance's ink as can be. A shade would show on it.
  const bare = own === "dark" ? 1 : 0;
  const { ink } = judge(
    places.map((l) => l ?? bare),
    own,
    POOR_HEAD,
  );
  return ink === own ? AS_BOARD : { ink, soft: false };
}

/** The tip, both its strokes and the line in it. */
function headPlaces(a: Arrow, tip: number): Point[] {
  const toTip = (p: Point) =>
    [0, 1 / 3, 2 / 3].map((k) => ({
      x: p.x + (a.to.x - p.x) * k,
      y: p.y + (a.to.y - p.y) * k,
    }));
  return [...barbsOf(a).flatMap(toTip), pointOn(a, (1 + tip) / 2), a.to];
}

interface Run {
  on: number;
  from: number;
  to: number;
}

/** What the line lies on from place to place, without the pieces shorter than `least` places. */
function runsOf(places: readonly { on: number }[], least: number): Run[] {
  const runs: Run[] = [];
  for (const [i, { on }] of places.entries()) {
    const last = runs.at(-1);
    if (last?.on === on) last.to = i + 1;
    else runs.push({ on, from: i, to: i + 1 });
  }
  const kept: Run[] = [];
  for (const run of runs) {
    const last = kept.at(-1);
    if (last && (last.on === run.on || run.to - run.from < least)) last.to = run.to;
    else if (last && last.to - last.from < least) Object.assign(last, { on: run.on, to: run.to });
    else kept.push({ ...run });
  }
  return kept;
}

/** Where between two `t`s the line goes from one thing to another. */
function edgeBetween(
  a: Arrow,
  seen: (p: Point) => { on: number },
  before: number,
  after: number,
): number {
  let [from, to] = [Math.max(0, before), after];
  const { on } = seen(pointOn(a, from));
  for (let i = 0; i < 8; i++) {
    const mid = (from + to) / 2;
    if (seen(pointOn(a, mid)).on === on) from = mid;
    else to = mid;
  }
  return to;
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
