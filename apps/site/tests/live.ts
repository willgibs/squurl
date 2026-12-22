// What the tests of the live app in the home page's first screen share.
import { expect, type Frame, type Page, test } from "@playwright/test";

/** With Reduce Motion the app is live and no drawn hand plays on it: a test has it to itself. */
export const stillHand = { contextOptions: { reducedMotion: "reduce" } } as const;

/** Safari moves focus to links and buttons with Option-Tab. */
export const tabKey = (browserName: string) => (browserName === "webkit" ? "Alt+Tab" : "Tab");

/** The window while the visitor has the app. */
export const yours = (page: Page) => page.locator("#live[data-yours]");

/**
 * The app goes live after a chain of events: the page's load, an idle moment, the frame and the
 * app's bundle, its first render. Under load the bundle and the render take the time, so this waits
 * for that one event until the test's own limit, a guard against hanging.
 */
export async function live(page: Page): Promise<void> {
  await expect(page.locator("#live[data-live]")).toBeVisible({ timeout: test.info().timeout });
}

export async function demoFrame(page: Page): Promise<Frame> {
  await live(page);
  const handle = await page.locator("#live iframe").elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error("no demo frame");
  return frame;
}
