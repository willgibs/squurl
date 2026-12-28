import { expect, type Locator, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// An app's own icon in place of its letter, in Settings and in the panel that asks: only where the
// core says which app it is, and never by what a program calls itself.

const tile = (row: Locator) => row.locator(".sq-app-tile");
/** Whether the picture shows, and how large its shape is beside the tile. */
const shows = (row: Locator) =>
  tile(row).evaluate((el) => {
    const img = el.querySelector("img");
    return img !== null && getComputedStyle(img).visibility === "visible";
  });

test("the agents wear their icons, and a name alone brings none", async ({ page }) => {
  await openStory(page, "app-settings--own-icons");
  const row = (n: number) => page.locator(".sq-agents-app").nth(n);
  await expect.poll(() => shows(row(0))).toBe(true);
  await expect.poll(() => shows(row(1))).toBe(true);
  // It calls itself Cursor as well.
  await expect(row(2)).toContainText("Cursor");
  await expect(tile(row(2)).locator("img")).toHaveCount(0);
  await expect(tile(row(2))).toHaveText("C");
  // A command line keeps its glyph.
  await expect(tile(row(3)).locator("svg")).toBeVisible();
  await expect.poll(() => shows(page.locator(".sq-agents-request"))).toBe(true);
  // The icon's shape is as large as the letter's tile.
  const [icon, letter] = await Promise.all([
    tile(row(0)).locator("img").boundingBox(),
    tile(row(2)).boundingBox(),
  ]);
  expect(((icon?.width ?? 0) * 824) / 1024).toBeCloseTo(letter?.width ?? 0, 0);
});

test("a browser that is not here keeps its letter", async ({ page }) => {
  await openStory(page, "app-settings--browser-icons");
  const rows = page.locator(".sq-browser-row");
  await expect.poll(() => shows(rows.first())).toBe(true);
  const arc = rows.filter({ hasText: "Arc" });
  await expect(tile(arc)).toHaveText("A");
  expect(await shows(arc)).toBe(false);
});

test("the panel that asks wears it too, and without a word from the core its letter", async ({
  page,
}) => {
  await openStory(page, "app-pairing--own-icon");
  const panel = page.getByRole("alertdialog", { name: "Claude Desktop wants to connect" });
  await expect.poll(() => shows(panel)).toBe(true);
  await openStory(page, "app-pairing--request");
  await expect(tile(panel)).toHaveText("C");
  await expect(tile(panel).locator("img")).toHaveCount(0);
});

test("who asks to connect is read whole in a narrow window", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 760 });
  await openStory(page, "app-settings--own-icons");
  const name = page.locator(".sq-agents-request .sq-agents-name");
  await expect(name).toHaveText("VS Code");
  const { cut, inside } = await name.evaluate((el) => {
    const row = el.closest(".sq-agents-request")?.getBoundingClientRect() as DOMRect;
    const own = el.getBoundingClientRect();
    return { cut: getComputedStyle(el).overflow !== "visible", inside: own.right <= row.right };
  });
  expect(cut).toBe(false);
  expect(inside).toBe(true);
});
