import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Presses twice at a button's middle, as a hand does: the pointer stays where it is, and the page
 * has 120 ms in between to put something else there. (`dblclick` leaves it no time.)
 */
export async function doubleClick(page: Page, button: Locator): Promise<void> {
  const box = await button.boundingBox();
  if (!box) throw new Error("the button is not on the page");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (const clickCount of [1, 2]) {
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
    await page.waitForTimeout(120);
  }
}

/** Until nothing in what matches moves, so that a press lands where the button is. */
export async function still(page: Page, selector: string): Promise<void> {
  await expect
    .poll(() =>
      page
        .locator(selector)
        .evaluateAll((all) => all.flatMap((el) => el.getAnimations({ subtree: true })).length),
    )
    .toBe(0);
}

/** Holds a key as a hand does: one press and its repeats, then let go. */
export async function hold(page: Page, key: string): Promise<void> {
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down(key);
    await page.waitForTimeout(40);
  }
  await page.keyboard.up(key);
}
