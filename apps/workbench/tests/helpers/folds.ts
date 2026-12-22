import type { Page } from "@playwright/test";

/** In what steps the window is made narrower, in px. */
const STEP = 10;

/**
 * Makes the window narrower until `so` holds and leaves it there; answers with its width. What
 * stands in the toolbar decides where a thing gives way, so a test that needs it folded, or only
 * just not, finds the width and never names one.
 */
export async function narrowUntil(
  page: Page,
  so: () => Promise<boolean>,
  { from = 1500, to = 720, height = 800 } = {},
): Promise<number> {
  for (let width = from; width >= to; width -= STEP) {
    await page.setViewportSize({ width, height });
    // The toolbar measures itself once the window has its new size, and may take a second look.
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    if (await so()) return width;
  }
  throw new Error(`nothing folded between ${from} and ${to} px`);
}
