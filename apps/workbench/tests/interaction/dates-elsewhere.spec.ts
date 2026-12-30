import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The words are English everywhere; the order of a date and the clock are the reader's own.

const added = (page: Page) => page.getByText(/^Added /).first();

test.describe("a reader in Germany", () => {
  test.use({ locale: "de-DE" });

  test("reads English words in the order and by the clock known there", async ({ page }) => {
    await openStory(page, "app-focused-view--too-large-for-full");
    await expect(added(page)).toHaveText(/^Added \d{1,2} [A-Z][a-z]{2,3} \d{4} at \d{2}:\d{2}$/);
  });

  test("reads what is chosen in System Settings, once the Mac app tells it", async ({ page }) => {
    await page.addInitScript(() => {
      new MutationObserver((_, seen) => {
        if (!document.documentElement) return;
        document.documentElement.dataset["dates"] = "en-US-u-ca-gregory-fw-sun-hc-h12-nu-latn";
        seen.disconnect();
      }).observe(document, { childList: true });
    });
    await openStory(page, "app-focused-view--too-large-for-full");
    await expect(added(page)).toHaveText(
      /^Added [A-Z][a-z]{2} \d{1,2}, \d{4} at \d{1,2}:\d{2}\s[AP]M$/,
    );
  });
});
