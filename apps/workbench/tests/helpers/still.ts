import type { Page } from "@playwright/test";

/** How long a story's picture may keep changing before it is called restless. */
export const STILL_MS = 15_000;

/**
 * Takes pictures as `toHaveScreenshot` does until two in a row agree, and returns the last. A page
 * that keeps changing for `ms` fails with a message that names it (`name`: the story and its
 * scheme), rather than capturing until the test's own timeout ends it without saying why.
 */
export async function still(page: Page, name: string, ms = STILL_MS): Promise<Buffer> {
  const capture = () => page.screenshot({ animations: "disabled", caret: "hide", scale: "css" });
  const until = Date.now() + ms;
  let last = await capture();
  while (Date.now() < until) {
    const next = await capture();
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error(
    `${name} never held still: no two pictures in a row agreed in ${ms / 1000} s, so it has no picture to record`,
  );
}
