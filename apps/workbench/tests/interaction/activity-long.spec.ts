import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

declare global {
  interface Window {
    __longActivity?: ((n: number, session: "newest" | "new") => void) | undefined;
  }
}

// The Activity page with 5,000 changes (Settings/Activity › Long): what is drawn, and what stays
// where it is while an agent goes on working.

const rows = (page: Page) => page.locator(".sq-activity-row");
const scroller = (page: Page) => page.locator(".sq-settings-main");
const row = (page: Page, n: number) => rows(page).filter({ hasText: `Tagged item ${n} with` });
const undoOf = (page: Page, n: number) =>
  page.getByRole("button", { name: `Undo: Tagged item ${n} with wayfinding` });
const more = (page: Page, n: number, session: "newest" | "new") =>
  page.evaluate(([n, session]) => window.__longActivity?.(n, session), [n, session] as const);
/** Scrolls there, as far as the next frames have drawn it. */
const scrollTo = (page: Page, top: number) =>
  scroller(page).evaluate(async (el, top) => {
    el.scrollTop = top;
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
  }, top);
/** The number of the first change below `y` in the window. */
const seenBelow = (page: Page, y: number) =>
  rows(page).evaluateAll((all, y) => {
    const seen = all.find(
      (el) => el.getBoundingClientRect().top > y && el.textContent?.includes("Tagged"),
    );
    return Number(/item (\d+)/.exec(seen?.textContent ?? "")?.[1]);
  }, y);
const topOf = async (page: Page, n: number) =>
  Math.round((await row(page, n).boundingBox())?.y ?? -1);

test("only what is in view is drawn, in a list as high as all of it", async ({ page }) => {
  await openStory(page, "settings-activity--long");
  await expect(row(page, 4999)).toBeInViewport();
  expect(await rows(page).count()).toBeLessThan(80);
  const high = () => scroller(page).evaluate((el) => el.scrollHeight);
  const all = await high();
  expect(all).toBeGreaterThan(5000 * 48);
  for (const part of [0.2, 0.5, 0.9]) {
    await scrollTo(page, all * part);
    expect(await rows(page).count()).toBeLessThan(80);
    expect(await high()).toBe(all);
  }
  await scrollTo(page, all);
  await expect(row(page, 0)).toBeInViewport();
  // A screen reader hears where each stands.
  await expect(row(page, 5)).toHaveAttribute("aria-posinset", "5");
  await expect(row(page, 5)).toHaveAttribute("aria-setsize", "9");
});

test("what is looked at stays where it is while an agent works", async ({ page }) => {
  await openStory(page, "settings-activity--long");
  // At the top, what is new comes in under the eye.
  await more(page, 1, "newest");
  await expect(row(page, 5000)).toBeInViewport();
  expect(await scroller(page).evaluate((el) => el.scrollTop)).toBe(0);
  for (const top of [30, 5000, 100_000]) {
    await scrollTo(page, top);
    const n = await seenBelow(page, 100);
    const at = await topOf(page, n);
    await more(page, 1, "newest");
    await more(page, 30, "new");
    await more(page, 200, "newest");
    expect(await topOf(page, n)).toBe(at);
    await expect(row(page, n)).toBeInViewport();
  }
});

test("the focus stays on its Undo, in view or not, and Tab goes on from there", async ({
  page,
  browserName,
}) => {
  const tab = tabKey(browserName);
  await openStory(page, "settings-activity--long");
  await undoOf(page, 4995).focus();
  const at = await topOf(page, 4995);
  await more(page, 3, "newest");
  await more(page, 2, "new");
  await expect(undoOf(page, 4995)).toBeFocused();
  expect(await topOf(page, 4995)).toBe(at);
  await scrollTo(page, 60_000);
  await expect(undoOf(page, 4995)).toBeFocused();
  await more(page, 60, "new");
  await expect(undoOf(page, 4995)).toBeFocused();
  await page.keyboard.press(tab);
  await expect(undoOf(page, 4994)).toBeFocused();
  await expect(row(page, 4994)).toBeInViewport();
});

test("Tab finds the next Undo beyond any number of reads", async ({ page, browserName }) => {
  const tab = tabKey(browserName);
  await openStory(page, "settings-activity--long");
  // The session's five newest changes, then sixty reads, then changes again.
  const [before, after] = [4595, 4534];
  await scrollTo(page, 400 * 48);
  await undoOf(page, before).focus();
  await page.keyboard.press(tab);
  await expect(undoOf(page, after)).toBeFocused();
  await expect(row(page, after)).toBeInViewport();
  await page.keyboard.press(`Shift+${tab}`);
  await expect(undoOf(page, before)).toBeFocused();
  await expect(row(page, before)).toBeInViewport();
});

test("an undo far down keeps the place, and the row has the focus", async ({
  page,
  browserName,
}) => {
  await openStory(page, "settings-activity--long");
  await scrollTo(page, 100_000);
  const n = await seenBelow(page, 200);
  const at = await topOf(page, n);
  await undoOf(page, n).focus();
  await page.keyboard.press("Enter");
  await expect(row(page, n)).toContainText("Undone by you");
  await expect(row(page, n)).toBeFocused();
  expect(await topOf(page, n)).toBe(at);
  await page.keyboard.press(tabKey(browserName));
  await expect(undoOf(page, n - 1)).toBeFocused();
});
