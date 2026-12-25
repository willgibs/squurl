// Where a detail is: a part of a picture somebody pointed at (docs/design/words.md). Its place is in
// fractions of the picture as it is seen; here it becomes px in the window, a crop, a view to go to,
// and words. Pure functions, no DOM.
import type { DetailPlace } from "@squurl/api/types";
import {
  clampView,
  maxZoom,
  openingView,
  type Point,
  type Rect,
  type Size,
  type Stage,
  stageRect,
  usable,
  type View,
} from "../shell/zoom.ts";

/** A place without its page and its moment. */
export type Frame = Pick<DetailPlace, "x" | "y" | "width" | "height">;

/** The corners stand this far outside the part, in px. */
export const OUT = 4;
/** With more details than this only those near the pointer show, this many at most. */
export const ALL_SHOWN = 12;
export const NEAR_SHOWN = 6;
/** Those within the first of these px are as clear as any, past both they are gone. */
const CLEAR = 80;
const FADES = 90;

const clamp = (v: number, least: number, most: number) => Math.max(least, Math.min(most, v));

/** Where a part is drawn, of a picture drawn at `on`. */
export const rectOn = (f: Frame, on: Rect): Rect => ({
  x: on.x + f.x * on.w,
  y: on.y + f.y * on.h,
  w: f.width * on.w,
  h: f.height * on.h,
});

/**
 * The part of a picture drawn at `on` that a rectangle covers. The core keeps six decimals and
 * refuses what reaches past an edge, so both edges are cut and rounded, and the length is what is
 * left between them.
 */
export function frameOf(r: Rect, on: Rect): Frame {
  const side = (from: number, long: number, start: number, all: number): [number, number] => {
    const at = (v: number) => Math.round(clamp((v - start) / all, 0, 1) * 1e6);
    const a = Math.min(at(from), 1e6 - 1);
    const b = Math.max(at(from + long), a + 1);
    return [a / 1e6, (b - a) / 1e6];
  };
  const [x, width] = side(r.x, r.w, on.x, on.w);
  const [y, height] = side(r.y, r.h, on.y, on.h);
  return { x, y, width, height };
}

export const sameFrame = (a: Frame, b: Frame): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

// ----------------------------------------------------------------- going there

/** The part takes this much of the room. */
const SHARE = 0.5;
/** Short of 200%, where a picture's pixels become squares. */
const NEAREST = 2 - 1e-5;

/** The view that shows a part large, in the middle: never farther out than the picture opens. */
export function viewOf(f: Frame, n: Size, s: Stage): View {
  const m = usable(n);
  const room = stageRect(s);
  const { k: opens } = openingView(n, s);
  const most = n.paper ? maxZoom(n, s) : Math.min(maxZoom(n, s), Math.max(NEAREST, opens));
  const fills = Math.min((SHARE * room.w) / (f.width * m.w), (SHARE * room.h) / (f.height * m.h));
  const k = clamp(fills, opens, most);
  const middle = (from: number, long: number, at: number, all: number, px: number) =>
    from + long / 2 - (at + all / 2) * px * k;
  return clampView(
    {
      k,
      x: middle(room.x, room.w, f.x, f.width, m.w),
      y: middle(room.y, room.h, f.y, f.height, m.h),
    },
    n,
    s,
  );
}

// ------------------------------------------------------------------ under the pointer

/** How far a point is from a rectangle; 0 inside it. */
export function distanceTo(p: Point, r: Rect): number {
  const gap = (v: number, from: number, long: number) => Math.max(from - v, 0, v - from - long);
  return Math.hypot(gap(p.x, r.x, r.w), gap(p.y, r.y, r.h));
}

/** Whether any corner of a part is in the room: with none in sight nothing says that it is there. */
export function showsCorner(part: Rect, room: Rect): boolean {
  const within = (v: number, from: number, long: number) => v >= from && v <= from + long;
  return [part.x, part.x + part.w].some(
    (x) =>
      within(x, room.x, room.w) && [part.y, part.y + part.h].some((y) => within(y, room.y, room.h)),
  );
}

/** The part a point is in, its corners included: of several the smallest, which lies in the others. */
export function partAt<T extends { place: Frame }>(
  p: Point,
  parts: readonly T[],
  on: Rect,
): T | undefined {
  let found: T | undefined;
  let least = Number.POSITIVE_INFINITY;
  for (const part of parts) {
    const size = part.place.width * part.place.height;
    if (size < least && distanceTo(p, rectOn(part.place, on)) <= OUT) {
      found = part;
      least = size;
    }
  }
  return found;
}

/** How clear each part's corners are, from 0 to 1: with many, those near the pointer alone. */
export function clearness(p: Point | null, parts: readonly { place: Frame }[], on: Rect): number[] {
  if (parts.length <= ALL_SHOWN) return parts.map(() => 1);
  if (!p) return parts.map(() => 0);
  const far = parts.map((part) => distanceTo(p, rectOn(part.place, on)));
  const last = [...far].sort((a, b) => a - b)[NEAR_SHOWN - 1] ?? 0;
  let left = NEAR_SHOWN;
  return far.map((d) => {
    if (d > last || left === 0) return 0;
    left -= 1;
    return clamp((CLEAR + FADES - d) / FADES, 0, 1);
  });
}

