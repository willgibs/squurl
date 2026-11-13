import { expect, test } from "@playwright/test";
import { captureFilmstrip } from "../helpers/filmstrip.ts";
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

  test("filmstrip helper captures five distinct frames", async ({ page }) => {
    const strip = await captureFilmstrip(page, {
      trigger: () => page.getByRole("button", { name: "Details" }).click(),
    });
    expect(strip.animations).toBeGreaterThan(0);
    expect(strip.frames).toHaveLength(5);
    // The reveal fades and slides in, so the start differs from the middle and the end.
    expect(strip.frames[0]?.equals(strip.frames[2] ?? Buffer.alloc(0))).toBe(false);
    expect(strip.frames[2]?.equals(strip.frames[4] ?? Buffer.alloc(0))).toBe(false);
  });
});
