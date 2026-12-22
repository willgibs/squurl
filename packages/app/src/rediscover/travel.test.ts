import type { RediscoverSave } from "@squurl/data";
import { describe, expect, it } from "vitest";
import { howTo, onItsWay } from "./travel.ts";

const save = (id: string, from?: string): RediscoverSave =>
  ({ id, from: from ? { id: from } : null }) as unknown as RediscoverSave;

describe("which way a picture goes", () => {
  it("shrinks into the line of the one that came from it, and grows out of it going back", () => {
    expect(howTo(save("a", "new"), save("b", "a"))).toBe("in");
    expect(howTo(save("b", "a"), save("a", "new"))).toBe("out");
  });

  it("only fades when the next one did not come from it", () => {
    expect(howTo(save("a", "new"), save("b"))).toBe("fade");
    expect(howTo(save("a"), save("b"))).toBe("fade");
  });

  it("leaves the small picture beside the line while a note stands between two", () => {
    expect(howTo(save("note", "a"), save("b", "a"))).toBe("beside");
    expect(howTo(save("b", "a"), save("note", "a"))).toBe("beside");
  });
});

describe("a picture as the small one", () => {
  /** Where the part that is not cut away lands. */
  const lands = (
    large: Parameters<typeof onItsWay>[0],
    { transform, clipPath }: ReturnType<typeof onItsWay>,
  ) => {
    const [x = 0, y = 0, k = 1] = [...transform.matchAll(/-?[\d.]+(?:e-?\d+)?/g)].map(Number);
    const [cutY = 0, cutX = 0] = [...clipPath.matchAll(/-?[\d.]+(?:e-?\d+)?/g)].map(Number);
    return {
      x: large.x + x + cutX * k,
      y: large.y + y + cutY * k,
      w: (large.w - 2 * cutX) * k,
      h: (large.h - 2 * cutY) * k,
    };
  };
  const to = { x: 400, y: 700, w: 44, h: 44 };

  it.each([
    ["tall", { x: 388, y: 64, w: 424, h: 608 }],
    ["wide", { x: 48, y: 200, w: 1104, h: 184 }],
    ["square", { x: 300, y: 64, w: 600, h: 600 }],
  ])("a %s one lands on the square exactly", (_name, large) => {
    const at = lands(large, onItsWay(large, to, 1));
    for (const side of ["x", "y", "w", "h"] as const) expect(at[side]).toBeCloseTo(to[side], 4);
    // It starts as it stands, whole.
    expect(lands(large, onItsWay(large, to, 0))).toEqual(large);
  });
});
