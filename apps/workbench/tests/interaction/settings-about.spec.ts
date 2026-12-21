import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Settings → About (round 13, R13-3 A): Credits with the open-source licenses in place, and
// Details with Copy details. The host is the recording stand-in (src/shell/fakeHost.ts); the
// page's clipboard is replaced before the app loads by a recorder or a refusal, so nothing here
// touches the real pasteboard.

const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const heading = (page: Page, name: string) =>
  settings(page).getByRole("heading", { name, level: 1 });
const rowOf = (page: Page, name: string) =>
  settings(page).getByRole("button", { name: new RegExp(`^${name}`) });
const calls = (page: Page, command: string) =>
  page.evaluate((c) => (window.__hostMock?.calls ?? []).filter(([k]) => k === c), command);
const copied = (page: Page) =>
  page.evaluate(() => (window as { __copied?: string[] }).__copied ?? []);

async function recordClipboard(page: Page, mode: "records" | "refuses-all" = "records") {
  await page.addInitScript((m) => {
    const w = window as { __copied?: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (m !== "records") throw new DOMException("denied", "NotAllowedError");
          w.__copied?.push(text);
        },
      },
    });
    if (m === "refuses-all") document.execCommand = () => false;
  }, mode);
}

test("About shows Credits: the licenses row, squurl.com, and the Details box", async ({ page }) => {
  await openStory(page, "app-settings--about");
  const s = settings(page);
  await expect(s.getByRole("heading", { name: "Credits", level: 2 })).toBeVisible();
  await expect(s.getByRole("button", { name: /^Open-Source Licenses/ })).toContainText(
    "The libraries Squurl is built with, and their licenses.",
  );
  await expect(s.getByRole("link", { name: /squurl\.com/ })).toBeVisible();
  await expect(s).toContainText("Details");
  await expect(s).toContainText(
    "The versions and counts to send when something goes wrong. Nothing in them says who you are.",
  );
  await expect(s.getByRole("button", { name: "Copy Details" })).toBeEnabled();
});

test("the licenses open in place; a row unfolds and folds by click and by Return; Back and Escape return focus to the row", async ({
  page,
}) => {
  await openStory(page, "app-settings--about");
  const opener = rowOf(page, "Open-Source Licenses");
  await opener.click();
  await expect(heading(page, "Open-Source Licenses")).toBeFocused();
  await expect(settings(page)).toContainText("Choose one to read it.");
  await expect(settings(page)).toContainText(
    "17 libraries. The list is made from the app’s own build.",
  );
  const first = rowOf(page, "lattice-ui");
  await expect(first).toContainText("4.0.2");
  await expect(first).toContainText("MIT License");
  await expect(rowOf(page, "glyph-layout")).toContainText("Apache License 2.0");
  await expect(rowOf(page, "quill-parse")).toContainText("ISC License");
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(settings(page).locator(".sq-licenses-text")).toContainText(
    "Permission is hereby granted",
  );
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(settings(page).locator(".sq-licenses-text")).toHaveCount(0);
  await first.focus();
  await first.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await first.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "false");
  // "‹ About" goes back; focus is on the row that opened the list.
  await settings(page).getByRole("button", { name: "About", exact: true }).click();
  await expect(heading(page, "Squurl")).toBeVisible();
  await expect(opener).toBeFocused();
  await opener.press("Enter");
  await expect(heading(page, "Open-Source Licenses")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(heading(page, "Squurl")).toBeVisible();
  await expect(opener).toBeFocused();
  await expect(settings(page)).toBeVisible();
  // The file is read through the host each time the page opens, and never twice for one opening.
  expect(await calls(page, "licenses")).toHaveLength(2);
});

