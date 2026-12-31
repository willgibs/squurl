import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rect } from "./layout.ts";
import { framesOf, type Ground, type Pose, poseAt, Travels, waysOf } from "./travel.ts";

const at = (x: number, y: number, w = 100, h = 100): Rect => ({ x, y, w, h });
const seen = (r: Rect, o = 1): Pose => ({ ...r, o });
const change = (was: Record<string, Pose>, is: Record<string, Rect>, more = {}) =>
  waysOf({
    was: { poses: new Map(Object.entries(was)), cards: new Set(Object.keys(was)) },
    is: new Map(Object.entries(is)),
    under: () => null,
    w: 800,
    h: 600,
    ...more,
  });

describe("the ways of a change", () => {
  it("what stays travels, what is gone goes small where it stood, what is new rises after that", () => {
    const ways = change(
      { stays: seen(at(0, 0)), gone: seen(at(200, 0)), same: seen(at(600, 0)) },
      { stays: at(400, 300, 200, 200), new: at(200, 0), same: at(600, 0) },
    );
    expect([...ways.keys()].sort()).toEqual(["gone", "new", "stays"]);
    const [stays, gone, comes] = ["stays", "gone", "new"].map((id) => ways.get(id));
    if (!stays || !gone || !comes) throw new Error("a card has no way");
    expect(poseAt(stays, 0)).toMatchObject({ ...at(0, 0), o: 1 });
    expect(poseAt(stays, 1000)).toMatchObject({ ...at(400, 300, 200, 200), o: 1 });
    // Never pale on the way.
    for (let t = 0; t < 500; t += 20) expect(poseAt(stays, t).o).toBe(1);
    const small = poseAt(gone, 1000);
    expect(small).toMatchObject({ o: 0 });
    expect(small.w).toBeLessThan(100);
    expect(small.x + small.w / 2).toBeCloseTo(250);
    // Two pictures are never seen in one place: as the new one shows, the old one is all but gone.
    for (let t = 0; t < 600; t += 5)
      expect(Math.min(poseAt(gone, t).o, poseAt(comes, t).o)).toBeLessThan(0.2);
    expect(gone.z).toBeLessThan(0);
    expect(stays.z).toBeGreaterThan(0);
  });

  it("is over in about half a second, and the last card sets off within 40 ms of the first", () => {
    const was: Record<string, Pose> = {};
    const is: Record<string, Rect> = {};
    for (let i = 0; i < 40; i++) {
      was[`a${i}`] = seen(at((i % 8) * 100, Math.floor(i / 8) * 120));
      is[`a${39 - i}`] = at((i % 8) * 100, Math.floor(i / 8) * 120);
      is[`b${i}`] = at((i % 8) * 100, 20 + Math.floor(i / 8) * 120);
    }
    const ways = [...change(was, is).values()];
    const waits = ways.filter((way) => way.from.o === 1).map((way) => way.wait);
    expect(Math.max(...waits) - Math.min(...waits)).toBeLessThanOrEqual(40);
    for (const way of ways) {
      const late = poseAt(way, 480);
      expect(Math.hypot(late.x - way.to.x, late.y - way.to.y)).toBeLessThan(1);
    }
  });

  it("a card whose place is many screens away does not rush there: it goes, or comes", () => {
    const ways = change(
      { up: seen(at(0, 100)), down: seen(at(0, 5000)), out: seen(at(0, 5000)) },
      { up: at(0, 9000), down: at(0, 100), out: at(0, 7000) },
    );
    expect(ways.get("up")?.to.o).toBe(0);
    expect(ways.get("up")?.to.y).toBeLessThan(200);
    expect(ways.get("down")?.from.o).toBe(0);
    expect(ways.get("down")?.from.y).toBeLessThan(200);
    expect(ways.has("out")).toBe(false);
  });

  it("a card on a stack comes out from under it, and those that become one gather there", () => {
    const poses = new Map([
      ["top", seen(at(0, 0))],
      ["under", seen(at(0, 0))],
    ]);
    const is = new Map([
      ["top", at(0, 0)],
      ["under", at(200, 0)],
    ]);
    const under = () => at(0, 0);
    const out = waysOf({ was: { poses, cards: new Set(["top"]) }, is, under, w: 800, h: 600 });
    expect(out.get("under")).toMatchObject({ from: at(0, 0), z: -1 });
    const was = { poses: new Map([["under", seen(at(200, 0))]]), cards: new Set(["under"]) };
    const back = waysOf({ was, is: new Map([["top", at(0, 0)]]), under, w: 800, h: 600 });
    expect(back.get("under")).toMatchObject({ to: { ...at(0, 0), o: 1 }, z: -1 });
  });

  it("with Reduce Motion what stands elsewhere fades in there, shortly, and nothing moves", () => {
    const ways = change(
      { moved: seen(at(0, 0)), same: seen(at(200, 0)), gone: seen(at(400, 0)) },
      { moved: at(0, 200), same: at(200, 0), new: at(400, 0) },
      { still: true },
    );
    expect([...ways.keys()].sort()).toEqual(["moved", "new"]);
    for (const way of ways.values()) {
      expect(way.from).toMatchObject({ x: way.to.x, y: way.to.y, o: 0 });
      expect(poseAt(way, 120).o).toBe(1);
    }
  });
});

