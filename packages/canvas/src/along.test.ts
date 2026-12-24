import { describe, expect, it } from "vitest";
import { isLong, type Standing, type Step, type Walk, walkAlong } from "./along.ts";
import { type Box, boxToScreen, type Size } from "./geometry.ts";
import { nid } from "./testing/gen.ts";

const WINDOW = { w: 1440, h: 900 };
const NARROW = { w: 700, h: 760 };

let made = 0;
const at = (
  x: number,
  y: number,
  w: number,
  h: number,
  kind: Standing["kind"] = "picture",
  id = `t${++made}`,
): Standing => ({ id: nid(id), box: { x, y, w, h }, kind });
/** The same with left and right for up and down. */
const turned = (s: Standing): Standing => ({
  ...s,
  box: { x: s.box.y, y: s.box.x, w: s.box.h, h: s.box.w },
});
const turnedBox = (b: Box): Box => ({ x: b.y, y: b.x, w: b.h, h: b.w });

/** How much of a thing is seen at a step, from 0 to 1. */
function shown(walk: Walk, step: Step, t: Standing, size: Size): number {
  if (!step.things.includes(t.id)) return 0;
  const b = boxToScreen(step.view, t.box);
  const [a, l, most] = walk.down ? [b.y, b.h, size.h] : [b.x, b.w, size.w];
  return Math.max(0, Math.min(most, a + l) - Math.max(0, a)) / l;
}
const stepsOf = (frame: Box, things: readonly Standing[], size: Size = WINDOW): Walk => {
  const walk = walkAlong(frame, things, size);
  if (!walk) throw new Error("shown whole and no more");
  return walk;
};
const part = (v: number) => Math.round(v * 1000) / 1000;
/** At each step, how much of each thing is seen. */
const seen = (walk: Walk, things: readonly Standing[], size: Size = WINDOW) =>
  walk.steps.map((s) => things.map((t) => part(shown(walk, s, t, size))));
/** Nothing is seen in part, and each thing is seen at one step. */
function expectNoneCut(walk: Walk, things: readonly Standing[], size: Size = WINDOW): void {
  const all = seen(walk, things, size);
  for (const step of all) for (const share of step) expect([0, 1]).toContain(share);
  things.forEach((_, i) => {
    expect(all.filter((step) => step[i] === 1)).toHaveLength(1);
  });
}

const ribbon = { x: 100, y: 1200, w: 4000, h: 260 };
const row = Array.from({ length: 14 }, (_, i) => at(130 + i * 280, 1230, 130, 190));

describe("which frames are gone along", () => {
  const filled = (w: number, h: number, size: Size) =>
    walkAlong({ x: 0, y: 0, w, h }, [at(10, 10, 50, 50)], size) !== null;

  it("leaves the shapes people make pages in whole, in any window", () => {
    const shapes = [
      [1200, 750],
      [1600, 900],
      [2100, 2970],
      [390, 844],
      [360, 800],
      [2390, 1000],
      [660, 1000],
    ] as const;
    for (const [w, h] of shapes)
      for (const size of [WINDOW, NARROW, { w: 2560, h: 1080 }, { w: 500, h: 1200 }])
        expect(filled(w, h, size), `${w} by ${h} in ${size.w} by ${size.h}`).toBe(false);
  });
  it("begins at three to one, where whole it leaves half of the window empty", () => {
    expect(isLong({ w: 2990, h: 1000 })).toBe(false);
    expect(isLong({ w: 3000, h: 1000 })).toBe(true);
    expect(isLong({ w: 1000, h: 3000 })).toBe(true);
    expect(filled(3100, 1000, WINDOW)).toBe(false);
    expect(filled(3200, 1000, WINDOW)).toBe(true);
    expect(filled(3100, 1000, NARROW)).toBe(true);
    expect(filled(1000, 3000, WINDOW)).toBe(true);
    expect(filled(4000, 1000, { w: 2560, h: 1080 })).toBe(false);
  });
  it("has no steps where there is nothing to go along", () => {
    expect(walkAlong(ribbon, [], WINDOW)).toBeNull();
    expect(walkAlong(ribbon, [at(200, 1300, 3000, 10, "line")], WINDOW)).toBeNull();
  });
});

