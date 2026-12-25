import { expect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What a screen reader does to the page, which is less than a hand does: its press is a click with
// no pointer before it, and its step on a slider an arrow key that comes from no key. Both are
// sent here as WebKit sends them.

const press = (at: Locator) => at.evaluate((el) => (el as HTMLElement).click());
const step = (at: Locator, key: "ArrowRight" | "ArrowLeft") =>
  at.evaluate((el, key) => {
    for (const type of ["keydown", "keyup"])
      el.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
  }, key);

test("its press chooses a thing on a board, another one with it, and lets go again", async ({
  page,
}) => {
  await openStory(page, "app-boards--open");
  const things = page.locator(".sq-board-host [data-node-id]");
  await expect(things.first()).toBeVisible();
  const chosen = page.locator(".sq-board-host [data-node-id][aria-selected='true']");
  await press(things.nth(0));
  await expect(things.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".sq-board-host > .sq-board")).toBeFocused();
  await press(things.nth(1));
  await expect(chosen).toHaveCount(2);
  await press(things.nth(0));
  await expect(chosen).toHaveCount(1);
  await expect(things.nth(1)).toHaveAttribute("aria-selected", "true");
  // The keys go on from there.
  const was = await things.nth(1).evaluate((el) => (el as HTMLElement).style.transform);
  await page.keyboard.press("Shift+ArrowRight");
  await expect
    .poll(() => things.nth(1).evaluate((el) => (el as HTMLElement).style.transform))
    .not.toBe(was);
});

test("the pointer's own click on a board counts once", async ({ page }) => {
  await openStory(page, "app-boards--open");
  const things = page.locator(".sq-board-host [data-node-id]");
  await things.first().click({ position: { x: 6, y: 6 } });
  await expect(page.locator(".sq-board-host [data-node-id][aria-selected='true']")).toHaveCount(1);
});

test("its press on a picture of the panel over other apps copies it", async ({ page }) => {
  await openStory(page, "app-from-any-app--opened");
  const picture = page.getByRole("option").nth(1);
  await expect(picture).toBeVisible();
  await press(picture);
  await expect
    .poll(() => page.evaluate(() => (window.__anyApp?.asked ?? []).map(([name]) => name)))
    .toContain("copied");
});

test("its step on a video's time moves the video, while a real arrow goes to the next item", async ({
  page,
}) => {
  await openStory(page, "app-focused-view-video--playground");
  const track = page.getByRole("slider", { name: "Time" });
  await expect(track).toBeVisible();
  const name = await page.locator(".sq-morph").getAttribute("aria-label");
  const now = async () => Number(await track.getAttribute("aria-valuenow"));
  await page.locator(".sq-morph video").evaluate((v: HTMLVideoElement) => v.pause());
  const was = await now();
  await track.focus();
  await step(track, "ArrowRight");
  await expect.poll(now).toBeGreaterThan(was);
  await expect(page.locator(".sq-morph")).toHaveAttribute("aria-label", name ?? "");
  // To the item beside it, on the side that has one.
  const count = await page.locator(".sq-focus-count").textContent();
  await page.keyboard.press(count?.startsWith("1 ") ? "ArrowRight" : "ArrowLeft");
  await expect(page.locator(".sq-morph")).not.toHaveAttribute("aria-label", name ?? "");
});

for (const [where, story, stop] of [
  ["a picture", "app-shell--playground", ".sq-grid [aria-posinset='1']"],
  ["a collection", "app-collections--large", "a[data-collection]"],
  ["a board's card", "app-boards--page", "a[data-board]"],
] as const) {
  test(`Control Return opens the menu of ${where}`, async ({ page }: { page: Page }) => {
    await openStory(page, story);
    await page.locator(stop).first().focus();
    await page.keyboard.press("Control+Enter");
    await expect(page.getByRole("menu")).toBeVisible();
  });
}
