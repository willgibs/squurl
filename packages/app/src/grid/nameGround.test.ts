import { describe, expect, test } from "vitest";
import { cellsOf, groundOf, inkOn, readsAt } from "./nameGround.ts";

type RGB = [number, number, number];
const gray = (v: number): RGB => [v, v, v];

describe("the ground of a picture's name", () => {
  const COLS = 6;
  /** Colors as far apart as they come, beside each other. */
  const wild = (seed: number): RGB[] => {
    let n = seed;
    const next = () => {
      n = (n * 1103515245 + 12345) % 2147483648;
      return Math.floor((n / 2147483648) * 6) * 51;
    };
    return Array.from({ length: COLS * 5 }, () => [next(), next(), next()]);
  };

  test("a cell is the average of all that lies in it, however fine", () => {
    // Stripes of one pixel over the left half, a plain color over the right, 41 by 7.
    const [width, height] = [41, 7];
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const x = i % width;
      data.set(x < 20 ? (x % 2 ? [255, 0, 0, 255] : [0, 0, 100, 255]) : [9, 9, 9, 255], i * 4);
    }
    const cells = cellsOf({ data, width, height }, 4, 2);
    expect(cells).toHaveLength(8);
    for (const at of [0, 4]) {
      expect(cells[at]?.[0]).toBeGreaterThan(110);
      expect(cells[at]?.[0]).toBeLessThan(145);
      expect(cells[at + 3]).toEqual([9, 9, 9]);
    }
  });

  /** At two pixels to a px of the card. */
  const [WIDE, HIGH] = [COLS * 28, 128];
  const drawn = (cells: RGB[], ink: "light" | "dark"): RGB[] => {
    const data = groundOf(cells, COLS, ink, WIDE, HIGH, 2);
    return Array.from({ length: WIDE * HIGH }, (_, i) => [...data.slice(i * 4, i * 4 + 3)] as RGB);
  };
  /** Each pixel with the next one across and the next one down. */
  const pairs = (all: RGB[]): [RGB, RGB][] =>
    all.flatMap((a, i) =>
      [i % WIDE < WIDE - 1 ? all[i + 1] : undefined, all[i + WIDE]].flatMap((b) =>
        b ? [[a, b] as [RGB, RGB]] : [],
      ),
    );

  // Forty grounds, pixel by pixel: seconds of plain arithmetic, and longer beside other work. The limit
  // only ends a hang.
  test("its words read on every pixel and halfway to the next, in either ink", {
    timeout: 60_000,
  }, () => {
    let least = 21;
    for (let seed = 1; seed <= 20; seed++)
      for (const ink of ["light", "dark"] as const)
        for (const [a, b] of pairs(drawn(wild(seed), ink)))
          least = Math.min(
            least,
            readsAt(a, ink),
            readsAt(a.map((v, k) => (v + (b[k] ?? 0)) / 2) as RGB, ink),
          );
    expect(least).toBeGreaterThanOrEqual(4.5);
  });

  test("one color flows into the next, with no edge where a cell ends", () => {
    // Cells of 28 pixels, and the light words read on both colors: they stay as they are.
    const cells = Array.from({ length: COLS * 5 }, (_, i) => gray(i % COLS < 3 ? 0 : 90));
    const row = drawn(cells, "light").slice(0, WIDE);
    const steps = row.slice(1).map((c, i) => c[0] - (row[i] as RGB)[0]);
    expect(Math.min(...steps)).toBe(0);
    expect(Math.max(...steps)).toBeLessThan(90 / 28 + 1);
  });

  test("colors on which they read already stay as they are", () => {
    for (const [ink, color] of [
      ["light", [20, 30, 60]],
      ["dark", [235, 225, 190]],
    ] as const)
      expect(new Set(drawn(Array(COLS * 5).fill(color), ink).map(String))).toEqual(
        new Set([String(color)]),
      );
  });

  test("the ink is the one that leaves more of the picture", () => {
    expect(inkOn([gray(200), gray(170), gray(40)])).toBe("dark");
    expect(inkOn([gray(90), gray(60), gray(200)])).toBe("light");
  });
});
