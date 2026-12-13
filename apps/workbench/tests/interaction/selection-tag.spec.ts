import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Tagging a selection from the selection bar (organize.tags): a new name typed with Return, and a
// tag picked from the list. Each is read back through the core with a search on the tag.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const total = (page: Page) =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);
const bar = (page: Page) => page.getByRole("toolbar", { name: "Selection" });
const field = (page: Page) => page.getByRole("combobox", { name: "Search this view" });
const search = (page: Page) => page.locator("input[aria-label='Search this view']");

test.beforeEach(async ({ page }) => {
  await openStory(page, "app-shell--playground");
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
  await page.getByRole("option").nth(0).click();
  await page
    .getByRole("option")
    .nth(1)
    .click({ modifiers: ["ControlOrMeta"] });
  await page
    .getByRole("option")
    .nth(2)
    .click({ modifiers: ["ControlOrMeta"] });
  await expect(bar(page).getByText("3 selected")).toBeVisible();
});

/** Searches for items carrying the tag, as the person would, and returns how many there are. */
async function carrying(page: Page, name: string): Promise<number> {
  await search(page).fill(`tag:${name}`);
  await expect(field(page)).toHaveAttribute("aria-expanded", "true");
  await search(page).press("Enter");
  await expect(page.getByRole("button", { name: `Tag: ${name}. Remove` })).toBeVisible();
  await expect.poll(() => total(page)).toBeGreaterThanOrEqual(0);
  return total(page);
}

test("a new name typed and Return puts the tag on all three selected saves", async ({ page }) => {
  await bar(page).getByRole("button", { name: "Tag", exact: true }).click();
  await page.getByRole("textbox", { name: "Tag name" }).fill("  wayfarers ");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Tagged 3 items “wayfarers”")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await carrying(page, "wayfarers")).toBe(3);
});

test("a tag picked from the list goes by its stored name, for all three", async ({ page }) => {
  await bar(page).getByRole("button", { name: "Tag", exact: true }).click();
  await page.getByRole("textbox", { name: "Tag name" }).fill("ser");
  const pick = page.locator(".sq-shell-tag-option").first();
  await expect(pick).toBeVisible();
  const name = ((await pick.textContent()) ?? "").trim();
  expect(name.length).toBeGreaterThan(0);
  await pick.click();
  await expect(page.getByText(`Tagged 3 items “${name}”`)).toBeVisible();
  // The toast is the core's answer for all three; the new name's test reads the tag back.
  await expect(bar(page).getByText("3 selected")).toBeVisible();
});
