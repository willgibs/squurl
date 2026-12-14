import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Settings → General → Appearance (round 16, R16-3) on the mock core with the recording host, in
// WebKit and Chromium. The host only records: the story's scheme is the workbench's.

const STORY = "app-settings--general";
const KEY = "window.appearance";

const control = (page: Page) => page.getByRole("group", { name: "Appearance" });
const segment = (page: Page, name: string) => control(page).getByRole("button", { name });
const calls = (page: Page) =>
  page.evaluate(() =>
    (window.__hostMock?.calls ?? []).filter(([c]) => c === "setAppearance").map(([, v]) => v),
  );
const kept = (page: Page) =>
  page.evaluate((key) => window.__storyPreferencesKept?.initial[key] ?? null, KEY);
const stored = (page: Page, value: string) =>
  page.addInitScript(
    ([key, v]) => {
      window.__storyPreferences = { [key as string]: v as string };
    },
    [KEY, value],
  );

test("System is chosen first; choosing Light asks the host once and keeps it", async ({ page }) => {
  await openStory(page, STORY);
  await expect(segment(page, "System")).toHaveAttribute("aria-pressed", "true");
  expect(await kept(page)).toBeNull();
  await segment(page, "Light").click();
  await expect(segment(page, "Light")).toHaveAttribute("aria-pressed", "true");
  await expect(segment(page, "System")).toHaveAttribute("aria-pressed", "false");
  expect(await calls(page)).toEqual(["light"]);
  expect(await kept(page)).toBe('"light"');
  // The chosen one again is no new choice.
  await segment(page, "Light").click();
  expect(await calls(page)).toEqual(["light"]);
  // Nothing on the page sets a scheme of its own: the workbench's stays.
  const scheme = await page.evaluate(() => document.documentElement.dataset.scheme);
  await segment(page, "Dark").click();
  expect(await page.evaluate(() => document.documentElement.dataset.scheme)).toBe(scheme);
  expect(await calls(page)).toEqual(["light", "dark"]);
});

test("mounted again on the same preferences, Light is still chosen", async ({ page }) => {
  await stored(page, '"light"');
  await openStory(page, STORY);
  await expect(segment(page, "Light")).toHaveAttribute("aria-pressed", "true");
  // Showing it asks nothing of the host: boot gives it the stored one before the first render.
  expect(await calls(page)).toEqual([]);
});

test("a stored value this build does not know shows System, and is kept until a choice", async ({
  page,
}) => {
  await stored(page, '"sepia"');
  await openStory(page, STORY);
  await expect(segment(page, "System")).toHaveAttribute("aria-pressed", "true");
  expect(await kept(page)).toBe('"sepia"');
  await segment(page, "Dark").click();
  await expect(segment(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  expect(await kept(page)).toBe('"dark"');
});

test("a choice the host refuses changes nothing and is not retried", async ({ page }) => {
  await openStory(page, STORY);
  await expect(segment(page, "System")).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => {
    if (window.__hostMock) window.__hostMock.refuse = "setAppearance";
  });
  await segment(page, "Dark").click();
  await expect.poll(() => calls(page)).toEqual(["dark"]);
  await expect(segment(page, "System")).toHaveAttribute("aria-pressed", "true");
  await expect(segment(page, "Dark")).toHaveAttribute("aria-pressed", "false");
  expect(await kept(page)).toBeNull();
  // Guard: a second call would come after the first, so only its absence can be checked.
  await page.waitForTimeout(300);
  expect(await calls(page)).toEqual(["dark"]);
});

test("by keyboard: the arrows move between the three, Space chooses", async ({ page }) => {
  await openStory(page, STORY);
  await segment(page, "System").focus();
  await page.keyboard.press("ArrowRight");
  await expect(segment(page, "Light")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(segment(page, "Dark")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(segment(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(segment(page, "Light")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(segment(page, "Light")).toHaveAttribute("aria-pressed", "true");
  expect(await calls(page)).toEqual(["dark", "light"]);
  expect(await kept(page)).toBe('"light"');
});

test("a double click, or a choice made again while the host answers, asks it once", async ({
  page,
}) => {
  await openStory(page, STORY);
  await expect(segment(page, "System")).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => {
    if (window.__hostMock) window.__hostMock.hold = "setAppearance";
  });
  await segment(page, "Dark").dblclick();
  await segment(page, "Dark").click();
  await expect.poll(() => calls(page)).toEqual(["dark"]);
  await page.evaluate(() => window.__hostMock?.release());
  await expect(segment(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  expect(await calls(page)).toEqual(["dark"]);
  expect(await kept(page)).toBe('"dark"');
});
