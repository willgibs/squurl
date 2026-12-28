// The layout rule against conformance/layout-pairs.json (the list the Swift core's test reads too),
// and what the rule promises, checked on the boxes alone: whole pictures, even rows that all fill
// the width, no short last row, the order kept, nothing on top of anything, and a second time
// changes nothing.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { BoardTake } from "../generated/types.gen.ts";
import {
  arriving,
  type BoardLayoutName,
  boundsOf,
  carried,
  hundredth,
  type LayoutBox,
  type LayoutThing,
  type Line,
  layoutBoxes,
  lying,
  newItem,
  newPage,
  placeAgain,
  placeNew,
  readingOrder,
  roomUnder,
  sizeOf,
  type WordsEdge,
} from "./board-layout.ts";
import { captionLength, captionRoom, keptTake, TAKE_LINE, takeCaption } from "./board-take.ts";
import { PAGE_FOOT, PAGE_LOW, PAGE_TALL } from "./page-card.ts";

type Four = [number, number, number, number];
interface Case {
  name: string;
  layout: BoardLayoutName;
  gap: number;
  frame?: Four;
  pictures: ([number, number] | null)[];
  boxes: Four[];
  frameHeight?: number;
}
interface NewCase extends Case {
  at?: [number, number];
  bounds?: Four;
  held?: Four;
  pictures: [number, number][];
}
interface AgainCase extends Case {
  order: "place" | "given";
  now: Four[];
  reads: number[];
  stays?: Four[];
  beside?: Four[];
  colors?: Four[];
  strip?: Four[];
  /** How long the captions under the pictures are, in letters. */
  captions?: number[];
}
interface CaptionCase {
  take: BoardTake;
  /** As it is kept, null when it says nothing. */
  kept: BoardTake | null;
  caption: string;
  letters: number;
  /** Under pictures so wide. */
  rooms: [width: number, room: number][];
}
const list = JSON.parse(
  readFileSync(new URL("../conformance/layout-pairs.json", import.meta.url), "utf8"),
) as {
  sizes: Four[];
  pages: Four[];
  new: NewCase[];
  again: AgainCase[];
  lying: { name: string; words: Four; under: Four[]; lies: number | "across" | "beside" }[];
  captions: CaptionCase[];
  carried: { words: Four; from: Four; to: Four; edge?: WordsEdge; at: [number, number] }[];
  room: {
    name: string;
    frame: Four;
    height: number;
    gap: number;
    others: (Four | Four[])[];
    arrows?: { ends: [[number, number], [number, number]]; held?: number }[];
    by: number[];
    ends?: [number, number][];
  }[];
};

const box = ([x, y, w, h]: Four): LayoutBox => ({ x, y, w, h });
const four = (b: LayoutBox): Four => [b.x, b.y, b.w, b.h];
const maybe = (f: Four | undefined) => (f ? box(f) : undefined);
const right = (b: LayoutBox) => b.x + b.w;
const bottom = (b: LayoutBox) => b.y + b.h;
/** Rounding to a hundredth moves an edge by half of one, so two edges by one. */
const NEAR = 0.011;

describe("what is below a frame makes room when it grows", () => {
  const read = (c: (typeof list.room)[number]) => ({
    others: c.others.map((o) => (Array.isArray(o[0]) ? (o as Four[]) : [o as Four]).map(box)),
    arrows: (c.arrows ?? []).map(({ ends: [[x, y], [toX, toY]], held }): Line => {
      return {
        ends: [
          { x, y },
          { x: toX, y: toY },
        ],
        held,
      };
    }),
  });
  test.each(list.room.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const { others, arrows } = read(c);
    const room = roomUnder(box(c.frame), c.height, others, arrows, c.gap);
    expect(room).toEqual({ by: c.by, ends: c.ends ?? [] });
  });

  // Which of two things on one spot an arrow is at is the one thing their order says.
  test.each(list.room.map((c) => [c.name, c] as const))("in any order: %s", (_, c) => {
    const { others } = read(c);
    const turned = others.map((_, i) => (i * 7 + 3) % others.length);
    const isTurned = new Set(turned).size === others.length;
    const order = isTurned ? turned : others.map((_, i) => others.length - 1 - i);
    const by = roomUnder(
      box(c.frame),
      c.height,
      order.map((i) => others[i] as LayoutBox[]),
      [],
      c.gap,
    ).by;
    const plain = roomUnder(box(c.frame), c.height, others, [], c.gap).by;
    expect(by).toEqual(order.map((i) => plain[i]));
  });
});

test("captions are as long as the shared list says, and so is the room for them", () => {
  for (const { take, kept, caption, letters, rooms } of list.captions) {
    expect(keptTake(take)).toEqual(kept);
    const said = kept ?? { kinds: [] };
    expect(takeCaption(said)).toBe(caption);
    expect(captionLength(said)).toBe(letters);
    for (const [width, room] of rooms) expect(captionRoom(letters, width)).toBe(room);
  }
});

