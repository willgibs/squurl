import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Between a shelf and its collection's own page the pictures travel. The page is right at once,
// whatever the eye sees: these watch what is left when the flight is over, and that any input ends
// it.

declare global {
  interface Window {
    /** The most pictures on their way at once, and whether a still page was ever laid down. */
    __seen?: { travelers: number; still: boolean };
  }
}

const list = (page: Page) => page.getByRole("list", { name: "Collections" });
const link = (page: Page, name: string) =>
  list(page).getByRole("link", { name: new RegExp(`^${name},`) });
const flight = (page: Page) => page.locator(".sq-flight");
const seen = (page: Page) => page.evaluate(() => window.__seen);
const back = (page: Page) => page.getByRole("link", { name: "Collections", exact: true });
/** Nothing on the page is still held out of sight. */
const allShown = (page: Page, cards: string) =>
  page.evaluate(
    (s) =>
      [...document.querySelectorAll<HTMLElement>(s)].every(
        (el) => getComputedStyle(el).opacity === "1",
      ),
    cards,
  );

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-collections--${story}`);
  await expect(page.locator(".sq-collections")).not.toHaveAttribute("data-settling");
  await watch(page);
}

async function watch(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__seen = { travelers: 0, still: false };
    new MutationObserver(() => {
      const now = window.__seen;
      if (!now) return;
      now.still ||= !!document.querySelector(".sq-flight-still");
      const n = document.querySelectorAll(".sq-flight-traveler").length;
      now.travelers = Math.max(now.travelers, n);
    }).observe(document.body, { childList: true, subtree: true });
  });
}

test("a shelf's pictures go to the grid and come back, and nothing of the flight is left", async ({
  page,
}) => {
  await open(page, "board");
  await link(page, "Typography").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Typography");
  // Five pictures and the name.
  await expect.poll(async () => (await seen(page))?.travelers).toBe(6);
  await expect(flight(page)).toHaveCount(0);
  await expect.poll(() => allShown(page, ".sq-grid-card, .sq-shell-head *")).toBe(true);
  await watch(page);
  await back(page).click();
  await expect(list(page)).toBeVisible();
  await expect.poll(async () => (await seen(page))?.travelers).toBeGreaterThan(3);
  await expect(flight(page)).toHaveCount(0);
  await expect.poll(() => allShown(page, ".sq-collection, .sq-shelf-picture")).toBe(true);
  // The Tab stop is the shelf the person came from.
  await expect(link(page, "Typography")).toHaveAttribute("tabindex", "0");
});

test("a flight that cannot be drawn keeps nobody from the page", async ({ page }) => {
  await open(page, "board");
  await page.evaluate(() => {
    Node.prototype.cloneNode = () => {
      throw new Error("no copy of the page for the flight");
    };
  });
  await link(page, "Typography").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Typography");
  await back(page).click();
  await expect(list(page)).toBeVisible();
});

test("a key in the middle of the flight ends it, with the page as it is", async ({ page }) => {
  await open(page, "board");
  await page.evaluate(() => {
    new MutationObserver((_, o) => {
      if (!document.querySelector(".sq-flight-traveler")) return;
      o.disconnect();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
      document.body.dataset.left = String(document.querySelectorAll(".sq-flight").length);
    }).observe(document.body, { childList: true, subtree: true });
  });
  await link(page, "Typography").click();
  await expect(page.locator("body")).toHaveAttribute("data-left", "0");
  expect(await allShown(page, ".sq-grid-card, .sq-shell-head *")).toBe(true);
});

test("with Reduce Motion the page changes plainly, both ways", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "board");
  await link(page, "Typography").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Typography");
  await expect(page.locator(".sq-grid-card").first()).toBeVisible();
  await back(page).click();
  await expect(list(page)).toBeVisible();
  expect(await seen(page)).toEqual({ travelers: 0, still: false });
});

test("a shelf opens at the picture pressed, and the arrows go on from it", async ({ page }) => {
  await open(page, "odd-shelves");
  await page.locator(".sq-collections").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const shelf = list(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: /^Everything,/ }) });
  await shelf.locator(".sq-shelf-strip").evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(shelf.locator(".sq-shelf-more")).toBeVisible();
  const picture = shelf.locator(".sq-shelf-picture").last();
  const id = await picture.getAttribute("data-item");
  await picture.click();
  const focused = () =>
    page.evaluate(() => {
      const ctl = window.__squurlShell?.grid?.controller;
      return ctl && ctl.focusIdx >= 0
        ? { id: ctl.rows.idAt(ctl.focusIdx), at: ctl.focusIdx }
        : null;
    });
  await expect.poll(focused).toEqual({ id, at: 59 });
  await expect(page.locator(".sq-grid-card[data-idx='59']")).toBeInViewport();
  const card = page.locator(".sq-grid-card[data-idx='59']");
  await expect(card).toBeFocused();
  // A press shows no keyboard ring; the first arrow does.
  expect(await card.evaluate((el) => el.matches(":focus-visible"))).toBe(false);
  // A picture already in view on the page's first screen leaves the page at its top.
  await back(page).click();
  await expect(shelf.locator(".sq-shelf-more")).toBeVisible();
  await shelf.locator(".sq-shelf-strip").evaluate((el) => {
    el.scrollLeft = 0;
  });
  await shelf.locator(".sq-shelf-picture").nth(1).click();
  await expect.poll(async () => (await focused())?.at).toBe(1);
  expect(await page.evaluate(() => document.querySelector(".sq-grid")?.scrollTop)).toBe(0);
});

test("Return on a shelf's name opens it with the keyboard in its cards", async ({ page }) => {
  await open(page, "board");
  await link(page, "Swiss").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Swiss");
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-grid")))
    .toBe(true);
  await expect(flight(page)).toHaveCount(0);
});
