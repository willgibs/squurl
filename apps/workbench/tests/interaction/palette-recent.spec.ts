import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The palette before anything is typed: what was opened last, then the commands of the page.

const palette = (page: Page) => page.locator("[data-palette][data-open]");
const recent = (page: Page) =>
  palette(page)
    .getByRole("group", { name: /^Recent/ })
    .getByRole("option");
const names = (page: Page) => recent(page).locator(".sq-palette-title").allTextContents();
const openPalette = async (page: Page) => {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeVisible();
};
const goBack = async (page: Page) => {
  await openPalette(page);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
};
const board = (page: Page, name: string) =>
  page.locator(".sq-board-page").getByText(name, { exact: true }).first();
const kept = (page: Page) =>
  page.evaluate(() =>
    Object.entries(window.__storyPreferencesKept?.initial ?? {}).flatMap(([key, value]) =>
      key.startsWith("palette.recent") ? (JSON.parse(value) as string[]) : [],
    ),
  );
/** The window closed and opened again: the one before has gone before anything is asked of it. */
const again = async (page: Page) => {
  await page.evaluate(() => {
    document.querySelector(".sq-shell")?.setAttribute("data-before", "");
    window.__boards?.again();
  });
  await expect(page.locator(".sq-shell[data-before]")).toHaveCount(0);
};
const rail = (page: Page, name: string) => page.locator(".sq-rail-row", { hasText: name }).first();

test("Command-K and Return go back and forth between two boards", async ({ page }) => {
  await openStory(page, "app-boards--library");
  await rail(page, "Poster wall").click();
  await expect(board(page, "Poster wall")).toBeVisible();
  await openPalette(page);
  // What is on screen is not in the list.
  await expect(recent(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Back" }).first().click();
  await rail(page, "Letterforms").click();
  await expect(board(page, "Letterforms")).toBeVisible();
  for (const name of ["Poster wall", "Letterforms", "Poster wall"]) {
    await goBack(page);
    await expect(board(page, name)).toBeVisible();
  }
});

test("lists collections, boards and items, and is the same after a launch", async ({ page }) => {
  await openStory(page, "app-boards--library");
  await rail(page, "Posters").click();
  await page.locator(".sq-grid-card").first().dblclick();
  await expect(page.locator(".sq-focus-stage")).toBeVisible();
  // Looking on from it keeps the list: the last one stands for them.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await rail(page, "All").click();
  await openPalette(page);
  await expect(recent(page)).toHaveCount(2);
  const before = await names(page);
  expect(before[0]).toBe("Posters");
  await page.keyboard.press("Escape");
  await again(page);
  await expect(page.locator(".sq-grid-card").first()).toBeVisible();
  await openPalette(page);
  await expect.poll(() => names(page)).toEqual(before);
});

test("notes nothing opened from Hidden, and drops what is hidden later", async ({ page }) => {
  await openStory(page, "app-boards--library");
  await page.locator(".sq-grid-card").first().dblclick();
  await expect.poll(() => kept(page)).toHaveLength(1);
  const [id] = await kept(page);
  await page.keyboard.press("Escape");
  await openPalette(page);
  await expect(recent(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.evaluate(
    (item) => window.__boards?.client.call("items.hide", { ids: [item as never] }),
    id,
  );
  await openPalette(page);
  await expect(palette(page).getByRole("option").first()).toHaveText(/Add/);
  await expect(recent(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await rail(page, "Hidden").click();
  await page.locator(".sq-grid-card").first().dblclick();
  await page.keyboard.press("Escape");
  expect(await kept(page)).toEqual([id]);
});

test("is cleared in the palette, and with the recent searches", async ({ page }) => {
  await openStory(page, "app-boards--library");
  await rail(page, "Posters").click();
  await rail(page, "All").click();
  await openPalette(page);
  await palette(page).getByRole("button", { name: "Clear Recent" }).click();
  await expect(recent(page)).toHaveCount(0);
  expect(await kept(page)).toEqual([]);
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");

  await rail(page, "Posters").click();
  await rail(page, "All").click();
  const search = page.getByRole("searchbox", { name: "Search the library" });
  await search.fill("bird");
  await search.press("Enter");
  await search.blur();
  await search.fill("");
  await search.click();
  await page.getByRole("button", { name: "Clear Recent Searches" }).click();
  await expect.poll(() => kept(page)).toEqual([]);
});

test("Return waits for the names of the items", async ({ page }) => {
  await openStory(page, "app-boards--library");
  await page.locator(".sq-grid-card").first().dblclick();
  await expect.poll(() => kept(page)).toHaveLength(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sq-grid-card").first()).toBeFocused();
  // Both keys in one go, before any answer.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.press("Enter");
  await expect(palette(page)).toHaveCount(0);
  await expect(page.locator(".sq-focus-stage")).toBeVisible();
});
