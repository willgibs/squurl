import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// When the selection's bar stands (packages/app/src/shell/useBarStands.ts): a single click may be
// the first of two, which open a picture, and then nobody asked for the bar.

const LIBRARY = "app-shell--playground";
const card = (page: Page, i: number) => page.locator(`.sq-grid-card[data-idx='${i}']`);
const stands = (page: Page) => page.locator(".sq-shell-selection[data-open]");
const bar = (page: Page) => page.getByRole("toolbar", { name: "Selection" });
const opened = (page: Page) => page.locator(".sq-focus-stage, .sq-focus-page").first();

/** Notes each time the bar stands, by the page's clock, and the last press of the pointer. */
async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = { stood: [] as number[], pressed: 0 };
    (window as unknown as { __bar: typeof seen }).__bar = seen;
    addEventListener("pointerup", () => (seen.pressed = performance.now()), true);
    const el = document.querySelector(".sq-shell-selection");
    if (!el) throw new Error("no bar");
    new MutationObserver(() => {
      if (el.hasAttribute("data-open")) seen.stood.push(performance.now());
    }).observe(el, { attributes: true, attributeFilter: ["data-open"] });
  });
}
const seen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __bar: { stood: number[]; pressed: number } }).__bar);

test.beforeEach(async ({ page }) => {
  await openStory(page, LIBRARY);
  await expect(page.locator(".sq-shell-selection")).toBeAttached();
  await watch(page);
});

test("a single click has the bar a moment later; a second choice and the keyboard at once", async ({
  page,
}) => {
  await card(page, 1).click();
  await expect(card(page, 1)).toHaveAttribute("aria-selected", "true");
  await expect(stands(page)).toBeAttached();
  const first = await seen(page);
  expect((first.stood[0] ?? 0) - first.pressed).toBeGreaterThanOrEqual(245);

  // Another card, while it stands: it stays.
  await card(page, 2).click();
  await expect(card(page, 2)).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(400);
  expect((await seen(page)).stood).toHaveLength(1);

  await page.keyboard.press("Escape");
  await expect(stands(page)).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  // In the very frame of the key, not after a wait.
  await expect(stands(page)).toBeAttached({ timeout: 200 });

  await page.keyboard.press("Escape");
  await expect(stands(page)).toHaveCount(0);
  await card(page, 1).click({ modifiers: ["ControlOrMeta"] });
  await expect(stands(page)).toBeAttached({ timeout: 200 });
});

test("two clicks open a picture without the bar, and closed its ring stands alone", async ({
  page,
}) => {
  await card(page, 1).dblclick();
  await expect(opened(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opened(page)).toHaveCount(0);
  await expect(card(page, 1)).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(400);
  expect((await seen(page)).stood).toHaveLength(0);
  await expect(stands(page)).toHaveCount(0);

  // The same one, chosen again.
  await card(page, 1).click();
  await expect(stands(page)).toBeAttached();
  await expect(bar(page).getByText("1 selected")).toBeVisible();

  // Opened and closed by the keys, it is alone again; the next choice has the bar at once.
  await page.keyboard.press("Enter");
  await expect(opened(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opened(page)).toHaveCount(0);
  await expect(stands(page)).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(stands(page)).toBeAttached({ timeout: 200 });
});

test("several that are selected keep their bar after a look at one of them", async ({ page }) => {
  await card(page, 1).click();
  await card(page, 2).click({ modifiers: ["ControlOrMeta"] });
  await expect(bar(page).getByText("2 selected")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(opened(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opened(page)).toHaveCount(0);
  await expect(bar(page).getByText("2 selected")).toBeVisible();
});

test("a toast stands over the bar only while there is one", async ({ page }) => {
  const viewport = page.locator(".sq-toast-viewport");
  await card(page, 1).dblclick();
  await expect(opened(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opened(page)).toHaveCount(0);
  await expect(viewport).not.toHaveAttribute("data-above-selection-bar");
  await card(page, 1).click();
  await expect(viewport).toHaveAttribute("data-above-selection-bar", "");
});

test("Hide is in the card's menu and the palette, not in the bar", async ({ page }) => {
  await card(page, 1).click();
  await expect(bar(page).getByRole("button", { name: "Move to Trash" })).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "Hide" })).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("hide");
  await page.getByRole("option", { name: "Hide", exact: true }).click();
  await expect(page.getByText("Hid 1 item")).toBeVisible();
  // Where they are, the bar has the way back with it.
  await page.getByRole("link", { name: "Hidden", exact: true }).click();
  await card(page, 0).click();
  await expect(bar(page).getByRole("button", { name: "Unhide" })).toBeVisible();
});
