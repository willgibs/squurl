import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Tagging a selection from the selection bar (organize.tags): a new name typed with Return, and a
// tag picked from the list. Each is read back from the story's mock library (window.__shellMock),
// and the typed one also with a search on the tag, as the person would.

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

/** The mock library's tags: each tag's stored name, and the items that carry it. */
const library = (page: Page) =>
  page.evaluate(() => {
    const t = window.__shellMock?.library.tables;
    const tags = [...(t?.tag.values() ?? [])].map((r) => ({ id: r.id as string, name: r.name }));
    const carriers: Record<string, string[]> = {};
    for (const link of t?.item_tag.values() ?? []) {
      carriers[link.tagId] = [...(carriers[link.tagId] ?? []), link.itemId];
    }
    return { tags, carriers };
  });

/** The ids of the three selected saves (the first three cards). */
const selected = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    return [0, 1, 2].map((i) => String(ctl?.rows.idAt(i)));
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
  const { tags, carriers } = await library(page);
  const made = tags.filter((t) => t.name === "wayfarers");
  expect(made).toHaveLength(1);
  expect([...(carriers[made[0]?.id ?? ""] ?? [])].sort()).toEqual(
    [...(await selected(page))].sort(),
  );
  expect(await carrying(page, "wayfarers")).toBe(3);
});

test("a tag picked from the list goes by its stored name, for all three", async ({ page }) => {
  const before = await library(page);
  await bar(page).getByRole("button", { name: "Tag", exact: true }).click();
  await page.getByRole("textbox", { name: "Tag name" }).fill("ser");
  const pick = page.locator(".sq-shell-tag-option").first();
  await expect(pick).toBeVisible();
  const name = ((await pick.textContent()) ?? "").trim();
  expect(name.length).toBeGreaterThan(0);
  await pick.click();
  await expect(page.getByText(`Tagged 3 items “${name}”`)).toBeVisible();
  // No tag is made: the stored one, by its id and so by its exact stored name, is now on all
  // three selected saves, and no other tag moved.
  const after = await library(page);
  expect(after.tags).toEqual(before.tags);
  const stored = after.tags.filter((t) => t.name.trim() === name);
  expect(stored).toHaveLength(1);
  const carriers = after.carriers[stored[0]?.id ?? ""] ?? [];
  expect(carriers).toEqual(expect.arrayContaining(await selected(page)));
});