test("a license of 400 lines scrolls in the page; a long name ends in an ellipsis", async ({
  page,
}) => {
  // At the window's narrowest: in Settings' 760 px column at 1280 the story's name just fits.
  await page.setViewportSize({ width: 720, height: 800 });
  await openStory(page, "app-settings--licenses-long");
  const text = settings(page).locator(".sq-licenses-text");
  await expect(text).toBeVisible();
  const lines = await text.evaluate((el) => el.textContent?.split("\n").length ?? 0);
  expect(lines).toBe(400);
  const title = settings(page).locator(".sq-licenses-title").first();
  expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await title.evaluate((el) => getComputedStyle(el).textOverflow)).toBe("ellipsis");
});

test("a file the host cannot read shows the sentence in place of the box", async ({ page }) => {
  await openStory(page, "app-settings--licenses-refused");
  await expect(settings(page).getByRole("alert")).toHaveText("Could not read the licenses.");
  await expect(settings(page).locator(".sq-agents-panel")).toHaveCount(0);
});

test("a file with no packages leaves the box out and counts none", async ({ page }) => {
  await openStory(page, "app-settings--licenses-none");
  await expect(settings(page)).toContainText(
    "0 libraries. The list is made from the app’s own build.",
  );
  await expect(settings(page).locator(".sq-agents-panel")).toHaveCount(0);
});

test("without the host member the licenses row is absent", async ({ page }) => {
  await openStory(page, "app-settings--about-no-licenses");
  await expect(settings(page).getByRole("heading", { name: "Credits", level: 2 })).toBeVisible();
  await expect(settings(page).getByRole("button", { name: /^Open-Source Licenses/ })).toHaveCount(
    0,
  );
  await expect(settings(page).getByRole("link", { name: /squurl\.com/ })).toBeVisible();
});

test("Copy details copies the expected text once, reads Copied, then Copy details after 2 s", async ({
  page,
}) => {
  await recordClipboard(page);
  await openStory(page, "app-settings--about-real-copy");
  const button = settings(page).getByRole("button", { name: "Copy Details" });
  const t0 = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(t0 + 5000);
  await button.focus();
  // A held Return, as a double click is, presses once.
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  const done = settings(page).getByRole("button", { name: "Copied", exact: true });
  await expect(done).toBeVisible();
  const text = (await copied(page)) as string[];
  expect(text).toHaveLength(1);
  const lines = (text[0] ?? "").split("\n");
  expect(lines[0]).toMatch(/^Squurl \S+( \(\S+\))?$/);
  expect(lines[1]).toBe("macOS 26.7");
  expect(lines[2]).toMatch(/^Core API \d+\.\d+\.\d+$/);
  expect(lines[3]).toMatch(/^Items: [\d,]+$/);
  expect(lines[4]).toMatch(/^Collections: [\d,]+$/);
  expect(lines[5]).toMatch(/^Tags: [\d,]+$/);
  expect(lines.slice(6).every((l) => /^Library size: \S+ \S+$/.test(l))).toBe(true);
  // Nothing that says who the person is.
  expect(text[0]).not.toMatch(/\/|~|lib_|Squurl\//);
  await page.clock.runFor(1900);
  await expect(done).toBeVisible();
  await page.clock.runFor(200);
  await expect(settings(page).getByRole("button", { name: "Copy Details" })).toBeVisible();
  await page.clock.resume();
  expect(await copied(page)).toHaveLength(1);
});

test("a double click on Copy details copies once", async ({ page }) => {
  await recordClipboard(page);
  await openStory(page, "app-settings--about-real-copy");
  const button = settings(page).getByRole("button", { name: "Copy Details" });
  await button.dblclick();
  const done = settings(page).getByRole("button", { name: "Copied", exact: true });
  await expect(done).toBeVisible();
  expect(await copied(page)).toHaveLength(1);
  // The keyboard's double press, Space twice in a row, copies nothing more while "Copied" shows.
  await done.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Space");
  expect(await copied(page)).toHaveLength(1);
});

test("a refused copy leaves the button as it was", async ({ page }) => {
  await recordClipboard(page, "refuses-all");
  await openStory(page, "app-settings--about-real-copy");
  const button = settings(page).getByRole("button", { name: "Copy Details" });
  await button.click();
  await expect(button).toBeVisible();
  await expect(settings(page).getByRole("button", { name: "Copied", exact: true })).toHaveCount(0);
  expect(await copied(page)).toEqual([]);
});

test("in the narrowest About the version line breaks only between its two facts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 600 });
  await openStory(page, "app-settings--about-narrow");
  const facts = settings(page).locator(".sq-settings-about-fact");
  await expect(facts).toHaveCount(2);
  const [first, second] = await facts.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, height: r.height };
    }),
  );
  const left = await settings(page)
    .locator(".sq-settings-about-version")
    .evaluate((el) => el.getBoundingClientRect().left);
  if (!first || !second) throw new Error("no facts");
  // Each fact is one line high, and the second is beside the first or starts the next line.
  expect(first.height).toBeLessThan(24);
  expect(second.height).toBeLessThan(24);
  const sameLine = Math.abs(second.top - first.top) < 4;
  expect(sameLine || Math.abs(second.left - left) < 1).toBe(true);
  // The version and the build are isolated (U+2068 ... U+2069); the words are as built.
  const words = await settings(page)
    .locator(".sq-settings-about-version")
    .evaluate((el) => (el.textContent ?? "").replace(/[\u2066-\u2069]/g, ""));
  expect(words).toBe("Version 1.0.0 (214) · Squurl is free and stays on this Mac");
});

