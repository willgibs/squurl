import { describe, expect, it } from "vitest";
import { Clock, pictureTime, readingTime, travelEasing, travelOf } from "./clock.ts";

describe("Clock", () => {
  it("counts only while it goes", () => {
    let now = 0;
    const clock = new Clock(8000, () => now);
    now = 500;
    expect(clock.left).toBe(8000);
    clock.go();
    now = 2500;
    expect(clock.left).toBe(6000);
    clock.stop();
    now = 60_000;
    expect(clock.left).toBe(6000);
    clock.go();
    now = 80_000;
    expect([clock.left, clock.part]).toEqual([0, 1]);
  });

  it("keeps the part that is over when its time becomes another", () => {
    let now = 0;
    const clock = new Clock(8000, () => now);
    clock.go();
    now = 2000;
    clock.last(16_000);
    expect(clock.left).toBe(12_000);
    now = 6000;
    expect(clock.left).toBe(8000);
  });
});

describe("how long things stand", () => {
  it("gives a note the time it takes to read", () => {
    expect(readingTime("calm", 40)).toBe(pictureTime("calm"));
    expect(readingTime("calm", 900)).toBeGreaterThan(60_000);
    expect(readingTime("brisk", 900)).toBeLessThan(readingTime("slow", 900));
  });

  it("has a page go by as somebody reads, and an endless one faster", () => {
    // Six windows down, at a twelfth of the window a second, and a rest at both ends.
    expect(travelOf("calm", 4800, 800).total).toBeCloseTo(2 * 2200 + 75_000);
    expect(travelOf("calm", 800, 800).total).toBeGreaterThan(pictureTime("calm"));
    expect(travelOf("calm", 40, 800).total).toBe(pictureTime("calm"));
    expect(travelOf("calm", 200_000, 800).total).toBe(100_000);
  });

  it("rests at the page's top and foot, and goes at one pace between them", () => {
    const travel = travelOf("calm", 4800, 800);
    const at = travelEasing(travel).slice("linear(".length, -1).split(", ").map(Number);
    expect([at[0], at[1], at.at(-1)]).toEqual([0, 0, 1]);
    const steps = at.slice(1).map((v, i) => v - (at[i] as number));
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    const middle = steps.slice(8, -8);
    expect(Math.max(...middle) - Math.min(...middle)).toBeLessThan(0.0003);
  });
});
