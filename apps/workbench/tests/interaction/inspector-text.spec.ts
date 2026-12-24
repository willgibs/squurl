import { expect, type Page, test } from "@playwright/test";
import { FRONT_TOAST } from "../../../../packages/ui/src/components/toastFront.ts";
import { openStory, remountStory } from "../helpers/story.ts";

// "Text in Picture" (round 12, board 2) in WebKit and Chromium: Copy puts all of the text on the
// clipboard, once on a double click and once for a held Return; Show all and Show less work by
// keyboard; the section arrives with analysis.ready; the line said once, closed, stays closed on
// another item and is stored; an agent's tag carries the agents' icon. The page's clipboard is a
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
    .filter({ has: page.getByRole("heading", { name: "Text in Picture" }) });
const copyButton = (page: Page) => section(page).getByRole("button", { name: "Copy", exact: true });
const text = (page: Page) => section(page).locator(".sq-shell-image-text");
const once = (page: Page) => section(page).getByText(ONCE);
const copied = (page: Page) => page.evaluate(() => window.__copied);
const toast = (page: Page, words: string) => page.locator(FRONT_TOAST, { hasText: words });
/** How many times the app has asked the core for a picture's text. */
const reads = (page: Page) =>
  page.evaluate(
    () => window.__inspectorMock?.calls.filter((c) => c === "items.imageText").length ?? -1,
  );
/** Presses a key and holds it: the keys it repeats are `repeat` key presses. */
async function hold(page: Page, key: string): Promise<void> {
  for (let i = 0; i < 5; i++) await page.keyboard.down(key);
  await page.keyboard.up(key);
}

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
  // Seven lines, fading out at five: Copy still takes them all, line breaks kept.
  await expect(text(page)).toHaveAttribute("data-stopped", "");
  await expect(text(page)).toHaveAttribute("data-fades", "true");
  await copyButton(page).click();
  await expect.poll(() => copied(page)).toEqual([SEVEN]);
  await expect(toast(page, "Copied the text")).toBeVisible();
  await copyButton(page).dblclick();
  await expect.poll(() => copied(page)).toHaveLength(2);
  // Guard: a second call would come after the first, so only its absence can be checked.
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
  // Guard: a second call would come after the first, so only its absence can be checked.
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
  await expect(toast(page, "Could not copy")).toBeVisible();
  await expect(toast(page, "Copied the text")).toHaveCount(0);
  expect(await copied(page)).toEqual([]);
});

test("Show all and Show less work by keyboard and keep the focus", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  // The whole text's words as this engine parts them, its five numbers among them: not every engine
  // calls a number word-like. (28 in WebKit and Node; Chromium parts the address in two.)
  const words = await page.evaluate(
    (t) =>
      Array.from(new Intl.Segmenter("en", { granularity: "word" }).segment(t)).filter((s) =>
        /[\p{L}\p{N}]/u.test(s.segment),
      ).length,
    SEVEN,
  );
  expect(words).toBeGreaterThanOrEqual(28);
  const more = section(page).getByRole("button", { name: `Show All · ${words} words` });
  const stopped = (await text(page).boundingBox())?.height ?? 0;
  // Five lines of the note's type (20 px each).
  expect(stopped).toBeCloseTo(100, 0);
  await more.focus();
  await page.keyboard.press("Enter");
  const less = section(page).getByRole("button", { name: "Show Less" });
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
  await expect(section(page).getByRole("button", { name: /^Show All · \d+ words$/ })).toBeVisible();
  expect((await text(page).boundingBox())?.height ?? 0).toBeCloseTo(100, 0);
});

test("the section arrives with analysis.ready, after the pictures like it", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text-pending");
  // No line while the picture is read (looks pass 2, fault 7): the section comes with its text.
  await expect(panel(page).getByRole("region", { name: "Details" })).toBeVisible();
  await expect(section(page)).toHaveCount(0);
  // Nothing is asked while the picture is being read; once, when it has been.
  expect(await reads(page)).toBe(0);
  await page.evaluate(() => window.__inspectorMock?.library.finishAnalysis());
  await expect(text(page)).toHaveText(SEVEN.split("\n").slice(0, 3).join("\n"));
  // Guard: no second read may follow the first; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(1);
  await expect(panel(page).getByText("Reading the text in this picture…")).toHaveCount(0);
  // Last but the facts, so it moves nothing above it.
  const order = await panel(page)
    .locator(".sq-shell-inspector-body > *")
    .evaluateAll((els) => els.map((el) => el.className));
  expect(order.slice(-3)).toEqual([
    "sq-inspector-palette",
    "sq-inspector-text",
    "sq-shell-details",
  ]);
});