describe("cards on their way", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("document", {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A window of 800 by 600 whose cards are where `places` says. */
  function grid(places: Record<string, Rect>) {
    const clock = { now: 0 };
    const started: { id: string; frames: Keyframe[] }[] = [];
    const now = { places };
    const ground: Ground<string> = {
      scroller: { dataset: {}, scrollTop: 0 } as unknown as HTMLElement,
      viewTop: 0,
      viewportW: 800,
      viewportH: 600,
      still: false,
      foremost: null,
      hidden: new Set(),
      *mounted() {
        for (const [id, place] of Object.entries(now.places)) yield { id, all: [id], place };
      },
      whereIs: (id) => {
        const place = now.places[id];
        return place ? { place, shows: true } : null;
      },
      elementOf: (id) =>
        ({
          animate: (frames: Keyframe[]) => {
            started.push({ id, frames });
            const from = clock.now;
            return {
              get currentTime() {
                return clock.now - from;
              },
              cancel() {},
              finished: new Promise(() => {}),
            };
          },
        }) as unknown as HTMLElement,
      domX: (x) => x,
      domY: (y) => y,
      rests() {},
    };
    const travels = new Travels(ground);
    const turnTo = (next: Record<string, Rect>) => {
      const was = travels.scene();
      now.places = next;
      travels.turn(was);
      travels.begin();
    };
    return { travels, turnTo, clock, started };
  }

  it("a change in the middle takes each card from where it is, as fast as it was going", () => {
    const { travels, turnTo, clock } = grid({ a: at(0, 0) });
    turnTo({ a: at(600, 0) });
    const x = (t: number) => {
      clock.now = t;
      return travels.rectOf("a", at(0, 0)).x;
    };
    const speed = (x(100) - x(96)) / 4;
    const where = x(100);
    expect(where).toBeGreaterThan(50);
    expect(speed).toBeGreaterThan(1);
    turnTo({ a: at(0, 0) });
    expect(x(100)).toBeCloseTo(where);
    // It is still carried on for a moment before it turns round.
    expect((x(104) - where) / 4).toBeGreaterThan(speed / 2);
    expect(x(700)).toBeCloseTo(0);
  });

  it("the browser is told the very way that is reckoned with", () => {
    const { travels, turnTo, clock, started } = grid({ a: at(0, 0) });
    turnTo({ a: at(600, 0) });
    clock.now = 100;
    turnTo({ a: at(0, 300, 50, 50) });
    const { frames } = started[1] as { frames: Keyframe[] };
    const length = 1000;
    expect(frames.length).toBeGreaterThan(20);
    expect(frames.every((f, i) => i === 0 || (f.offset ?? 0) >= (frames[i - 1]?.offset ?? 0))).toBe(
      true,
    );
    const drawn = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/;
    const [middle] = frames.filter((f) => (f.offset ?? 0) > 0.2);
    const [, left, top] = drawn.exec(String(middle?.transform)) ?? [];
    // The time of that point, by where the card is then.
    let best = Number.POSITIVE_INFINITY;
    for (let t = 0; t < length; t += 0.25) {
      clock.now = 100 + t;
      const r = travels.rectOf("a", at(0, 300, 50, 50));
      best = Math.min(best, Math.hypot(r.x - Number(left), r.y - Number(top)));
    }
    expect(best).toBeLessThan(1);
  });

  it("a card that goes is kept until it is gone, and comes back from where it is", () => {
    const { travels, turnTo, clock } = grid({ a: at(0, 0), b: at(200, 0) });
    turnTo({ b: at(0, 0) });
    expect([...travels.leaving.keys()]).toEqual(["a"]);
    clock.now = 60;
    turnTo({ a: at(0, 0), b: at(200, 0) });
    expect(travels.leaving.size).toBe(0);
    const pose = travels.scene().poses.get("a");
    expect(pose?.o).toBeGreaterThan(0);
    expect(pose?.o).toBeLessThan(1);
    turnTo({ b: at(0, 0) });
    vi.advanceTimersByTime(1000);
    expect(travels.leaving.size).toBe(0);
  });

  it("a wait is a part of the way, not a delay the page has to end", () => {
    const [way] = change({ a: seen(at(0, 0)) }, { a: at(700, 500) }).values();
    if (!way) throw new Error("no way");
    expect(way.wait).toBeGreaterThan(10);
    const draw = (r: Rect) => `translate(${r.x}px, ${r.y}px)`;
    const [first, second] = framesOf(way, at(700, 500), draw).filter((f) => f.transform);
    expect(first).toMatchObject({ offset: 0, transform: "translate(0px, 0px)" });
    expect(second?.transform).toBe(first?.transform);
    expect(second?.offset).toBeGreaterThan(0);
  });
});
