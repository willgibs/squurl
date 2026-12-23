import type { Page } from "@playwright/test";

/**
 * Pauses the page's clock (`page.clock.install()` first) a second ahead; a stall may pass that
 * second, so it tries again. Until then the clock runs with the wall's, on a slow machine through
 * the whole of what a test is about to time: pause, then do what starts the timer, then `runFor`.
 */
export async function pauseAhead(page: Page): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const t0 = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(t0 + 1000);
      return;
    } catch (error) {
      if (attempt >= 5 || !String(error).includes("fast-forward to the past")) throw error;
    }
  }
}
