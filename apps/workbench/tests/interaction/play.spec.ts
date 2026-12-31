import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Play: what the grid shows fills the window, one thing after another. What stands, and what flew where,
// is read off the page.

const PLAY = "Alt+Meta+KeyP";
const layer = (page: Page) => page.getByRole("dialog", { name: /^Playing / });
const bar = (page: Page) => layer(page).getByRole("group", { name: "Playing" });
const stands = (page: Page) => layer(page).locator('[data-phase="stands"]');
const picture = (page: Page) => stands(page).locator("img").last();
const boxOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`${selector} is not on the page`);
  return box;
};

test("plays what the grid shows, by itself and by hand, and ends at the card of what stood", async ({
  page,
}) => {
  await openStory(page, "app-play--few");
  // The one that is chosen comes first.
  await page.locator('.sq-grid-card[aria-label="A picture"]').click();
  await page.keyboard.press(PLAY);
  await expect(layer(page)).toBeFocused();
  await expect(picture(page)).toHaveAttribute("alt", "A picture");
  // The host is asked to leave the display on, so long as it runs.
  const displayOn = page.locator("html[data-display-on]");
  await expect(displayOn).toHaveCount(1);

  // On by hand through one of each kind: a page, a clip, a loop, and past a file with no picture.
  for (const name of ["A page", "A clip", "A loop"]) {
    await page.keyboard.press("ArrowRight");
    await expect(picture(page)).toHaveAttribute("alt", name);
    await expect(layer(page).getByRole("status")).toHaveText(name);
  }
  await page.keyboard.press("ArrowRight");
  await expect(stands(page)).toContainText("Try the brick red");
  await page.keyboard.press("ArrowRight");
  await expect(stands(page)).toContainText("example.org");
  await page.keyboard.press("ArrowLeft");
  await expect(stands(page)).toContainText("Try the brick red");
  await page.keyboard.press("ArrowLeft");
  await expect(picture(page)).toHaveAttribute("alt", "A loop");

  // The bar comes with the pointer, and what is chosen in it is there again the next time.
  await expect(bar(page)).toHaveCSS("opacity", "0");
  await page.mouse.move(300, 300);
  await page.mouse.move(340, 300);
  await expect(bar(page)).toHaveCSS("opacity", "1");
  await bar(page).getByRole("button", { name: "Pause" }).click();
  await expect(displayOn).toHaveCount(0);
  await bar(page).getByRole("button", { name: "Brisk" }).click();
  await expect(bar(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();

  // It goes on by itself once it is no longer paused.
  await layer(page).focus();
  await page.keyboard.press(" ");
  await expect(stands(page)).toContainText("Try the brick red", { timeout: 15_000 });
  await page.keyboard.press("ArrowLeft");
  await expect(picture(page)).toHaveAttribute("alt", "A loop");

  // Escape ends it: the picture goes to its card, which has the keys.
  await expect(displayOn).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(displayOn).toHaveCount(0);
  await expect(layer(page)).toHaveCount(0);
  const card = page.locator('.sq-grid-card[aria-label="A loop"]');
  await expect(card).toBeFocused();
  await expect(card).toBeInViewport();
  await expect(card).toHaveCSS("visibility", "visible");
  await page.keyboard.press(PLAY);
  await expect(bar(page).getByRole("button", { name: "Brisk" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(layer(page)).toHaveCount(0);
});

test("a collection is played from its menu", async ({ page }) => {
  await openStory(page, "app-play--museum");
  await page
    .getByRole("navigation")
    .getByRole("link", { name: /^Posters/ })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Play", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Playing Posters" })).toBeFocused();
  await expect(picture(page)).toBeVisible();
  // As large as the window lets it be, and whole.
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  await expect
    .poll(async () => (await boxOf(page, '.sq-play [data-phase="stands"] .sq-play-way')).height)
    .toBeGreaterThan(size.height * 0.8);
  const box = await boxOf(page, '.sq-play [data-phase="stands"] .sq-play-way');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(size.width);
  expect(box.y + box.height).toBeLessThanOrEqual(size.height);
});