test("a new item is 400 by 300 large, in its own shape", () => {
  for (const [width, height, w, h] of list.sizes) {
    expect(sizeOf(newItem(width, height))).toEqual({ w, h });
  }
  expect(sizeOf(newItem(0, 0))).toEqual({ w: 400, h: 300 });
});

test("a page is as large as any new item, with room for its foot", () => {
  for (const [width, height, w, h] of list.pages) {
    for (const kind of ["url", "post"])
      expect(sizeOf(arriving(kind, width, height))).toEqual({ w, h });
    const { ratio } = newPage(width, height);
    const tall = Math.min(PAGE_TALL, Math.max(PAGE_LOW, height / width));
    // The picture and the foot make up the card, at any size.
    expect(w * tall + PAGE_FOOT * Math.sqrt(w * h)).toBeCloseTo(h, 1);
    expect(ratio).toBeCloseTo(w / h, 3);
  }
  expect(arriving("url", 0, 0)).toEqual(newItem(0, 0));
  expect(arriving("image", 2048, 1280)).toEqual(newItem(2048, 1280));
});

test("a hundredth is rounded halves up, below 0 too", () => {
  expect([0.125, -0.125, 2.375, -2.375].map(hundredth)).toEqual([0.13, -0.12, 2.38, -2.37]);
});

describe("new things are placed as the shared list says", () => {
  test.each(list.new.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const things = c.pictures.map(([w, h]) => newItem(w, h));
    const placed = placeNew(c.layout, things, c.gap, {
      at: c.at && { x: c.at[0], y: c.at[1] },
      bounds: maybe(c.bounds),
      frame: maybe(c.frame),
      held: maybe(c.held),
    });
    expect(placed.boxes.map(four)).toEqual(c.boxes);
    expect(placed.frameHeight).toBe(c.frameHeight);
    promises(c.layout, things, placed.boxes, c.gap);
    // Never on top of what is there, unless the caller chose the place.
    const there = c.held ?? (c.frame ? undefined : c.bounds);
    if (there && !c.at) for (const b of placed.boxes) expect(apart(b, box(there))).toBe(true);
    if (c.frame) for (const b of placed.boxes) inside(b, c.frame, placed.frameHeight ?? 0, c.gap);
  });
});

describe("things are arranged as the shared list says", () => {
  test.each(list.again.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const now = c.now.map(box);
    const order = c.order === "given" ? now.map((_, i) => i) : readingOrder(c.layout, now);
    expect(order).toEqual(c.reads);
    const things = order.map((i): LayoutThing => {
      const b = now[i] as LayoutBox;
      const picture = c.pictures[i];
      const caption = c.captions?.[i] ?? 0;
      return { ratio: picture ? picture[0] / picture[1] : b.w / b.h, area: b.w * b.h, caption };
    });
    const placed = placeAgain(
      c.layout,
      things,
      order.map((i) => now[i] as LayoutBox),
      c.gap,
      maybe(c.frame),
      c.stays?.map(box),
      c.colors?.map(box),
      c.beside?.map(box),
    );
    expect(placed.strip?.map(four)).toEqual(c.strip);
    expect(placed.boxes.map(four)).toEqual(order.map((i) => c.boxes[i]));
    for (const s of c.stays ?? [])
      for (const b of placed.boxes) expect(apart(b, box(s))).toBe(true);
    expect(placed.frameHeight).toBe(c.frameHeight);
    for (const b of placed.boxes) expect(Math.min(b.w, b.h)).toBeGreaterThanOrEqual(1);
    // What is made 1 wide has neither its own shape nor the whole of the gap beside it.
    const isThread = things.some(({ ratio }) => Math.max(ratio, 1 / ratio) > 100);
    if (!isThread) promises(c.layout, things, placed.boxes, c.gap);
    if (c.name.includes("nothing moves")) expect(c.boxes).toEqual(c.now);
  });
});

