import { expect, type Page, test } from "@playwright/test";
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
  await page.getByRole("searchbox", { name: "Search this view" }).fill("zzzz");
  await expect(page.getByText("No results", { exact: false }).first()).toBeVisible();
  await expect(ways(page)).toHaveCount(0);
  await openStory(page, "app-first-launch--empty");
  await expect(ways(page)).toHaveCount(0);
});
