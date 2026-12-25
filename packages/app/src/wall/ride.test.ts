import { expect, test } from "vitest";
import { type End, type Frames, Ride } from "./ride.ts";

/** Frames that come when the test says, every `ms`. */
function screen(ms = 16.7) {
  let now = 1000;
  let waits: ((ms: number) => void) | null = null;
  const frames: Frames = {
    next: (step) => {
      waits = step;
      return 1;
    },
    cancel: () => {
      waits = null;
    },
  };
  const run = (most = 1000) => {
    let n = 0;
    for (; waits && n < most; n++) {
      const step = waits;
      waits = null;
      now += ms;
      step(now);
    }
    return n * ms;
  };
  return { frames, run };
}

function ride(from: End, ms?: number) {
  const s = screen(ms);
  const seen: number[] = [];
  const ends: End[] = [];
  const r = new Ride(
    from,
    (p) => seen.push(p),
    (end) => ends.push(end),
    s.frames,
  );
  return { r, seen, ends, run: s.run };
}

test.each([8.3, 16.7, 33])("goes the whole way in about half a second at %d ms a frame", (ms) => {
  const { r, seen, ends, run } = ride(1, ms);
  r.goTo(0);
  const took = run();
  expect(ends).toEqual([0]);
  expect(r.p).toBe(0);
  expect(took).toBeGreaterThan(350);
  expect(took).toBeLessThan(950);
  // Straight there, never back or over.
  expect(seen).toEqual([...seen].sort((a, b) => b - a));
});

test.each([100, 250])("is there soon also where a frame takes %d ms", (ms) => {
  const { r, seen, ends, run } = ride(0, ms);
  r.goTo(1);
  expect(run()).toBeLessThan(1600);
  expect(ends).toEqual([1]);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
});

test("one late frame among good ones does not make it jump", () => {
  let now = 1000;
  let step: (ms: number) => void = () => {};
  const seen: number[] = [];
  const r = new Ride(
    0,
    (p) => seen.push(p),
    () => {},
    {
      next: (s) => {
        step = s;
        return 1;
      },
      cancel: () => {},
    },
  );
  r.goTo(1);
  for (const ms of [16, 16, 16, 16, 300, 16, 16]) {
    now += ms;
    step(now);
  }
  const steps = seen.map((p, i) => p - (seen[i - 1] ?? 0));
  // At its fastest it goes 0.153 of the way in a frame that is not late.
  expect(Math.max(...steps)).toBeLessThan(0.16);
});

test("keeps to the hand and rests when it does", () => {
  const { r, ends, run } = ride(1);
  r.follow(0.6);
  run();
  expect(r.p).toBeCloseTo(0.6, 2);
  expect(r.moving).toBe(false);
  expect(ends).toEqual([]);
});

test("turns round on the way without a jump", () => {
  const { r, seen, ends, run } = ride(1);
  r.goTo(0);
  run(8);
  r.goTo(1);
  run();
  expect(ends).toEqual([1]);
  const jumps = seen.slice(1).map((p, i) => Math.abs(p - (seen[i] as number)));
  expect(Math.max(...jumps)).toBeLessThan(0.09);
});

test("goes on with the speed the hand had", () => {
  const { r, run } = ride(1);
  for (const p of [0.95, 0.88, 0.8, 0.71]) {
    r.follow(p);
    run(1);
  }
  const { p, speed } = r;
  expect(speed).toBeLessThan(-1);
  r.goTo(0);
  run(1);
  expect(r.p).toBeLessThan(p);
  expect((r.p - p) / 0.0167).toBeCloseTo(speed, -1);
});