// ------------------------------------------------------------------------ a crop

/** A crop in the list is this wide, and between these high. */
export const CROP = { wide: 72, least: 40, most: 72 };
/** What stands around the part in it. */
const AROUND = 1.12;
/** A part of a few pixels is not blown up past this: more of the picture shows around it. */
const CLOSEST = 4;

export interface Crop {
  /** Its height. */
  readonly high: number;
  /** The whole picture's size and place in it, in px. */
  readonly picture: Rect;
}

/** A crop that shows all of a part, and more of the picture where the part is flat, narrow or tiny. */
export function cropOf(f: Frame, n: Size): Crop {
  const m = usable(n);
  const [w, h] = [f.width * m.w * AROUND, f.height * m.h * AROUND];
  const high = Math.round(clamp((CROP.wide * h) / w, CROP.least, CROP.most));
  // It is never smaller than the picture lets it be: the picture fills the crop where it can.
  const k = Math.min(CROP.wide / w, high / h, CLOSEST);
  const all = { w: m.w * k, h: m.h * k };
  const place = (at: number, long: number, of: number, room: number) =>
    of <= room ? (room - of) / 2 : clamp(room / 2 - (at + long / 2) * of, room - of, 0);
  return {
    high,
    picture: {
      x: place(f.x, f.width, all.w, CROP.wide),
      y: place(f.y, f.height, all.h, high),
      ...all,
    },
  };
}

// ------------------------------------------------------------------- in the hand

/** The least a frame measures, in px on the screen. */
export const LEAST = 6;
/** An arrow key moves or sizes it by so many px, and with Option by the second. */
const STEP = 12;
const FINE = 1;
/** What an arrow's frame starts as: this share of the picture seen. */
const FIRST = 0.25;

/** A frame in the middle of the part of a picture that is seen. */
export function frameIn(room: Rect, on: Rect): Frame {
  const x = Math.max(room.x, on.x);
  const y = Math.max(room.y, on.y);
  const w = Math.max(1, Math.min(room.x + room.w, on.x + on.w) - x);
  const h = Math.max(1, Math.min(room.y + room.h, on.y + on.h) - y);
  const wide = w * FIRST;
  const high = Math.min(h / 2, wide);
  return frameOf({ x: x + (w - wide) / 2, y: y + (h - high) / 2, w: wide, h: high }, on);
}

const ARROWS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** The frame after an arrow key; null for any other key. */
export function byKey(
  f: Frame,
  e: Pick<KeyboardEvent, "key" | "shiftKey" | "altKey">,
  on: Rect,
): Frame | null {
  const to = ARROWS[e.key];
  if (!to) return null;
  const step = e.altKey ? FINE : STEP;
  const r = rectOn(f, on);
  if (!e.shiftKey) return moved(f, to.x * step, to.y * step, on);
  // It grows to the right and down, and from the picture's edge the other way.
  const size = (long: number, by: number, all: number) =>
    clamp(long + by * step, Math.min(LEAST, all), all);
  const w = size(r.w, to.x, on.w);
  const h = size(r.h, to.y, on.h);
  return frameOf(
    { x: Math.min(r.x, on.x + on.w - w), y: Math.min(r.y, on.y + on.h - h), w, h },
    on,
  );
}

/** A frame moved by px, whole: at the picture's edge it stops. */
export function moved(f: Frame, dx: number, dy: number, on: Rect): Frame {
  const x = clamp(f.x + dx / on.w, 0, 1 - f.width);
  const y = clamp(f.y + dy / on.h, 0, 1 - f.height);
  return { ...f, x: Math.round(x * 1e6) / 1e6, y: Math.round(y * 1e6) / 1e6 };
}

/** What of a frame is held: a side or corner, which moves alone, or all of it. */
export interface Grip {
  /** -1 for the left (the top) side, 1 for the right (the foot), 0 for neither. */
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
}
/** From so far a side is held. */
const REACH = 10;

/** What a press at `p` takes hold of; null beside it. */
export function gripAt(p: Point, r: Rect): Grip | null {
  if (distanceTo(p, r) > REACH) return null;
  // In a small frame the middle third stays for moving it.
  const side = (v: number, from: number, long: number): -1 | 0 | 1 => {
    const inner = Math.min(REACH, long / 3);
    if (v < from + inner) return -1;
    return v > from + long - inner ? 1 : 0;
  };
  return { x: side(p.x, r.x, r.w), y: side(p.y, r.y, r.h) };
}

