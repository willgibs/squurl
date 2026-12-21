import { createRequire } from "node:module";

/** How the matrix compares a picture with a baseline (playwright.config.ts uses these). */
export const SCREENSHOT = { maxDiffPixelRatio: 0, threshold: 0.1 } as const;

type Comparator = (
  actual: Buffer,
  expected: Buffer,
  options: typeof SCREENSHOT,
) => { errorMessage: string } | null;

let compare: Comparator | undefined;

// Playwright's own image comparator, the one `toHaveScreenshot` runs, reached through the
// playwright-core that @playwright/test itself loads. It is not a public API: a version that moves
// it fails same-picture.test.ts, which the unit tests run.
function comparator(): Comparator {
  if (compare) return compare;
  const fromTest = createRequire(createRequire(import.meta.url).resolve("@playwright/test"));
  const fromPlaywright = createRequire(fromTest.resolve("playwright"));
  const core = fromPlaywright("playwright-core/lib/coreBundle") as {
    utils: { getComparator(mime: string): Comparator };
  };
  compare = core.utils.getComparator("image/png");
  return compare;
}

/**
 * Whether two PNGs are the same picture as the matrix's check judges it: pixels compared with its
 * threshold, never bytes (two encodings of one picture differ byte for byte). `ui-snap update`
 * keeps a reduced-motion baseline exactly when this says the reduced picture is not the full one,
 * which is exactly when the check, without one, would fail.
 */
export function samePicture(actual: Buffer, expected: Buffer): boolean {
  return comparator()(actual, expected, SCREENSHOT) === null;
}
