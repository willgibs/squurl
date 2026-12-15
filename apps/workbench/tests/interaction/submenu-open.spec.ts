import { expect, type Page, test } from "@playwright/test";
import { atRest, openStory } from "../helpers/story.ts";

// How a submenu opens decides whether a row is highlighted in it: from the keyboard its first
// enabled row is, so the next key acts on it; by the pointer none is, so the menu looks at rest
// until the pointer reaches a row or a key is pressed. Playwright's pointer stays inside the test
// browser.

const STORY = "ui-overlays--submenu-closed";
const ROW = "Add to Collection";

const trigger = (page: Page) => page.getByRole("menuitem", { name: ROW });
const sub = (page: Page) => page.getByRole("menu", { name: ROW });
const highlighted = (page: Page) => sub(page).locator("[data-highlighted]");

async function open(page: Page) {
  await openStory(page, STORY);
  await expect(trigger(page)).toBeVisible();
  await expect(sub(page)).toHaveCount(0);
}

for (const key of ["ArrowRight", "Enter", " "]) {
  test(`opened by ${key === " " ? "Space" : key}, the first enabled row is highlighted`, async ({
    page,
  }) => {
    await open(page);
    await trigger(page).focus();
    await page.keyboard.press(key);
    await atRest(sub(page));
    await expect(highlighted(page)).toHaveCount(1);
    await expect(highlighted(page)).toHaveText("Typography");
  });
}

for (const way of ["hover", "click"] as const) {
  test(`opened by a ${way}, no row is highlighted until the pointer or a key moves`, async ({
    page,
  }) => {
    await open(page);
    if (way === "hover") await trigger(page).hover();
    else await trigger(page).click();
    await atRest(sub(page));
    await expect(highlighted(page)).toHaveCount(0);
    // The pointer onto a row highlights that row.
    await sub(page).getByRole("menuitem", { name: "New Collection…" }).hover();
    await expect(highlighted(page)).toHaveText("New Collection…");
  });

  // Focus stays on the row that opened it, as in a Mac menu: → moves into the submenu.
  test(`opened by a ${way}, → then highlights its first row`, async ({ page }) => {
    await open(page);
    if (way === "hover") await trigger(page).hover();
    else await trigger(page).click();
    await atRest(sub(page));
    await expect(highlighted(page)).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await expect(highlighted(page)).toHaveText("Typography");
  });
}
