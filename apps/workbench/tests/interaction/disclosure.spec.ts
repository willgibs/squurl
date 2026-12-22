import { expect, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Pattern: open one story, drive it like a user (real key and pointer events), assert on
// roles and ARIA state, not on pixels. Runs in WebKit and Chromium.
const STORY = "examples-disclosure--closed";

test.describe("Disclosure", () => {
  test.beforeEach(async ({ page }) => {
    await openStory(page, STORY);
  });

  test("opens and closes from the keyboard", async ({ page }) => {
    const button = page.getByRole("button", { name: "Details" });
    // Safari does not Tab to buttons by default (macOS "Press Tab to highlight each item" is
    // off), so WebKit on a Mac skips them. Focus the control directly, then use real keys.
    await button.focus();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-expanded", "false");

    await page.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("Shown on demand")).toBeVisible();

    await page.keyboard.press("Space");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByText("Shown on demand")).toBeHidden();
  });

  test("opens with a pointer click", async ({ page }) => {
    await page.getByRole("button", { name: "Details" }).click();
    await expect(page.getByText("Shown on demand")).toBeVisible();
  });
});
