// A search with conditions (round 11, board 3, A): typed forms, chips and recent searches.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 60_000 });

const field = (page: Page) => page.getByRole("combobox", { name: "Search this view" });
const input = (page: Page) => page.locator("input[aria-label='Search this view']");
const option = (page: Page, name: string | RegExp) =>
  page.locator(".sq-shell-suggest").getByRole("option", { name });
const chips = (page: Page) =>
  page.locator(
    ".sq-search > .sq-tag:not([data-collapsed]):not(.sq-shell-search-chip-collapsed):not(.sq-shell-search-chip-more)",
  );
/** Every condition's chip, those waiting in "+N" too. */
const allChips = (page: Page) =>
  page.locator(".sq-search > .sq-shell-search-chip, .sq-search > .sq-shell-kind-chip");
const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller?.total ?? -1);
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");

/** The caret at the very start of the words (Home does not move it on a Mac). */
const toStart = (page: Page) =>
  input(page).evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 0));

async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}
async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-search-chips--${story}`);
  await settle(page);
}

test("typing tag: and Return turns the words into a chip that narrows the grid", async ({
  page,
}) => {
  await open(page, "empty-first-time");
  const before = await total(page);
  await input(page).fill("dusk tag:ser");
  await expect(option(page, /serif/)).toBeVisible();
  await expect(field(page)).toHaveAttribute("aria-expanded", "true");
  await input(page).press("Enter");
  await expect(page.getByRole("button", { name: "Tag: serif. Remove" })).toBeVisible();
  await expect(input(page)).toHaveValue("dusk ");
  await input(page).fill("");
  await expect.poll(() => total(page)).toBeLessThan(before);
});

test("Tab completes the highlighted value and Escape keeps the words", async ({ page }) => {
  await open(page, "empty-first-time");
  await input(page).fill("tag:ser");
  await input(page).press("Tab");
  await expect(input(page)).toHaveValue("tag:serif");
  await expect(input(page)).toBeFocused();
  await input(page).press("Escape");
  await expect(page.locator(".sq-shell-suggest")).toHaveCount(0);
  await expect(input(page)).toHaveValue("tag:serif");
  await expect(chips(page)).toHaveCount(0);
  // A value that matches nothing stays words: no list.
  await input(page).fill("tag:zzzz");
  await expect(page.locator(".sq-shell-suggest")).toHaveCount(0);
});

test("a recent search restores its words and chips", async ({ page }) => {
  await open(page, "empty-first-time");
  await input(page).fill("added:tod");
  await input(page).press("Enter");
  await input(page).fill("grid");
  await input(page).press("Enter");
  await page.locator(".sq-search-clear").click();
  await expect(chips(page)).toHaveCount(0);
  await input(page).click();
  const recent = option(page, /grid/);
  await expect(recent).toBeVisible();
  await recent.click();
  await expect(input(page)).toHaveValue("grid");
  await expect(page.getByRole("button", { name: "Added: Today. Remove" })).toBeVisible();
});

test("removing the collection chip widens the same words to the library", async ({ page }) => {
  await open(page, "in-collection");
  const remove = page.getByRole("button", { name: /^In .+\. Remove$/ });
  await expect(remove).toBeVisible();
  const before = await total(page);
  await remove.click();
  await expect(page.locator("a[aria-current='page']", { hasText: "All" })).toBeVisible();
  await expect(input(page)).toHaveValue("grid");
  await expect.poll(() => total(page)).toBeGreaterThanOrEqual(before);
});

test("Backspace and the arrow keys move through the chips", async ({ page }) => {
  await open(page, "chips");
  await expect(chips(page)).toHaveCount(3);
  await toStart(page);
  await input(page).press("ArrowLeft");
  // The last chip waits in "+1" (the words keep 96 px): the arrow reaches it there.
  expect(await focused(page)).toBe("1 more: Last 30 days");
  await page.keyboard.press("ArrowLeft");
  expect(await focused(page)).toBe("Remove Images");
  await page.keyboard.press("Backspace");
  await expect(page.locator(".sq-shell-kind-chip")).toHaveCount(0);
  await expect.poll(() => focused(page)).toMatch(/^Collection: .+\. Remove$/);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(input(page)).toBeFocused();
  await toStart(page);
  await input(page).press("Backspace");
  await expect(chips(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^Added:/ })).toHaveCount(0);
  await expect(input(page)).toHaveValue("grid");
});

test('chips that do not fit go into "+N", whose menu removes them', async ({ page }) => {
  await open(page, "long-and-many");
  const more = page.locator(".sq-shell-search-chip-more");
  await expect(more).toBeVisible();
  const n = Number((await more.textContent())?.replace("+", ""));
  expect(n).toBeGreaterThan(0);
  await more.click();
  const items = page.getByRole("menuitem");
  await expect(items).toHaveCount(n);
  await items.first().click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(input(page)).toBeFocused();
  const after = await more.count();
  if (after > 0) expect(Number((await more.textContent())?.replace("+", ""))).toBeLessThan(n);
});

test("a chip's remove control acts once", async ({ page }) => {
  await open(page, "chips");
  await expect(allChips(page)).toHaveCount(4);
  await page.getByRole("button", { name: "Tag: poster. Remove" }).dblclick();
  await expect(allChips(page)).toHaveCount(3);
  await expect(input(page)).toBeFocused();
});
