import { expect, type Page, test } from "@playwright/test";
import { tabKey } from "../helpers/keys.ts";
import { openStory } from "../helpers/story.ts";

// The ways in at the foot of a library that holds next to nothing: where they stand, and that they
// are gone for good once there are a dozen items or the person closes them.

const ways = (page: Page) => page.getByRole("region", { name: "More ways to add" });
const add = (page: Page, count: number) =>
  page.evaluate(async (n) => {
    const client = window.__firstDays?.client;
    if (!client) throw new Error("no story library");
    const inputs = Array.from({ length: n }, (_, i) => ({ kind: "note" as const, text: `${i}` }));
    await client.call("items.add", { inputs });
  }, count);
/** The window closed and opened again: the one before has gone before anything is asked of it. */
const again = async (page: Page) => {
  await page.evaluate(() => {
    document.querySelector(".sq-shell")?.setAttribute("data-before", "");
    window.__firstDays?.again();
  });
  await expect(page.locator(".sq-shell[data-before]")).toHaveCount(0);
};

test("stand under the last card and at the window's foot, and lead to Settings", async ({
  page,
}) => {
  await openStory(page, "app-first-days--one");
  await expect(ways(page)).toBeVisible();
  const box = await ways(page).boundingBox();
  const height = page.viewportSize()?.height ?? 0;
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
  expect(box?.y ?? 0).toBeGreaterThan(height / 2);
  await ways(page).getByRole("button", { name: "Save from your browser" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Browser", level: 1 })).toBeFocused();
  await page.keyboard.press("Escape");
  await ways(page).getByRole("button", { name: "Watch a folder" }).click();
  await expect(settings.getByRole("heading", { name: "Capture", level: 1 })).toBeFocused();
});

test("are never over a picture, however many there are", async ({ page }) => {
  await openStory(page, "app-first-days--eleven");
  await ways(page).scrollIntoViewIfNeeded();
  const top = (await ways(page).boundingBox())?.y ?? 0;
  for (const card of await page.locator(".sq-grid-card").all()) {
    const box = await card.boundingBox();
    if (box) expect(box.y + box.height).toBeLessThan(top);
  }
  await expect(ways(page).getByRole("button", { name: "Close" })).toBeInViewport();
});

test("step aside for the selection bar, and no card moves for it", async ({
  page,
  browserName,
}) => {
  await openStory(page, "app-first-days--eleven");
  await ways(page).scrollIntoViewIfNeeded();
  const card = page.locator(".sq-grid-card").last();
  await card.scrollIntoViewIfNeeded();
  // Another one than the card pressed, which lifts under the pointer.
  const other = page.locator(".sq-grid-card").nth(-2);
  const at = await other.boundingBox();
  await card.click();
  await expect(page.locator(".sq-shell-selection[data-open]")).toBeAttached();
  await expect(ways(page)).toHaveCount(0);
  await expect(page.locator(".sq-first-days")).toHaveCSS("visibility", "hidden");
  expect(await other.boundingBox()).toEqual(at);
  await page.getByRole("button", { name: "Clear Selection" }).click();
  await expect(ways(page)).toBeVisible();
  expect(await other.boundingBox()).toEqual(at);
  // Not only out of sight: a screen reader and Tab pass them by too. (Tab scrolls to what it
  // reaches, so where the card stands is asked before.)
  await card.click();
  await expect(ways(page)).toHaveCount(0);
  const inWays = () => page.evaluate(() => !!document.activeElement?.closest(".sq-first-days"));
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(tabKey(browserName));
    expect(await inWays()).toBe(false);
  }
});

test("go once and come back once while a frame is drawn over the cards", async ({ page }) => {
  await openStory(page, "app-first-days--one");
  await expect(ways(page)).toBeVisible();
  const card = await page.locator(".sq-grid-card").first().boundingBox();
  if (!card) throw new Error("no card");
  await page.evaluate(() => {
    const el = document.querySelector(".sq-first-days") as HTMLElement;
    const seen: string[] = [];
    Object.assign(window, { __waysSeen: seen });
    const look = () => {
      const now = getComputedStyle(el).visibility;
      if (seen.at(-1) !== now) seen.push(now);
      requestAnimationFrame(look);
    };
    look();
  });
  const [x, y] = [card.x + card.width + 200, card.y + card.height + 60];
  await page.mouse.move(x, y);
  await page.mouse.down();
  const count = page.locator(".sq-shell-selection[data-open]");
  const fading = () =>
    page
      .locator(".sq-first-days")
      .evaluate((el) => el.getAnimations().some((a) => a instanceof CSSTransition));
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(card.x + 20, card.y + 20, { steps: 4 });
    await expect(count).toBeAttached();
    // They fade, and are seen until the fade ends: a frame drawn faster than that hides nothing.
    await expect(ways(page)).toHaveCount(0);
    await page.mouse.move(x - 20, y - 20, { steps: 4 });
    await expect(count).toHaveCount(0);
    // None is selected, the frame is still drawn: they have not set out to come back. (A return cut
    // short within one frame is not in what was seen.)
    expect(await fading()).toBe(false);
  }
  await page.mouse.up();
  await expect(ways(page)).toBeVisible();
  const seen = () => page.evaluate(() => (window as { __waysSeen?: string[] }).__waysSeen);
  expect(await seen()).toEqual(["visible", "hidden", "visible"]);
});

test("are gone for good once closed", async ({ page }) => {
  await openStory(page, "app-first-days--one");
  await ways(page).getByRole("button", { name: "Close" }).click();
  await expect(ways(page)).toHaveCount(0);
  // Focus goes to the cards, not to the page's body with the button.
  await expect(page.locator(".sq-shell-grid")).toBeFocused();
  await again(page);
  await expect(page.locator(".sq-grid-card").first()).toBeVisible();
  await expect(ways(page)).toHaveCount(0);
});

test("are gone for good at a dozen, also when many come at once and leave again", async ({
  page,
}) => {
  await openStory(page, "app-first-days--one");
  await expect(ways(page)).toBeVisible();
  await add(page, 40);
  await expect(ways(page)).toHaveCount(0);
  await page.evaluate(async () => {
    const client = window.__firstDays?.client;
    const { rows } = (await client?.call("items.query", { limit: 100 })) ?? { rows: [] };
    await client?.call("items.trash", { ids: rows.slice(1).map(([id]) => id) });
  });
  await expect(page.locator(".sq-grid-card")).toHaveCount(1);
  await expect(ways(page)).toHaveCount(0);
  await again(page);
  await expect(page.locator(".sq-grid-card")).toHaveCount(1);
  await expect(ways(page)).toHaveCount(0);
});

test("stand in All alone: not in the Inbox, a search, or an empty library", async ({ page }) => {
  await openStory(page, "app-first-days--five");
  await expect(ways(page)).toBeVisible();
  await page.getByRole("link", { name: /^Inbox/ }).click();
  await expect(ways(page)).toHaveCount(0);
  await page.getByRole("link", { name: "All", exact: true }).click();
  await expect(ways(page)).toBeVisible();
  await page.getByRole("searchbox", { name: "Search the library" }).fill("zzzz");
  await expect(page.getByText("No results", { exact: false }).first()).toBeVisible();
  await expect(ways(page)).toHaveCount(0);
  await openStory(page, "app-first-launch--empty");
  await expect(ways(page)).toHaveCount(0);
});