test("a license reads in paragraphs: no line of the text begins with an indent", async ({
  page,
}) => {
  await openStory(page, "app-settings--licenses-apache");
  const text = await settings(page)
    .locator(".sq-licenses-text")
    .evaluate((el) => el.textContent);
  expect(text).toContain("1. Definitions.");
  expect(text).toContain("(a) You must give any other recipients");
  expect(text?.split("\n").every((l) => l === l.trimStart())).toBe(true);
});

/** About's version line as drawn: each part's text, box and whether it is clipped from sight. */
const versionLine = (page: Page) =>
  page.locator(".sq-settings-about-version").evaluate((p) => {
    const parts = [...p.children].map((c) => {
      const r = c.getBoundingClientRect();
      return {
        text: c.textContent ?? "",
        top: Math.round(r.top),
        left: r.left,
        hidden: getComputedStyle(c).clipPath === "inset(50%)",
      };
    });
    return {
      broken: p.hasAttribute("data-broken"),
      left: p.getBoundingClientRect().left,
      text: p.textContent,
      parts,
    };
  });
const WHOLE = "Version \u20681.0.0\u2069 (\u2068214\u2069) · Squurl is free and stays on this Mac";

test("About's line at the narrowest width breaks between its facts with no separator on either line", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 600 });
  await openStory(page, "app-settings--about-narrow");
  await expect(page.locator(".sq-settings-about-version")).toHaveAttribute("data-broken", "");
  const v = await versionLine(page);
  const [first, sep, second] = v.parts;
  if (!first || !sep || !second) throw new Error("no facts");
  // Two lines, the second at the line's start; neither visible line holds a separator.
  expect(second.top).toBeGreaterThan(first.top);
  expect(Math.abs(second.left - v.left)).toBeLessThan(1);
  expect(first.text).not.toContain("·");
  expect(second.text).not.toContain("·");
  expect(sep.hidden).toBe(true);
  // A screen reader reads the same words as today.
  expect(v.text).toBe(WHOLE);
});

test("About's line at full width is the whole line on one line", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openStory(page, "app-settings--about");
  const v = await versionLine(page);
  expect(v.broken).toBe(false);
  expect(new Set(v.parts.map((x) => x.top)).size).toBe(1);
  expect(v.parts.some((x) => x.hidden)).toBe(false);
  expect(v.text).toBe(WHOLE);
});
