import { expect, type Page, test } from "@playwright/test";
import { tabStaysInside } from "../helpers/focus.ts";
import { openStory } from "../helpers/story.ts";

// One app connected twice (board R13-2 A) in the whole app on the mock core (App/Settings in app ›
// Twins): Claude Code paired twice, ten days apart, beside Claude Desktop.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const paired = (page: Page) => settings(page).getByRole("region", { name: "Paired apps" });
const LINE = "Two apps are named Claude Code. Rename one from its menu to tell them apart.";

async function open(page: Page): Promise<void> {
  await openStory(page, "app-settings-in-app--twins");
  await page.keyboard.press("ControlOrMeta+,");
  await expect(settings(page)).toBeVisible();
}

test("twins show their pairing dates, a line under the rows, and Rename… first in their menus", async ({
  page,
}) => {
  await open(page);
  const rows = paired(page).getByRole("listitem");
  await expect(rows).toHaveCount(3);
  const subs = rows.locator(".sq-agents-sub");
  await expect(subs.nth(0)).toHaveText(/^Read · (last used .+|not used yet)$/);
  const twin = /^Read · paired [A-Z][a-z]{2} \d{1,2} · (used .+|not used yet)$/;
  await expect(subs.nth(1)).toHaveText(twin);
  await expect(subs.nth(2)).toHaveText(twin);
  expect(await subs.nth(1).textContent()).not.toBe(await subs.nth(2).textContent());
  await expect(paired(page).getByText(LINE)).toBeVisible();
  // Claude Desktop's menu is as built; a twin's offers Rename… first, then a separator.
  await rows.nth(0).getByRole("button", { name: "More for Claude Desktop" }).click();
  await expect(page.getByRole("menuitem").first()).toHaveText("Pause Claude Desktop");
  await page.keyboard.press("Escape");
  await rows.nth(2).getByRole("button", { name: "More for Claude Code" }).click();
  const items = page.getByRole("menuitem");
  await expect(items).toHaveText(["Rename…", "Pause Claude Code", "Revoke Claude Code"]);
  await expect(page.getByRole("menu").getByRole("separator")).toHaveCount(2);
});

test("Rename sends once, the name changes once the core confirms, and the line goes", async ({
  page,
}) => {
  await open(page);
  const rows = paired(page).getByRole("listitem");
  const more = rows.nth(2).getByRole("button", { name: "More for Claude Code", exact: true });
  await more.click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename this Claude Code" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(
    "The new name shows on this page, in the activity list and while the app works. The app is not told.",
  );
  await expect(dialog.getByText(/^Paired [A-Z][a-z]{2} \d{1,2} · Read$/)).toBeVisible();
  const field = dialog.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Claude Code");
  // Empty after trimming: Rename is off.
  await field.fill("   ");
  await expect(dialog.getByRole("button", { name: "Rename" })).toBeDisabled();
  // Cancel changes nothing and gives focus back to the row's menu button.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(await page.evaluate(() => window.__settingsMock?.sent("clients.update"))).toBe(0);
  // Renamed: one call, held until the core answers; the list keeps the old name until then.
  await more.click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await page.evaluate(() => window.__settingsMock?.hold("clients.update"));
  await field.fill("  Claude Code (garden site) ");
  await dialog.getByRole("button", { name: "Rename" }).dblclick();
  await expect(dialog).toHaveCount(0);
  await expect(paired(page).getByText(LINE)).toBeVisible();
  // While it is on its way the row's other changes wait, as for any change on its way.
  await more.click();
  await expect(page.getByRole("menuitem", { name: "Pause Claude Code" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Revoke Claude Code" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__settingsMock?.release("clients.update"));
  await expect(rows.nth(2)).toContainText("Claude Code (garden site)");
  expect(await page.evaluate(() => window.__settingsMock?.sent("clients.update"))).toBe(1);
  const list = await page.evaluate(() => window.__settingsMock?.list());
  expect(list?.clients.map((c) => c.name)).toContain("Claude Code (garden site)");
  await expect(paired(page).getByText(LINE)).toHaveCount(0);
  await expect(rows.locator(".sq-agents-sub").nth(1)).toHaveText(
    /^Read · (last used .+|not used yet)$/,
  );
  await expect(more).toHaveCount(0);
  await expect(
    rows.nth(2).getByRole("button", { name: "More for Claude Code (garden site)" }),
  ).toBeFocused();
});

test("a refused rename keeps the name and leaves the page's notice", async ({ page }) => {
  await open(page);
  const rows = paired(page).getByRole("listitem");
  await rows.nth(1).getByRole("button", { name: "More for Claude Code" }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename this Claude Code" });
  await page.evaluate(() => window.__settingsMock?.fail("clients.update", true));
  await dialog.getByRole("textbox", { name: "Name" }).fill("Mine");
  await dialog.getByRole("textbox", { name: "Name" }).press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(settings(page).getByRole("alert")).toContainText("Could not rename Claude Code.");
  await expect(rows.nth(1)).toContainText("Claude Code");
  await expect(rows.nth(1)).not.toContainText("Mine");
  await expect(paired(page).getByText(LINE)).toBeVisible();
});

test("Rename… from the keyboard: Tab stays inside, Escape gives focus back, a held Return sends once", async ({
  page,
}) => {
  await open(page);
  const rows = paired(page).getByRole("listitem");
  const more = rows.nth(1).getByRole("button", { name: "More for Claude Code", exact: true });
  await more.focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Rename…" });
  await expect(item).toBeVisible();
  await item.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Rename this Claude Code" });
  const field = dialog.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await tabStaysInside(page, dialog);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(await page.evaluate(() => window.__settingsMock?.sent("clients.update"))).toBe(0);
  // Opened again, a held Return in the field renames once.
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: "Rename…" }).focus();
  await page.keyboard.press("Enter");
  await field.fill("Claude Code at work");
  for (let i = 0; i < 5; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(rows.filter({ hasText: "Claude Code at work" })).toHaveCount(1);
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__settingsMock?.sent("clients.update"))).toBe(1);
});
