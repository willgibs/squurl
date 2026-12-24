import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// One press of Escape closes one thing. A key held a moment too long repeats, and no repeat may
// close what the press uncovered.

/** Holds Escape until `top` has gone, and a little longer. */
async function holdUntilGone(page: Page, top: Locator): Promise<void> {
  await page.keyboard.down("Escape");
  await expect(top).toBeHidden();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.down("Escape");
    await page.waitForTimeout(40);
  }
  await page.keyboard.up("Escape");
}

const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const picture = (page: Page) => page.locator(".sq-morph[data-open]");
// Said by the card, which knows at once; the bar of a selection that has ended is still fading.
const chosen = (page: Page) => page.getByRole("option", { selected: true });

/** Chooses a picture and opens it. */
async function openPicture(page: Page): Promise<void> {
  await openStory(page, "app-shell--playground");
  const card = page.getByRole("option").nth(2);
  await card.click();
  await expect(chosen(page)).toHaveCount(1);
  await card.press("Enter");
  await expect(inspector(page)).toBeVisible();
}

test("held on the opened picture it leaves what is selected behind it", async ({ page }) => {
  await openPicture(page);
  await holdUntilGone(page, inspector(page));
  await expect(chosen(page)).toHaveCount(1);
});

test("held on the palette it leaves the picture under it open", async ({ page }) => {
  await openPicture(page);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.locator("[data-palette][data-open]");
  await expect(palette.getByRole("combobox")).toBeFocused();
  await holdUntilGone(page, palette);
  await expect(picture(page)).toBeAttached();
  await expect(inspector(page)).toBeVisible();
  // Let go and pressed again, it closes that too.
  await page.keyboard.press("Escape");
  await expect(inspector(page)).toBeHidden();
});

test("held on a board's show it leaves the board open", async ({ page }) => {
  await openStory(page, "app-boards--present");
  const board = page.locator(".sq-board-host > .sq-board");
  await expect(board).toBeFocused();
  await expect(board).not.toHaveAttribute("data-moving");
  await page.keyboard.press("Alt+Meta+KeyP");
  const show = page.getByRole("dialog", { name: /^Presenting / });
  await expect(show).toBeFocused();
  await holdUntilGone(page, show);
  await expect(board).not.toHaveAttribute("data-moving");
  await expect(page.locator(".sq-board-page:not([data-leaving])")).toBeVisible();
  await expect(board).toBeFocused();
});

test("held on a picture looked at over another app it leaves the panel open", async ({ page }) => {
  await openStory(page, "app-from-any-app--opened");
  await expect(page.locator(".sq-any-tile")).not.toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  const looked = page.locator(".sq-any-large");
  await expect(looked).toBeVisible();
  const closed = () =>
    page.evaluate(() => window.__anyApp?.asked.some(([what]) => what === "close"));
  await holdUntilGone(page, looked);
  expect(await closed()).toBe(false);
  await page.keyboard.press("Escape");
  expect(await closed()).toBe(true);
});