test("the line said once, closed, stays closed on another item and is stored", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  await expect(once(page)).toBeVisible();
  const close = section(page).getByRole("button", { name: "Dismiss" });
  await close.hover();
  await expect(page.locator(".sq-tooltip")).toHaveText("Dismiss");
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

test("a tag an agent added carries the agents' icon; the person's tags do not", async ({
  page,
}) => {
  await openStory(page, "app-inspector--agent-tag");
  const chip = (name: string) => panel(page).locator(".sq-shell-chip", { hasText: name });
  await expect(chip("summer").locator(".sq-agent-mark")).toHaveCount(1);
  for (const name of ["poster", "type", "blue"])
    await expect(chip(name).locator(".sq-agent-mark")).toHaveCount(0);
  // Its name is still the tag's own: the icon is not read out.
  await expect(chip("summer").getByRole("button")).toHaveAccessibleName("Remove the tag summer");
});

test("the text is read once each time its item is focused", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  await expect(text(page)).toHaveText(SEVEN);
  // Guard: no second read may follow the first; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(1);
  const title = panel(page).getByRole("textbox", { name: "Title" });
  const before = await page.locator(".sq-focus-count").textContent();
  const [away, back] = before?.startsWith("1 ")
    ? ["ArrowRight", "ArrowLeft"]
    : ["ArrowLeft", "ArrowRight"];
  await copyButton(page).focus();
  await page.keyboard.press(away);
  await expect(title).toHaveValue("Harbor Festival flyer");
  await expect.poll(() => reads(page)).toBe(2);
  await page.keyboard.press(back);
  await expect(title).toHaveValue("Harbor Festival poster");
  await expect.poll(() => reads(page)).toBe(3);
  // Guard: no fourth read may follow the third; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await reads(page)).toBe(3);
});

test("the line said once stays closed after the app starts again", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  await section(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(once(page)).toHaveCount(0);
  await remountStory(page, page.locator(".sq-grid").first(), () => window.__remountShell?.());
  // The new app's grid has its first record before the card opens.
  const card = page.locator(".sq-grid [role='option']").first();
  await expect(card).toHaveAccessibleName("Harbor Festival poster");
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(text(page)).toHaveText(SEVEN);
  await expect(once(page)).toHaveCount(0);
});

test("Show all and Show less act once on a double click and on a held Return", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  const more = section(page).getByRole("button", { name: /^Show All · \d+ words$/ });
  const less = section(page).getByRole("button", { name: "Show Less" });
  await more.dblclick();
  // Guard: the second click must not fold it again; only its absence can be checked.
  await page.waitForTimeout(300);
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await less.focus();
  await hold(page, "Enter");
  // Guard: the held key's repeats must not unfold it again; only their absence can be checked.
  await page.waitForTimeout(300);
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("the line's × closes it once on a held Return, and its repeats copy nothing", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit-text");
  await section(page).getByRole("button", { name: "Dismiss" }).focus();
  await hold(page, "Enter");
  await expect(once(page)).toHaveCount(0);
  await expect(copyButton(page)).toBeFocused();
  // Guard: the held Return copies nothing; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await copied(page)).toEqual([]);
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("the line's × closes it on a double click, and nothing else happens", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text");
  await section(page).getByRole("button", { name: "Dismiss" }).dblclick();
  await expect(once(page)).toHaveCount(0);
  // Guard: the second click copies nothing; only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await copied(page)).toEqual([]);
  await expect(text(page)).toHaveAttribute("data-stopped", "");
  await expect(page.locator(".sq-morph[data-open]")).toBeAttached();
});

test("text from outside stays text, in its own direction, inside the panel", async ({ page }) => {
  await openStory(page, "app-inspector--edit-text-hostile");
  const p = text(page);
  await expect(p).toContainText("<script>alert(1)</script>");
  // Text only: nothing inside the text is an element, and nothing in the section is a link.
  expect(await p.evaluate((el) => el.children.length)).toBe(0);
  await expect(section(page).locator("a, b, script, img")).toHaveCount(0);
  // Direction controls and invisible characters are dropped; each line takes its own direction.
  expect(await p.textContent()).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u200B\u200D]/);
  expect(await p.evaluate((el) => getComputedStyle(el).unicodeBidi)).toBe("plaintext");
  // The interface's own words keep their places: the title, then Copy at its right.
  await expect(section(page).getByRole("heading")).toHaveText("Text in Picture");
  const head = await section(page).getByRole("heading").boundingBox();
  const copy = await copyButton(page).boundingBox();
  expect((copy?.x ?? 0) > (head?.x ?? 0) + (head?.width ?? 0)).toBe(true);
  // Nothing in the section is wider than the panel, stopped or opened.
  const fits = () =>
    page.evaluate(() => {
      const panel = document.querySelector(".sq-shell-inspector");
      const body = document.querySelector<HTMLElement>(".sq-shell-inspector-body");
      const text = document.querySelector(".sq-shell-image-text");
      const section = text?.closest("section");
      if (!panel || !body || !section) return false;
      const r = panel.getBoundingClientRect();
      const inside = [section, ...section.querySelectorAll("*")].every((e) => {
        const b = e.getBoundingClientRect();
        return b.left >= r.left - 0.5 && b.right <= r.right + 0.5;
      });
      return inside && body.scrollWidth <= body.clientWidth;
    });
  expect(await fits()).toBe(true);
  await section(page)
    .getByRole("button", { name: /^Show All · [\d,]+ words$/ })
    .click();
  await expect(section(page).getByRole("button", { name: "Show Less" })).toBeVisible();
  expect(await fits()).toBe(true);
  // The tags no engine can name are left out; the others are named.
  await expect(section(page).locator(".sq-shell-text-muted")).toContainText(
    /^Read as .*Arabic, Hebrew, and English$/,
  );
});
