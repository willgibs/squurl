import { expect, test } from "vitest";
import { apart, lookAt, type Pixels, walk } from "./look.ts";

/** A picture of 24 by 24 whose pixel at x, y is what `at` says: red, green, blue and how clear it is not. */
function drawn(at: (x: number, y: number) => [number, number, number, number?]): Pixels {
  const side = 24;
  const data = Array.from({ length: side * side }, (_, i) => {
    const [r, g, b, a = 255] = at(i % side, Math.floor(i / side));
    return [r, g, b, a];
  }).flat();
  return { data, width: side, height: side };
}
const RED: [number, number, number] = [210, 40, 30];
const GREEN: [number, number, number] = [20, 130, 80];
const plain = (c: [number, number, number]) => lookAt(drawn(() => c));

test("a picture's palette is its own colors with their shares, the largest first", () => {
  const { palette, color } = lookAt(drawn((x) => (x < 18 ? GREEN : RED)));
  expect(palette).toEqual([
    { color: 0x148250, share: 750 },
    { color: 0xd2281e, share: 250 },
  ]);
  expect(color).toBe(0x446c44);
});

test("shades of one color are one color, and the shares are of a thousand", () => {
  const { palette } = lookAt(drawn((x, y) => (x === 0 ? RED : [18 + y, 126 + (x % 7), 80])));
  expect(palette).toHaveLength(2);
  expect(palette.reduce((sum, { share }) => sum + share, 0)).toBe(1000);
});

test("what is clear lies on white", () => {
  expect(lookAt(drawn(() => [0, 0, 0, 0])).color).toBe(0xffffff);
});

test("the same picture is no way off, and one of another color is farther than one much like it", () => {
  const green = plain(GREEN);
  expect(apart(green, green)).toBeCloseTo(0, 5);
  const like = lookAt(drawn((x) => (x < 20 ? GREEN : RED)));
  expect(apart(green, like)).toBeLessThan(apart(green, plain(RED)));
  expect(apart(green, plain(RED))).toBe(apart(plain(RED), green));
});

test("the walk goes past every picture once, and like ones follow one another", () => {
  // Two heaps on a line, told out of order.
  const at = [0, 10, 1, 11, 2, 12, 3, 13];
  const way = walk(at.length, (a, b) => Math.abs((at[a] as number) - (at[b] as number)));
  expect([...way].sort()).toEqual(at.map((_, i) => i));
  const heaps = way.map((i) => ((at[i] as number) < 5 ? 0 : 1));
  expect(heaps.filter((h, i) => i > 0 && h !== heaps[i - 1])).toHaveLength(1);
  expect(walk(0, () => 0)).toEqual([]);
});