describe("a frame made up of columns", () => {
  it("is cut between them: every picture is whole, at one step, and larger", () => {
    const walk = stepsOf(ribbon, row);
    expectNoneCut(walk, row);
    expect(walk.steps).toHaveLength(7);
    for (const s of walk.steps) {
      expect(s.things).toHaveLength(2);
      // Nearly as high as the window.
      expect(s.view.zoom * 260).toBeGreaterThan(900 * 0.8);
    }
  });
  it("is gone along the same way from the top down", () => {
    const tall = row.map(turned);
    const walk = stepsOf(turnedBox(ribbon), tall, { w: 900, h: 1440 });
    expect(walk.down).toBe(true);
    expectNoneCut(walk, tall, { w: 900, h: 1440 });
    expect(walk.steps).toHaveLength(7);
  });
  it("does the same in a narrow window, with less at a time", () => {
    const walk = stepsOf(ribbon, row, NARROW);
    expectNoneCut(walk, row, NARROW);
    expect(walk.steps.length).toBeGreaterThan(7);
  });
  it("holds two rows together where their columns are level", () => {
    const grid = Array.from({ length: 20 }, (_, i) =>
      at((i % 10) * 420 + 40, Math.floor(i / 10) * 320 + 40, 380, 280),
    );
    const walk = stepsOf({ x: 0, y: 0, w: 4240, h: 680 }, grid);
    expectNoneCut(walk, grid);
    for (const s of walk.steps) expect(s.things.length % 2).toBe(0);
  });
  it("holds about as much at each step, not a rest at the last", () => {
    const five = Array.from({ length: 7 }, (_, i) => at(i * 500 + 50, 50, 400, 400));
    const walk = stepsOf({ x: 0, y: 0, w: 3550, h: 500 }, five);
    expect(walk.steps.map((s) => s.things.length)).toEqual([2, 2, 2, 1]);
    const eight = [...five, at(3550, 50, 400, 400), at(4050, 50, 400, 400)];
    const more = stepsOf({ x: 0, y: 0, w: 4550, h: 500 }, eight);
    const counts = more.steps.map((s) => s.things.length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });
  it("shows pictures that touch without a slice of the next", () => {
    const tiles = Array.from({ length: 12 }, (_, i) => at(i * 300, 0, 300, 300));
    const walk = stepsOf({ x: 0, y: 0, w: 3600, h: 300 }, tiles);
    expectNoneCut(walk, tiles);
  });
  it("sees a picture that is much longer than the rest from further off, and only that one", () => {
    const wide = at(2000, 40, 1500, 420);
    const others = [0, 450, 900, 1350, 3600, 4050, 4500].map((x) => at(x, 40, 400, 420));
    const all = [...others, wide];
    const walk = stepsOf({ x: 0, y: 0, w: 5000, h: 500 }, all);
    expectNoneCut(walk, all);
    const [far, ...near] = [...walk.steps].sort((a, b) => a.view.zoom - b.view.zoom);
    expect(far?.things).toEqual([wide.id]);
    for (const s of near) expect(s.view.zoom).toBeCloseTo(near[0]?.view.zoom ?? 0, 5);
  });
  it("stands in the middle of the window with room beside it", () => {
    for (const size of [WINDOW, NARROW])
      for (const s of stepsOf(ribbon, row, size).steps) {
        const b = boxToScreen(s.view, s.box);
        expect(b.x + b.w / 2).toBeCloseTo(size.w / 2, 3);
        expect(b.x).toBeGreaterThanOrEqual(20);
        expect(b.y + b.h / 2).toBeCloseTo(size.h / 2, 3);
      }
  });
});

describe("a pole of pictures wider than it lets them be high", () => {
  const pole = { x: 0, y: 1600, w: 260, h: 3000 };
  const heights = [260, 130, 300, 260, 150, 260, 290, 240, 260];
  let y = 1630;
  const down = heights.map((h) => {
    const t = at(30, y, 200, h);
    y += h + 40;
    return t;
  });
  it("shows them whole and at one size, though the frame could fill the window", () => {
    const walk = stepsOf(pole, down);
    expectNoneCut(walk, down);
    expect(new Set(walk.steps.map((s) => part(s.view.zoom))).size).toBe(1);
    expect(walk.steps[0]?.view.zoom).toBeGreaterThan(2);
  });
});

describe("what cannot be cut", () => {
  const frame = { x: 0, y: 0, w: 5000, h: 600 };
  it("two rows out of step: each picture is whole at one step at least", () => {
    const rows = [
      ...Array.from({ length: 14 }, (_, i) => at(20 + i * 350, 20, 330, 270)),
      ...Array.from({ length: 13 }, (_, i) => at(195 + i * 350, 310, 330, 270)),
    ];
    const walk = stepsOf(frame, rows);
    const all = seen(walk, rows);
    rows.forEach((_, i) => {
      expect(Math.max(...all.map((s) => s[i] ?? 0)), `picture ${i}`).toBe(1);
    });
    expect(walk.steps).toHaveLength(7);
  });
  it("one picture as long as the frame is gone along in even pieces that overlap", () => {
    const page = at(0, 0, 1440, 9000);
    const walk = stepsOf({ x: 0, y: 0, w: 1440, h: 9000 }, [page]);
    expect(walk.down).toBe(true);
    const { steps } = walk;
    expect(steps[0]?.box.y).toBe(0);
    const last = steps.at(-1)?.box;
    expect((last?.y ?? 0) + (last?.h ?? 0)).toBeCloseTo(9000, 3);
    const ways = steps.slice(1).map((s, i) => s.box.y - (steps[i]?.box.y ?? 0));
    for (const way of ways) {
      expect(way).toBeCloseTo(ways[0] ?? 0, 3);
      expect(way).toBeLessThan((steps[0]?.box.h ?? 0) * 0.95);
    }
  });
});

describe("words and lines along the frame", () => {
  const frame = { x: 0, y: 0, w: 4000, h: 500 };
  const pictures = Array.from({ length: 8 }, (_, i) => at(300 + i * 450, 140, 400, 300));

  it("a heading over all of it holds nothing together, and runs on", () => {
    const heading = at(40, 30, 3800, 60, "other");
    const walk = stepsOf(frame, [heading, ...pictures]);
    expectNoneCut(walk, pictures);
    expect(walk.steps.every((s) => s.things.includes(heading.id))).toBe(true);
    // It is read from where it begins to where it ends.
    const spot = (x: number, w: number) => ({ ...heading, box: { ...heading.box, x, w } });
    expect(part(shown(walk, walk.steps[0] as Step, spot(40, 200), WINDOW))).toBe(1);
    expect(part(shown(walk, walk.steps.at(-1) as Step, spot(3700, 140), WINDOW))).toBe(1);
  });
  it("a caption is seen with its picture, under it or after it", () => {
    const under = pictures.map((p) => at(p.box.x, 450, 300, 30, "other"));
    expectNoneCut(stepsOf(frame, [...pictures, ...under]), [...pictures, ...under]);
    const tall = { x: 0, y: 0, w: 500, h: 4000 };
    const down = Array.from({ length: 7 }, (_, i) => at(40, 120 + i * 540, 420, 440));
    const after = down.map((p) => at(40, p.box.y + 452, 300, 24, "other"));
    const heading = at(40, 40, 420, 60, "other");
    const all = [heading, ...down, ...after];
    const walk = stepsOf(tall, all);
    expectNoneCut(walk, all);
    expect(walk.steps).toHaveLength(7);
    down.forEach((p, i) => {
      expect(walk.steps[i]?.things).toContain(p.id);
      expect(walk.steps[i]?.things).toContain(after[i]?.id);
    });
    expect(walk.steps[0]?.things).toContain(heading.id);
  });
  it("a page of words among pictures has steps of its own", () => {
    const essay = at(1650, 40, 900, 420, "other");
    const all = [...pictures.filter((p) => p.box.x < 1600 || p.box.x > 2600), essay];
    const walk = stepsOf(frame, all);
    expectNoneCut(walk, all);
    expect(walk.steps.find((s) => s.things.includes(essay.id))?.things).toEqual([essay.id]);
  });
  it("an arrow in the gap between two steps is seen at both, and leads from one to the other", () => {
    const arrows = pictures.map((p) => at(p.box.x + 405, 250, 40, 20, "line"));
    const walk = stepsOf(frame, [...pictures, ...arrows]);
    expectNoneCut(walk, pictures);
    for (const [i, s] of walk.steps.slice(1).entries()) {
      const both = arrows.filter(
        (a) => s.things.includes(a.id) && walk.steps[i]?.things.includes(a.id),
      );
      expect(both).toHaveLength(1);
    }
  });
});
