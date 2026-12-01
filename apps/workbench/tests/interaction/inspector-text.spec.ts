import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// "Text in image" (round 12, board 2) in WebKit and Chromium: Copy puts all of the text on the
// clipboard, once on a double click and once for a held Return; Show all and Show less work by
// keyboard; the section arrives with analysis.ready; the line said once, closed, stays closed on
// another item and is stored; an agent's tag carries the acorn. The page's clipboard is a
// recorder, set before the app.

declare global {
  interface Window {
    __copied: string[];
    __refuseCopy: boolean;
  }
}

const SEVEN = [
  "HARBOR FESTIVAL",
  "June 12–14",
  "North Quay, Pier 4",
  "Live music, a night market and the boat parade at dusk.",
  "Free entry before 6 pm",
  "SUMMER 2026",
  "harborfestival.example",
].join("\n");
const ONCE =
  "Squurl reads the text in your pictures on this Mac. Nothing is sent anywhere to do it.";

const panel = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const section = (page: Page) =>
  panel(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Text in image" }) });
const copyButton = (page: Page) => section(page).getByRole("button", { name: "Copy", exact: true });
const text = (page: Page) => section(page).locator(".sq-shell-image-text");
const once = (page: Page) => section(page).getByText(ONCE);
const copied = (page: Page) => page.evaluate(() => window.__copied);
const toast = (page: Page, words: string) =>
  page.locator(".sq-toast:not([data-limited]):not([data-ending-style])", { hasText: words });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__copied = [];
    window.__refuseCopy = false;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (t: string) => {
          if (window.__refuseCopy) throw new Error("Refused");
          window.__copied.push(t);
        },
      },
    });
    // The older copy command is refused with it, as when the page may not copy at all.
    const command = document.execCommand.bind(document);
    document.execCommand = (name: string, ...rest: unknown[]) =>
      name === "copy" && window.__refuseCopy
        ? false
        : command(name, ...(rest as [boolean?, string?]));
  });
});

test("Copy puts all of the text on the clipboard and says so; a double click copies once", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit-text");
  // Seven lines, stopped at five: Copy still takes them all, line breaks kept.
  await expect(text(page)).toHaveAttribute("data-stopped", "");
  await copyButton(page).click();
  await expect.poll(() => copied(page)).toEqual([SEVEN]);
  await expect(toast(page, "Copied the text")).toBeVisible();
  await copyButton(page).dblclick();
  await expect.poll(() => copied(page)).toHaveLength(2);
  await page.waitForTimeout(300);
  expect(await copied(page)).toEqual([SEVEN, SEVEN]);
});

test("Return on Copy copies once, held or not", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  await copyButton(page).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => copied(page)).toEqual([SEVEN]);
  await page.keyboard.down("Enter");
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(() => copied(page)).toHaveLength(2);
  await page.waitForTimeout(300);
  expect(await copied(page)).toHaveLength(2);
  await expect(toast(page, "Copied the text")).toBeVisible();
});

test("a refused copy says so with the app's toast", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  await page.evaluate(() => {
    window.__refuseCopy = true;
  });
  await copyButton(page).click();
  await expect(toast(page, "Could not copy.")).toBeVisible();
  await expect(toast(page, "Copied the text")).toHaveCount(0);
  expect(await copied(page)).toEqual([]);
});

test("Show all and Show less work by keyboard and keep the focus", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  // The whole text's words, as this engine's Intl.Segmenter counts them (28 in WebKit and Node).
  const words = await page.evaluate(
    (t) =>
      Array.from(new Intl.Segmenter("en", { granularity: "word" }).segment(t)).filter(
        (s) => s.isWordLike,
      ).length,
    SEVEN,
  );
  const more = section(page).getByRole("button", { name: `Show all · ${words} words` });
  const stopped = (await text(page).boundingBox())?.height ?? 0;
  // Five lines of the note's type (20 px each).
  expect(stopped).toBeCloseTo(100, 0);
  await more.focus();
  await page.keyboard.press("Enter");
  const less = section(page).getByRole("button", { name: "Show less" });
  await expect(less).toBeFocused();
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await expect(text(page)).not.toHaveAttribute("data-stopped", "");
  expect((await text(page).boundingBox())?.height ?? 0).toBeGreaterThan(stopped);
  await page.keyboard.press("Enter");
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(text(page)).toHaveAttribute("data-stopped", "");
  // The focused view is still open: Return never closed it.
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("a line that wraps past five lines is stopped too", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text-wrapped");
  await expect(section(page).getByRole("button", { name: /^Show all · \d+ words$/ })).toBeVisible();
  expect((await text(page).boundingBox())?.height ?? 0).toBeCloseTo(100, 0);
});

test("the section arrives with analysis.ready, after Note and before Palette", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text-pending");
  await expect(section(page).getByText("Reading the text in this picture…")).toBeVisible();
  await expect(copyButton(page)).toHaveCount(0);
  await page.evaluate(() => window.__inspectorMock?.library.finishAnalysis());
  await expect(text(page)).toHaveText(SEVEN.split("\n").slice(0, 3).join("\n"));
  await expect(section(page).getByText("Reading the text in this picture…")).toHaveCount(0);
  const headings = await panel(page).getByRole("heading").allInnerTexts();
  expect(headings.slice(-4)).toEqual(["Note", "Text in image", "Palette", "Details"]);
});

test("the line said once, closed, stays closed on another item and is stored", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  await expect(once(page)).toBeVisible();
  const close = section(page).getByRole("button", { name: "Close" });
  await close.focus();
  await page.keyboard.press("Enter");
  await expect(once(page)).toHaveCount(0);
  // Focus that was on the × goes to Copy, not to the page.
  await expect(copyButton(page)).toBeFocused();
  expect(
    await page.evaluate(() => window.__inspectorMock?.preferences?.initial["notes.imageTextSeen"]),
  ).toBe("true");
  // The next picture has text too: the line stays closed.
  // From Copy, → steps to the next item as anywhere in the focused view.
  const title = panel(page).getByRole("textbox", { name: "Title" });
  const count = page.locator(".sq-focus-count");
  const before = await count.textContent();
  await page.keyboard.press(before?.startsWith("1 ") ? "ArrowRight" : "ArrowLeft");
  await expect(title).toHaveValue("Harbor Festival flyer");
  await expect(text(page)).toHaveText(SEVEN);
  await expect(once(page)).toHaveCount(0);
});

test("the text is shown as text only, never as a link", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  await expect(text(page)).toContainText("harborfestival.example");
  await expect(section(page).locator("a")).toHaveCount(0);
  await expect(text(page)).toHaveAttribute("dir", "auto");
});

test("a tag an agent added carries the acorn; the person's tags do not", async ({ page }) => {
  await openStory(page, "app-inspector--agent-tag");
  const chip = (name: string) => panel(page).locator(".sq-shell-chip", { hasText: name });
  await expect(chip("summer").locator(".sq-agent-mark")).toHaveCount(1);
  for (const name of ["poster", "type", "blue"])
    await expect(chip(name).locator(".sq-agent-mark")).toHaveCount(0);
  // Its name is still the tag's own: the acorn is not read out.
  await expect(chip("summer").getByRole("button")).toHaveAccessibleName("Remove the tag summer");
});
