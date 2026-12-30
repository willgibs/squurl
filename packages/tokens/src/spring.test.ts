import { describe, expect, it } from "vitest";
import { easeOut, SPRING_RELAYOUT, springEasing, springKick } from "./spring.ts";

describe("sampled easings", () => {
  it("spring progress runs 0 to 1 and matches its duration", () => {
    const s = springEasing({ stiffness: 380, damping: 36 });
    expect(s.duration).toBeGreaterThan(200);
    expect(s.duration).toBeLessThan(1000);
    expect(s.at(0)).toBe(0);
    expect(s.at(s.duration)).toBe(1);
    expect(s.at(s.duration / 2)).toBeGreaterThan(0.8);
    expect(s.easing.startsWith("linear(0.0000,")).toBe(true);
  });

  it("a push goes out at its own speed, comes back, and is over with the spring", () => {
    const { duration } = springEasing(SPRING_RELAYOUT);
    const kick = springKick(SPRING_RELAYOUT);
    expect(kick(0)).toBe(0);
    // 1 px a millisecond, so nearly 4 px after 4 ms.
    expect(kick(4)).toBeGreaterThan(3);
    expect(kick(4)).toBeLessThanOrEqual(4);
    expect(Math.max(...Array.from({ length: duration }, (_, t) => kick(t)))).toBeLessThan(40);
    expect(Math.abs(kick(duration - 1))).toBeLessThan(0.1);
    expect(kick(duration)).toBe(0);
  });

  it("ease-out is monotonic", () => {
    const e = easeOut(200);
    let prev = 0;
    for (let t = 0; t <= 200; t += 10) {
      const v = e.at(t);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});
