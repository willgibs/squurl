import { expect, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What Settings > General says is kept, and for how long (system.settings): the Trash and agents'
// activity, each for 30 days, under Backups and history.

test("General says the Trash and agent activity are kept for 30 days", async ({ page }) => {
  await openStory(page, "app-settings-in-app--from-general");
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "General", level: 1 })).toBeVisible();
  await expect(
    settings.getByRole("heading", { name: "Backups and history", level: 2 }),
  ).toBeVisible();
  const detailOf = (title: string) =>
    settings
      .locator(".sq-settings-row")
      .filter({ has: page.getByText(title, { exact: true }) })
      .locator(".sq-settings-row-detail");
  await expect(detailOf("Items in the Trash")).toHaveText(
    "Deleted 30 days after they were moved there.",
  );
  await expect(detailOf("Agent activity")).toHaveText(
    "Kept for 30 days on the Agents and Activity pages, for review and undo.",
  );
});
