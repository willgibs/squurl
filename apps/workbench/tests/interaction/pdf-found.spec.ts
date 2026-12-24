import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A saved PDF is found the way a picture is (PdfPages.stories.tsx), in WebKit and Chromium: the
// Inspector shows the colors of its first page, and More Like This starts from it. One behind a
// password has no page to show, and neither of these.

const card = (p: Page, title: string) =>
  p.locator(`.sq-grid [role="option"][aria-label*="${title}"]`).first();
const palette = (p: Page) =>
  p.getByRole("complementary", { name: "Inspector" }).getByRole("region", { name: "Palette" });
const like = (p: Page) => p.getByRole("menuitem", { name: "More Like This" });

async function choose(page: Page, title: string) {
  await openStory(page, "app-pdf-pages--library");
  await card(page, title).click();
  await expect(card(page, title)).toHaveAttribute("aria-selected", "true");
}

/** Opened, with the Inspector beside it. */
async function open(page: Page, title: string) {
  await choose(page, title);
  await page.keyboard.press("Enter");
  await expect(page.locator(".sq-shell-inspector .sq-shell-details")).toBeVisible();
}

test("the Inspector shows a PDF's colors, and nothing of text in its picture", async ({ page }) => {
  await open(page, "Orchard Press");
  await expect(palette(page).getByRole("button").first()).toBeVisible();
  await expect(page.locator(".sq-inspector-text")).toHaveCount(0);
});

test("a PDF behind a password has no colors", async ({ page }) => {
  await open(page, "Sealed contract");
  await expect(palette(page)).toHaveCount(0);
});

test("More Like This starts from a PDF, and not from one that shows no page", async ({ page }) => {
  await choose(page, "Sealed contract");
  await card(page, "Sealed contract").click({ button: "right" });
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(like(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await card(page, "Orchard Press").click({ button: "right" });
  await like(page).click();
  await expect(page.locator(".sq-search .sq-shell-search-chip-thumb")).toBeVisible();
  await expect(card(page, "Harbor deck")).toBeVisible();
});
