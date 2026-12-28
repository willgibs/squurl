// A search with conditions (round 11, board 3, A): typed forms, chips and recent searches.
import { expect as baseExpect, type Page, test } from "@playwright/test";
import { narrowUntil } from "../helpers/folds.ts";
import { openStory } from "../helpers/story.ts";

const expect = baseExpect.configure({ timeout: 60_000 });

const field = (page: Page) => page.getByRole("combobox", { name: /^Search / });
const input = (page: Page) => page.locator(".sq-shell-search .sq-search-input");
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
  await page.setViewportSize({ width: 1500, height: 800 });
  await open(page, "chips");
  // Narrow enough that the last chip waits in "+1".
  const more = page.locator(".sq-shell-search-chip-more");
  await narrowUntil(
    page,
    async () => (await more.count()) > 0 && (await more.textContent()) === "+1",
  );
  await expect(chips(page)).toHaveCount(3);
  await toStart(page);
  await input(page).press("ArrowLeft");
  // The last chip waits in "+1" (the words keep 96 px): the arrow reaches it there.
  expect(await focused(page)).toBe("Also: Last 30 days");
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
  // From the last chip backwards: the first chips stay, the last n wait behind "+N".
  const waiting = await allChips(page).evaluateAll((els) =>
    els.map(
      (e) =>
        e.hasAttribute("data-collapsed") || e.classList.contains("sq-shell-search-chip-collapsed"),
    ),
  );
  expect(waiting).toEqual(waiting.map((_, i) => i >= waiting.length - n));
  await more.hover();
  await expect(page.locator(".sq-tooltip").filter({ hasText: /^Also: .+/ })).toBeVisible();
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

test("Escape keeps a typed form as words, and words are what the core searches", async ({
  page,
}) => {
  await open(page, "empty-first-time");
  const before = await total(page);
  await input(page).fill("tag:ser");
  await expect(option(page, /serif/)).toBeVisible();
  // Guard: the form is not sent while it is written; only its absence can be checked.
  await page.waitForTimeout(400);
  expect(await total(page)).toBe(before);
  await input(page).press("Escape");
  await expect(input(page)).toHaveValue("tag:ser");
  await expect.poll(() => total(page)).toBeLessThan(before);
});

test("a condition button acts once on a double click", async ({ page }) => {
  await open(page, "empty-first-time");
  await input(page).click();
  await page
    .locator(".sq-shell-suggest")
    .getByRole("option", { name: "Tag", exact: true })
    .dblclick();
  await expect(input(page)).toHaveValue("tag:");
  await expect(allChips(page)).toHaveCount(0);
  await option(page, /serif/).first().dblclick();
  await expect(allChips(page)).toHaveCount(1);
});

/** Where the toolbar's parts end, and how much the typed words keep, once a frame has passed. */
const toolbar = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const box = (sel: string) => {
      const b = document.querySelector(sel)?.getBoundingClientRect();
      return b ? { left: b.left, right: b.right, width: b.width } : null;
    };
    return {
      start: box(".sq-toolbar > :first-child"),
      search: box(".sq-toolbar .sq-search"),
      words: box(".sq-toolbar .sq-search input"),
      capsule: box(".sq-agent-capsule:not([data-folded])"),
      actions: box(".sq-toolbar .sq-toolbar-actions"),
    };
  });

test("with chips nothing in the toolbar ends further right, beside the agent capsule too", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const folded = page.locator(".sq-toolbar .sq-shell-search-button");
  for (const story of ["live", "working"]) {
    for (const least of [951, 1021, 1280]) {
      let w = least;
      await page.setViewportSize({ width: w, height: 800 });
      await openStory(page, `app-agents-at-work--${story}`);
      let was = await toolbar(page);
      // 951 is the narrowest with a field in the Mac's font. In a wider one the search is a button
      // there still, and the narrowest with a field is a little further on.
      while ((await folded.count()) > 0 && w < 1280) {
        w += 10;
        await page.setViewportSize({ width: w, height: 800 });
        was = await toolbar(page);
      }
      const where = `${story} at ${w}px`;
      for (const form of ["untagged", "added:", "kind:"]) {
        await input(page).fill(form);
        await expect(page.locator(".sq-shell-suggest")).toHaveCount(1);
        await input(page).press("Enter");
      }
      await input(page).fill("grid");
      await input(page).evaluate((el) => el.blur());
      await expect(allChips(page)).toHaveCount(3);
      const at = await toolbar(page);
      if (!was.start || !was.actions || !at.start || !at.search || !at.words || !at.actions)
        throw new Error(`No toolbar: ${where}`);
      expect(at.start.right, where).toBeLessThanOrEqual(was.start.right + 0.01);
      expect(at.actions.right, where).toBeLessThanOrEqual(was.actions.right + 0.01);
      expect(at.search.left, where).toBeGreaterThanOrEqual(at.start.right);
      expect(at.search.right, where).toBeLessThanOrEqual((at.capsule ?? at.actions).left + 0.01);
      expect(at.search.width, where).toBeGreaterThanOrEqual(200 - 0.01);
      // The words keep 96 px, except where the search is about its least width and every chip is behind
      // "+N" already: that, the sign and the cross take up to 120 px, and nothing more can step aside.
      const allWaiting = (await chips(page).count()) === 0;
      const words = allWaiting ? Math.min(96, at.search.width - 120) : 96;
      expect(at.words.width, where).toBeGreaterThanOrEqual(words - 0.5);
    }
  }
});

test("a click beside the chips goes to the field and takes none away", async ({ page }) => {
  await open(page, "chips");
  const before = await allChips(page).allTextContents();
  expect(before.length).toBeGreaterThan(2);
  await page.locator(".sq-shell-search .sq-search-icon").click();
  await expect(input(page)).toBeFocused();
  expect(await allChips(page).allTextContents()).toEqual(before);

  // The palette has the same chips in its own field.
  await page.keyboard.press("Meta+k");
  const palette = page.locator(".sq-palette-field");
  const inside = palette.getByRole("button", { name: /Remove/ });
  await expect(inside.first()).toBeVisible();
  const count = await inside.count();
  await palette.locator(".sq-palette-search-icon").click();
  await expect(palette.locator("input")).toBeFocused();
  await expect(inside).toHaveCount(count);
});

test("a chip that opens something has its own name, and not the whole field's", async ({
  page,
}) => {
  await openStory(page, "app-search-dates--chip-same-month");
  const chip = page.locator(".sq-shell-search .sq-shell-search-chip-open");
  await expect(chip).toHaveAccessibleName("Mar 9 – 27");
  await page.keyboard.press("Escape");
  await page.locator(".sq-shell-search .sq-search-icon").click();
  await expect(input(page)).toBeFocused();
  await expect(page.locator(".sq-shell-dates-body")).toHaveCount(0);
});
