import { describe, expect, it } from "vitest";
import { easeOut, springEasing } from "./spring.ts";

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