test.each([
  ["", false],
  [" with captions", true],
])(
  "the promises hold for a thousand boards of any shape%s, and a second time changes nothing",
  (_, said) => {
    let seed = 11;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let n = 0; n < 1000; n++) {
      const layout = (["rows", "columns", "grid"] as const)[n % 3] as BoardLayoutName;
      const gap = [0, 8, 16, 40][Math.floor(random() * 4)] as number;
      const things = Array.from({ length: 1 + Math.floor(random() * 40) }, () =>
        newItem(200 + Math.floor(random() * 1800), 200 + Math.floor(random() * 1800)),
      ).map((t) =>
        said && random() < 0.6 ? { ...t, caption: 4 + Math.floor(random() ** 3 * 190) } : t,
      );
      const w = 200 + Math.floor(random() * 900);
      const h = things.reduce((sum, t) => sum + t.area, 0) / w;
      const inFrame = random() < 0.4;
      const first = layoutBoxes(layout, things, gap, inFrame ? { w, h } : undefined);
      promises(layout, things, first, gap);
      const again = layoutBoxes(
        layout,
        things.map((t, i) => ({
          ...t,
          area: (first[i] as LayoutBox).w * (first[i] as LayoutBox).h,
        })),
        gap,
        inFrame ? { w, h: (boundsOf(first) as LayoutBox).h } : undefined,
      );
      expect(again, `${n} ${layout} ${things.length} gap ${gap} ${inFrame ? w : "free"}`).toEqual(
        first,
      );
    }
  },
);

test.each(list.lying.map((c) => [c.name, c] as const))("words lie: %s", (_, c) => {
  expect(lying(box(c.words), c.under.map(box))).toBe(c.lies);
});

test("words go with what they lie on as the shared list says", () => {
  for (const c of list.carried) {
    const { x, y, w, h } = carried(box(c.words), box(c.from), box(c.to), c.edge);
    expect([x, y, w, h]).toEqual([...c.at, c.words[2], c.words[3]]);
  }
});

test.each([
  ["", false],
  [" and captions", true],
])(
  "a thousand boards with things that stay%s: none is covered, and a second time changes nothing",
  (_, said) => {
    let seed = 23;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const some = (from: number, to: number) => hundredth(from + random() * (to - from));
    for (let n = 0; n < 1000; n++) {
      const layout = (["rows", "columns", "grid"] as const)[n % 3] as BoardLayoutName;
      const gap = [0, 8, 16, 40][Math.floor(random() * 4)] as number;
      const now = Array.from({ length: 1 + Math.floor(random() * 30) }, () => ({
        x: some(0, 1500),
        y: some(0, 1000),
        w: some(80, 400),
        h: some(80, 400),
      }));
      const stays = Array.from({ length: 1 + Math.floor(random() * 12) }, () => ({
        x: some(0, 2000),
        y: some(-200, 1500),
        w: some(0, 300),
        h: some(0, 120),
      }));
      const captions = now.map(() => (said && random() < 0.6 ? 4 + Math.floor(random() * 100) : 0));
      const frame = random() < 0.4 ? { x: -20, y: -20, w: 2100, h: 1500 } : undefined;
      const palette = Array.from({ length: Math.floor(random() * 9) }, () => ({
        x: some(0, 1500),
        y: some(0, 1000),
        w: some(20, 200),
        h: some(20, 200),
      }));
      /** The pictures first, then the colors, each at the place it has in the list. */
      const arrange = (all: readonly LayoutBox[]) => {
        const [boxes, colors] = [all.slice(0, now.length), all.slice(now.length)];
        const read = readingOrder("rows", colors);
        const order = readingOrder(layout, boxes);
        const placed = placeAgain(
          layout,
          order.map((i) => {
            const b = now[i] as LayoutBox;
            const at = boxes[i] as LayoutBox;
            return { ratio: b.w / b.h, area: at.w * at.h, caption: captions[i] as number };
          }),
          order.map((i) => boxes[i] as LayoutBox),
          gap,
          frame,
          stays,
          read.map((i) => colors[i] as LayoutBox),
        );
        const out: LayoutBox[] = [];
        for (const [k, i] of order.entries()) out[i] = placed.boxes[k] as LayoutBox;
        for (const [k, i] of read.entries()) {
          out[now.length + i] = placed.strip?.[k] as LayoutBox;
        }
        return out;
      };
      const first = arrange([...now, ...palette]);
      const [pictures, colors] = [first.slice(0, now.length), first.slice(now.length)];
      const reach = pictures.map((b, i) => reachOf(b, captions[i]));
      const block = boundsOf(reach) as LayoutBox;
      for (const [i, b] of reach.entries()) {
        for (const other of reach.slice(i + 1))
          expect(apart(b, other), `${n} ${layout}`).toBe(true);
      }
      for (const [i, c] of colors.entries()) {
        // As large as it was, and under the pictures.
        expect([c.w, c.h]).toEqual([palette[i]?.w, palette[i]?.h]);
        expect(c.y).toBeGreaterThanOrEqual(bottom(block) + gap - NEAR);
        for (const other of colors.slice(i + 1)) expect(apart(c, other)).toBe(true);
      }
      for (const b of [...reach, ...colors]) {
        for (const s of stays) expect(apart(b, s), `${n} ${layout}`).toBe(true);
        if (frame) expect(b.y).toBeGreaterThanOrEqual(frame.y + gap - NEAR);
      }
      const again = arrange(first);
      for (const [i, b] of again.entries()) {
        for (const k of ["x", "y", "w", "h"] as const) {
          expect(Math.abs(b[k] - (first[i] as LayoutBox)[k]), `${n} ${layout}`).toBeLessThan(0.05);
        }
      }
    }
  },
);