/** A frame whose side or corner was dragged by px. Drawn past the other side it turns over. */
export function pulled(f: Frame, grip: Grip, dx: number, dy: number, on: Rect): Frame {
  if (grip.x === 0 && grip.y === 0) return moved(f, dx, dy, on);
  const r = rectOn(f, on);
  const side = (from: number, long: number, by: number, which: number): [number, number] => {
    const a = which < 0 ? from + by : from;
    const b = which > 0 ? from + long + by : from + long;
    return a <= b ? [a, b - a] : [b, a - b];
  };
  const [x, w] = side(r.x, r.w, dx, grip.x);
  const [y, h] = side(r.y, r.h, dy, grip.y);
  return frameOf({ x, y, w, h }, on);
}

/** The frame between two points; where it began beside the picture, from the picture's edge. */
export const between = (a: Point, b: Point, on: Rect): Frame =>
  frameOf(
    {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    },
    on,
  );

/** How far a picture has to go for `r` to be in the room, with some space around it. */
export function pushed(r: Rect, room: Rect): Point {
  const SPACE = 32;
  const by = (from: number, long: number, start: number, all: number) => {
    const space = Math.min(SPACE, Math.max(0, (all - long) / 2));
    if (from < start + space) return start + space - from;
    const over = from + long - (start + all - space);
    return over > 0 && long <= all ? -over : 0;
  };
  return { x: by(r.x, r.w, room.x, room.w), y: by(r.y, r.h, room.y, room.h) };
}

// -------------------------------------------------------------------- beside it

/** Between a part and what stands under it: its words, or their field. */
const GAP = 10 + OUT;

/**
 * Where a box of `size` stands: under the part, from its left edge, or from its right one where it
 * would reach past the picture (`within`) and has room there, or past the room. It stands over the
 * part at the picture's foot, and inside it where neither has room.
 */
export function beside(part: Rect, size: Size, room: Rect, within: Rect): Point {
  const right = room.x + room.w;
  const left = part.x - OUT;
  const back = Math.min(part.x + part.w + OUT, right) - size.w;
  const past = left + size.w > within.x + within.w + OUT && back >= Math.max(room.x, within.x);
  const x = past || left + size.w > right ? back : left;
  const foot = Math.min(room.y + room.h, within.y + within.h);
  const under = part.y + part.h + GAP;
  const over = part.y - GAP - size.h;
  const y =
    under + size.h <= foot
      ? under
      : over >= room.y
        ? over
        : Math.min(part.y + part.h - GAP, foot) - size.h;
  return {
    x: Math.max(room.x, x),
    y: clamp(y, room.y, Math.max(room.y, room.y + room.h - size.h)),
  };
}

// ------------------------------------------------------------------------ words

const SHARES: readonly (readonly [number, string])[] = [
  [0.01, "a hundredth"],
  [0.05, "a twentieth"],
  [0.1, "a tenth"],
  [0.2, "a fifth"],
  [0.25, "a quarter"],
  [1 / 3, "a third"],
  [0.5, "half"],
  [2 / 3, "two thirds"],
  [0.75, "three quarters"],
];
const shareWord = (share: number): string | null => {
  if (share > 0.88) return null;
  let best = SHARES[0] as (typeof SHARES)[number];
  for (const s of SHARES)
    if (Math.abs(Math.log(share / s[0])) < Math.abs(Math.log(share / best[0]))) best = s;
  return best[1];
};

/** Which part of the picture it is in: "at the top left". */
export function whereWords(f: Frame): string {
  const third = (middle: number, first: string, last: string) =>
    middle < 1 / 3 ? first : middle > 2 / 3 ? last : "";
  const words = [
    third(f.y + f.height / 2, "top", "bottom"),
    third(f.x + f.width / 2, "left", "right"),
  ].filter(Boolean);
  return words.length > 0 ? `at the ${words.join(" ")}` : "in the middle";
}

/** A frame as a screen reader says it: "a quarter wide, a third high, at the top left". */
export function frameWords(f: Frame): string {
  const [w, h] = [shareWord(f.width), shareWord(f.height)];
  if (!w && !h) return "the whole picture";
  return `${w ? `${w} wide` : "as wide as the picture"}, ${h ? `${h} high` : "as high as the picture"}, ${whereWords(f)}`;
}

const GROWS: Readonly<Record<string, string>> = {
  ArrowLeft: "Narrower",
  ArrowRight: "Wider",
  ArrowUp: "Shorter",
  ArrowDown: "Taller",
};
const GOES: Readonly<Record<string, string>> = {
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
};

/**
 * What an arrow key did to a frame, heard: where it is, once that is another place in words, else
 * only which way it went. The same words again would sound as if nothing had happened. At an edge it
 * says both that it stays and where that is.
 */
export function keyWords(
  was: Frame,
  now: Frame,
  e: Pick<KeyboardEvent, "key" | "shiftKey">,
): string {
  if (sameFrame(was, now)) return `It goes no further, ${whereWords(now)}`;
  const words = frameWords(now);
  return words === frameWords(was) ? ((e.shiftKey ? GROWS : GOES)[e.key] ?? words) : words;
}
