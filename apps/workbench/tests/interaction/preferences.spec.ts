import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The card size is a preference: kept by the host, so an app mounted again on the same host (as
// after a restart) shows the size last chosen. The story's host keeps preferences in memory.

// Every step waits on a condition; these limits only bound a hang on a loaded machine.
test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });
// Wide enough that each size gives the grid its own number of columns.
test.use({ viewport: { width: 1280, height: 800 } });

const STORY = "app-shell--playground";
const KEY = "grid.cardSize";

/** The size the View button's menu shows as chosen. */
async function chosenSize(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Card size" }).click();
  const chosen = page.getByRole("menuitemradio", { checked: true });
  await expect(chosen).toHaveCount(1);
  const name = (await chosen.textContent())?.trim() ?? "";
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  return name;
}

async function choose(page: Page, size: string): Promise<void> {
  await page.getByRole("button", { name: "Card size" }).click();
  await page.getByRole("menuitemradio", { name: size }).click();
  await expect(page.getByRole("menu")).toBeHidden();
}

/** Mounts the app again on the same host, and waits until it has settled. */
async function remount(page: Page): Promise<void> {
  await page.evaluate(() => window.__remountShell?.());
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  await expect(page.locator(".sq-grid [aria-setsize]").first()).toBeVisible();
}

const stored = (page: Page) =>
  page.evaluate((key) => window.__shellMock?.preferences.initial[key] ?? null, KEY);
const columns = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.opts.columns ?? -1);

test("a chosen card size is kept when the app is mounted again on the same host", async ({
  page,
}) => {
  await openStory(page, STORY);
  expect(await chosenSize(page)).toBe("Medium");
  expect(await stored(page)).toBeNull();
  const medium = await columns(page);
  await choose(page, "Large");
  expect(await stored(page)).toBe('"large"');
  await expect.poll(() => columns(page)).toBeLessThan(medium);
  const large = await columns(page);
  await remount(page);
  expect(await chosenSize(page)).toBe("Large");
  await expect.poll(() => columns(page)).toBe(large);
});

test("a stored value that is not a size shows the default, and the next choice replaces it", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript((key) => {
    window.__storyPreferences = { [key]: '"huge"' };
  }, KEY);
  await openStory(page, STORY);
  expect(await stored(page)).toBe('"huge"');
  expect(await chosenSize(page)).toBe("Medium");
  const medium = await columns(page);
  await choose(page, "Small");
  await expect.poll(() => columns(page)).toBeGreaterThan(medium);
  expect(await stored(page)).toBe('"small"');
  await remount(page);
  expect(await chosenSize(page)).toBe("Small");
  expect(errors).toEqual([]);
});
