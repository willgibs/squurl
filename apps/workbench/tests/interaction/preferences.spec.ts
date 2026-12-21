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

/** The size the View menu shows as chosen. */
async function chosenSize(page: Page): Promise<string> {
  await page.getByRole("button", { name: "View", exact: true }).click();
  const chosen = page
    .getByRole("group", { name: "Card size" })
    .getByRole("menuitemradio", { checked: true });
  await expect(chosen).toHaveCount(1);
  const name = (await chosen.textContent())?.trim() ?? "";
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  return name;
}

async function choose(page: Page, size: string): Promise<void> {
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitemradio", { name: size }).click();
  await expect(page.getByRole("menu")).toBeHidden();
}

/** Mounts the app again on the same host, and waits until it has settled. */
async function remount(page: Page): Promise<void> {
  const old = await page.locator(".sq-grid").first().elementHandle();
  await page.evaluate(() => window.__remountShell?.());
  await page.waitForFunction((el) => !el?.isConnected, old);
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

test("the command palette's card-size commands set the size, and the last choice is the one kept", async ({
  page,
}) => {
  await openStory(page, STORY);
  const medium = await columns(page);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  await expect(palette).toBeVisible();
  await page.keyboard.type("card size: large");
  await expect(palette.getByRole("option", { name: "Card size: Large" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect.poll(() => columns(page)).toBeLessThan(medium);
  expect(await stored(page)).toBe('"large"');
  await choose(page, "Small");
  await choose(page, "Medium");
  expect(await stored(page)).toBe('"medium"');
  await remount(page);
  expect(await chosenSize(page)).toBe("Medium");
});

/** Shows another story in the same page, as Storybook does when one is picked in its sidebar. */
async function showStory(page: Page, id: string): Promise<void> {
  await page.evaluate((storyId) => {
    const w = window as {
      __STORYBOOK_ADDONS_CHANNEL__?: { emit(e: string, p: unknown): void };
      __shownBefore?: unknown;
    };
    w.__shownBefore = window.__shellMock;
    w.__STORYBOOK_ADDONS_CHANNEL__?.emit("setCurrentStory", { storyId, viewMode: "story" });
  }, id);
  // The story's own mock library replaces the last one's when it mounts.
  await page.waitForFunction(
    () => window.__shellMock !== (window as { __shownBefore?: unknown }).__shownBefore,
  );
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
  await expect(page.locator(".sq-grid [aria-setsize]").first()).toBeVisible();
}

test("a story shown after one that changed the size starts at the default", async ({ page }) => {
  await openStory(page, STORY);
  await choose(page, "Large");
  expect(await stored(page)).toBe('"large"');
  await showStory(page, "app-shell--populated");
  expect(await chosenSize(page)).toBe("Medium");
  await showStory(page, STORY);
  expect(await stored(page)).toBeNull();
  expect(await chosenSize(page)).toBe("Medium");
});

test("at the narrowest window each card size has its own columns: Small 3, Medium 2, Large 1 (looks pass, fault 6)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 800 });
  await openStory(page, STORY);
  const grid = page.locator(".sq-grid").first();
  for (const [size, columns] of [
    ["Large", "1"],
    ["Medium", "2"],
    ["Small", "3"],
  ] as const) {
    await choose(page, size);
    await expect(grid).toHaveAttribute("data-columns", columns);
  }
});
