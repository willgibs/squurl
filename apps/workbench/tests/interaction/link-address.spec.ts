import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A link's own address (round 9, option A) in WebKit and Chromium: the Inspector's Link
// section, its tooltip, and the item menu's link actions. Opening and copying are recorded in the
// page (a click on a new-window link, a clipboard write), not performed.

const LINK = "https://studio.example.com/work/harbour-festival-posters";
const PAGE = "https://journal.example.org/2026/11/notes-on-poster-type";
const LONG =
  "https://www.archive.example.co.uk/collections/2026/posters/swiss-style/plakat-f%C3%BCr-die-ausstellung-%E2%80%9Eform%E2%80%9C-z%C3%BCrich?ref=feed&page=2#detail";

declare global {
  interface Window {
    __opened: string[];
    __copied: string[];
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__opened = [];
    window.__copied = [];
    window.addEventListener(
      "click",
      (e) => {
        const a = (e.target as Element | null)?.closest?.("a[target='_blank']");
        if (!a) return;
        e.preventDefault();
        window.__opened.push(a.getAttribute("href") ?? "");
      },
      true,
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          window.__copied.push(text);
        },
      },
    });
  });
});

const opened = (page: Page) => page.evaluate(() => window.__opened);
const copied = (page: Page) => page.evaluate(() => window.__copied);
const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });

test("the menu on a link found on another page opens either address and copies the link", async ({
  page,
}) => {
  await openStory(page, "app-link-address--menu-found-on-a-page");
  await expect(item(page, "Open link")).toBeVisible();
  await expect(item(page, "Open page it was found on")).toBeVisible();
  await expect(item(page, "Copy link address")).toBeVisible();
  await item(page, "Open page it was found on").click();
  await expect(item(page, "Open link")).toBeHidden();
  expect(await opened(page)).toEqual([PAGE]);

  await page.getByRole("option").first().click({ button: "right" });
  await item(page, "Open link").click();
  expect(await opened(page)).toEqual([PAGE, LINK]);

  await page.getByRole("option").first().click({ button: "right" });
  await item(page, "Copy link address").click();
  await expect.poll(() => copied(page)).toEqual([LINK]);
});

test("the menu on a link saved on its own has no found-on page", async ({ page }) => {
  await openStory(page, "app-link-address--menu-saved-on-its-own");
  await expect(item(page, "Open link")).toBeVisible();
  await expect(item(page, "Copy link address")).toBeVisible();
  await expect(item(page, "Open page it was found on")).toHaveCount(0);
});

test("the address opens the link and the found-on site opens the page", async ({ page }) => {
  await openStory(page, "app-link-address--found-on-a-page");
  const panel = inspector(page);
  await expect(panel.getByRole("heading", { name: "Link" })).toBeVisible();
  await panel
    .getByRole("link", { name: "studio.example.com/work/harbour-festival-posters" })
    .click();
  await panel.getByRole("link", { name: "journal.example.org" }).click();
  expect(await opened(page)).toEqual([LINK, PAGE]);
});

test("a link saved on its own shows one address and no found-on line", async ({ page }) => {
  await openStory(page, "app-link-address--saved-on-its-own");
  const panel = inspector(page);
  await expect(panel.getByRole("link")).toHaveCount(1);
  await expect(panel.getByText("Found on")).toHaveCount(0);
});

test("the whole address shows on hover and on keyboard focus", async ({ page }) => {
  await openStory(page, "app-link-address--long-address");
  // The story leaves the pointer on the address, its tooltip open.
  const tip = page.locator(".sq-tooltip");
  await expect(tip).toHaveText(LONG);
  const panel = inspector(page);
  const link = panel.getByRole("link").first();
  await expect(link).toHaveText("archive.example.co.uk/…/plakat-für-die-ausstellung-„form“-zürich");
  const away = panel.getByRole("heading", { name: "Collections" });
  await link.hover();
  await away.hover();
  await expect(tip).toBeHidden();
  // Keyboard focus opens it at once; leaving closes it.
  await link.focus();
  await expect(tip).toHaveText(LONG);
  await panel.getByRole("textbox", { name: "Title" }).focus();
  await expect(tip).toBeHidden();
  await link.hover();
  await expect(tip).toHaveText(LONG);
  // The found-on site's hover text is the page's title (the address's tooltip covers that line
  // while it is open, so the pointer leaves first).
  await away.hover();
  await expect(tip).toBeHidden();
  await panel.getByRole("link", { name: "forum.example.net" }).hover();
  await expect(tip).toHaveText("Swiss posters, a thread");
});

test("a link with no address of its own keeps the Source section", async ({ page }) => {
  await openStory(page, "app-link-address--legacy");
  const panel = inspector(page);
  await expect(panel.getByRole("heading", { name: "Source" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Link" })).toHaveCount(0);
  await expect(panel.getByRole("link", { name: "Notes on poster type" })).toBeVisible();
});
