import { describe, expect, it } from "vitest";
import { type AgentClock, markWorking, WORKING_MS } from "./working.ts";

function manualClock(): AgentClock & { advance(ms: number): void } {
  let t = 0;
  let n = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout: (fn, ms) => {
      timers.set(++n, { at: t + ms, fn });
      return n;
    },
    clearTimeout: (h) => void timers.delete(h as number),
    advance(ms) {
      t += ms;
      for (const [id, x] of [...timers]) {
        if (x.at > t) continue;
        timers.delete(id);
        x.fn();
      }
    },
  };
}

describe("markWorking", () => {
  it("is five seconds, working at 4,999 ms and not at 5,000", () => {
    expect(WORKING_MS).toBe(5000);
    const clock = manualClock();
    const timers = new Map<string, unknown>();
    const ended: string[] = [];
    expect(markWorking(timers, clock, "a", WORKING_MS, () => ended.push("a"))).toBe(true);
    clock.advance(4999);
    expect(ended).toEqual([]);
    clock.advance(1);
    expect(ended).toEqual(["a"]);
  });

  it("restarts on a second command, and says only the first is new", () => {
    const clock = manualClock();
    const timers = new Map<string, unknown>();
    const ended: string[] = [];
    markWorking(timers, clock, "a", WORKING_MS, () => ended.push("a"));
    clock.advance(4000);
    expect(markWorking(timers, clock, "a", WORKING_MS, () => ended.push("a"))).toBe(false);
    clock.advance(4999);
    expect(ended).toEqual([]);
    clock.advance(1);
    expect(ended).toEqual(["a"]);
  });
});
