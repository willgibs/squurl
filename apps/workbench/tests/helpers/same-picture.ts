import { createRequire } from "node:module";

/** How the matrix compares a picture with a baseline (playwright.config.ts uses these). */
export const SCREENSHOT = { maxDiffPixelRatio: 0, threshold: 0.1 } as const;

type Comparator = (
  actual: Buffer,
  expected: Buffer,
  options: typeof SCREENSHOT,
) => { errorMessage: string; diff?: Buffer } | null;
interface Pixels {
  width: number;
  height: number;
  data: Buffer;
}
interface Tools {
  compare: Comparator;
  read(png: Buffer): Pixels;
}

let tools: Tools | undefined;

// Playwright's own image comparator, the one `toHaveScreenshot` runs, and its PNG reader, reached
// through the playwright-core that @playwright/test itself loads. They are not a public API: a
// version that moves them fails same-picture.test.ts, which the unit tests run.
function playwright(): Tools {
  if (tools) return tools;
  const fromTest = createRequire(createRequire(import.meta.url).resolve("@playwright/test"));
  const fromPlaywright = createRequire(fromTest.resolve("playwright"));
  const core = fromPlaywright("playwright-core/lib/coreBundle") as {
    utils: { getComparator(mime: string): Comparator };
  };
  const { PNG } = fromPlaywright("playwright-core/lib/utilsBundle") as {
    PNG: { sync: { read(png: Buffer): Pixels } };
  };
  tools = { compare: core.utils.getComparator("image/png"), read: (png) => PNG.sync.read(png) };
  return tools;
}

/**
 * Whether two PNGs are the same picture as the matrix's check judges it: pixels compared with its
 * threshold, never bytes (two encodings of one picture differ byte for byte). `ui-snap update`
 * keeps a reduced-motion baseline exactly when this says the reduced picture is not the full one,
 * which is exactly when the check, without one, would fail.
 */
export function samePicture(actual: Buffer, expected: Buffer): boolean {
  return playwright().compare(actual, expected, SCREENSHOT) === null;
}

/** How many of the pixels that differ are named with their colors. */
const NAMED = 5;

/**
 * Where a picture differs from its baseline, in words, for a log read without the pictures: how
 * many pixels the check counted, the box around them, and the colors of those furthest apart.
 * Null when they are the same picture, or not the same size, which Playwright says itself.
 */
export function whereDifferent(actual: Buffer, expected: Buffer): string | null {
  const { compare, read } = playwright();
  const found = compare(actual, expected, SCREENSHOT);
  if (!found?.diff) return null;
  const [is, was, diff] = [read(actual), read(expected), read(found.diff)];
  if (is.width !== was.width || is.height !== was.height) return null;
  const color = ({ data }: Pixels, at: number) => [...data.subarray(at, at + 4)];
  const hex = (c: number[]) =>
    `#${(c[3] === 255 ? c.slice(0, 3) : c).map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  const off: { x: number; y: number; is: number[]; was: number[]; by: number }[] = [];
  for (let at = 0; at < diff.data.length; at += 4) {
    // The comparator paints what it counts pure red, and what it lets pass gray or yellow.
    if (hex(color(diff, at)) !== "#ff0000") continue;
    const [a, b] = [color(is, at), color(was, at)];
    const by = Math.hypot(...a.map((v, i) => v - (b[i] ?? 0)));
    off.push({ x: (at / 4) % is.width, y: Math.floor(at / 4 / is.width), is: a, was: b, by });
  }
  if (off.length === 0) return null;
  const least = (of: "x" | "y") => off.reduce((m, p) => Math.min(m, p[of]), Infinity);
  const most = (of: "x" | "y") => off.reduce((m, p) => Math.max(m, p[of]), 0);
  const [x, y] = [least("x"), least("y")];
  const named = off
    .sort((p, q) => q.by - p.by)
    .slice(0, NAMED)
    .map((p) => `  at ${p.x},${p.y}: ${hex(p.is)}, in the baseline ${hex(p.was)}`);
  const box = `${most("x") - x + 1} by ${most("y") - y + 1} at ${x},${y}`;
  return [`${off.length} pixels differ, in a box of ${box} (image pixels):`, ...named].join("\n");
}