/** A box with the caption under it. */
const reachOf = (b: LayoutBox, caption = 0): LayoutBox => ({
  ...b,
  h: b.h + captionRoom(caption, b.w),
});

function apart(a: LayoutBox, b: LayoutBox): boolean {
  return (
    right(a) <= b.x + NEAR ||
    right(b) <= a.x + NEAR ||
    bottom(a) <= b.y + NEAR ||
    bottom(b) <= a.y + NEAR
  );
}

function inside(b: LayoutBox, [x, y, w]: Four, height: number, gap: number): void {
  expect(b.x).toBeGreaterThanOrEqual(x + gap - NEAR);
  expect(right(b)).toBeLessThanOrEqual(x + w - gap + NEAR);
  expect(b.y).toBeGreaterThanOrEqual(y + gap - NEAR);
  expect(bottom(b)).toBeLessThanOrEqual(y + height - gap + NEAR);
}

function between(value: number, least: number, most: number): void {
  expect(value).toBeGreaterThanOrEqual(least - NEAR);
  expect(value).toBeLessThanOrEqual(most + NEAR);
}

/** What every layout promises, read from the boxes without asking how they were made. */
function promises(
  layout: BoardLayoutName,
  things: readonly LayoutThing[],
  placed: readonly LayoutBox[],
  gap: number,
): void {
  // Columns are rows on their side.
  const turned = layout === "columns";
  const boxes = turned ? placed.map((b) => ({ x: b.y, y: b.x, w: b.h, h: b.w })) : placed;
  const all = boundsOf(boxes) as LayoutBox;
  /** The room of its caption: a part of a column's length, under everything else. */
  const roomOf = (b: LayoutBox) =>
    captionRoom(things[boxes.indexOf(b)]?.caption ?? 0, turned ? b.h : b.w);
  // Where a caption's line more or less decides how wide its column is, it can have one too many.
  const slack = turned && things.some(({ caption = 0 }) => caption > 0) ? TAKE_LINE : 0;
  const level = Math.max(...boxes.map((b) => right(b) + (turned ? roomOf(b) : 0)));
  expect(boxes).toHaveLength(things.length);
  boxes.forEach((b, i) => {
    // Whole: the box has the picture's shape, as far as a hundredth of a pixel can say.
    const ratio = (things[i] as LayoutThing).ratio;
    const shape = turned ? 1 / ratio : ratio;
    expect(Math.abs(b.w - b.h * shape)).toBeLessThanOrEqual(NEAR * (1 + shape));
  });
  // In order: they are read back in the order they were given.
  expect(readingOrder(layout, placed)).toEqual(things.map((_, i) => i));

  // Rows: a thing starts a new row when it does not start to the right of the one before.
  const rows: LayoutBox[][] = [];
  for (const b of boxes) {
    const row = rows.at(-1);
    const last = row?.at(-1);
    if (row && last && b.x >= right(last) + gap - NEAR) row.push(b);
    else rows.push([b]);
  }
  for (const [k, row] of rows.entries()) {
    if (layout === "grid") {
      // Equal cells: every picture's middle is in the middle of its share of the width, and no row
      // holds two fewer than another.
      const counts = rows.map((r) => r.length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      const middle = (row[0] as LayoutBox).y + (row[0] as LayoutBox).h / 2;
      for (const b of row) expect(Math.abs(b.y + b.h / 2 - middle)).toBeLessThanOrEqual(NEAR * 2);
    } else {
      // Even: one height in a row, one gap between things, and every row fills the same width, the
      // last one too.
      for (const [i, b] of row.entries()) {
        expect(Math.abs(b.h - (row[0] as LayoutBox).h)).toBeLessThanOrEqual(NEAR);
        const next = row[i + 1];
        const room = turned ? roomOf(b) : 0;
        if (next) between(next.x - right(b) - room - gap, 0, slack);
      }
      expect(Math.abs((row[0] as LayoutBox).x - all.x)).toBeLessThanOrEqual(NEAR);
      const last = row.at(-1) as LayoutBox;
      const end = right(last) + (turned ? roomOf(last) : 0);
      between(level - end, 0, slack);
    }
    const below = rows[k + 1];
    if (below) {
      const lowest = Math.max(...row.map((b) => bottom(b) + (turned ? 0 : roomOf(b))));
      expect(Math.min(...below.map((b) => b.y))).toBeGreaterThanOrEqual(lowest + gap - NEAR * 2);
    }
  }
}
