import { expect, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// What Settings > General says is kept, and for how long (system.settings): the Trash and agents'
// activity, each for 30 days.

test("General says the Trash and agent activity are kept for 30 days", async ({ page }) => {
  await openStory(page, "app-settings-in-app--from-general");
  await page.keyboard.press("ControlOrMeta+,");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "General", level: 1 })).toBeVisible();
  const valueIn = (title: string) =>
    settings
      .locator(".sq-settings-row")
      .filter({ has: page.getByText(title, { exact: true }) })
      .locator(".sq-settings-value");
  await expect(valueIn("Delete items in the Trash after")).toHaveText("30 days");
  await expect(valueIn("Keep agent activity for")).toHaveText("30 days");
});
