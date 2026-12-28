// /download and /changes, in both states: as built from the committed release
// files (before the first release, no store listing) and from the fixtures (released, listed),
// which Playwright's second server builds (playwright.config.ts, README).

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Browser, devices, expect, type Page, test } from "@playwright/test";
import { readChanges } from "../src/build/release.ts";
import { FIXTURE_STORE_URL, fixturePort } from "./port.ts";

const FIXTURE = `http://127.0.0.1:${fixturePort()}`;
const RELEASE = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/release.json", import.meta.url)), "utf8"),
) as { url: string };
const PICTURE = "/first-open/opening-squurl-the-first-time.png";
const STEP_TITLES = [
  "Open Squurl from Applications",
  "Allow it in System Settings",
  "Confirm once more",
];
const LABELS = [
  "macOS’s own message (schematic)",
  "System Settings › Privacy & Security (schematic)",
  "Touch ID or password (schematic)",
];

const main = (page: Page) => page.locator("main");

/** Every word of /download in reading order, as one line. */
function pageWords(released: boolean): string {
  const steps = [
    [
      "Open Squurl from Applications",
      "macOS says it cannot check Squurl, because Squurl is free and not registered with Apple. Close the message. Do not move Squurl to the Trash.",
    ],
    [
      "Allow it in System Settings",
      "Open System Settings, then Privacy & Security. Scroll down to Security and click Open Anyway beside the line about Squurl. The button is there for about an hour after step 1.",
    ],
    [
      "Confirm once more",
      "macOS asks once more. Choose Open Anyway, then use Touch ID or your password. Squurl opens, and macOS will not ask again.",
    ],
  ];
  return [
    "Download Squurl",
    "Free, for Macs with Apple silicon and macOS 26 or later. Your library stays on your Mac.",
    released
      ? "Download for Mac Squurl 1.0 · 24 MB disk image · What’s New"
      : "Squurl is not out yet, so there is nothing to download.",
    "Opening Squurl the first time",
    "Drag Squurl to Applications first. Because Squurl is free and is not registered with Apple, macOS stops it the first time you open it. Allowing it takes three steps, once.",
    // Inside the schematic windows only "Open Anyway" is written, in steps 2 and 3.
    ...steps.flatMap(([title, words], i) => [
      ...(i > 0 ? ["Open Anyway"] : []),
      LABELS[i],
      String(i + 1),
      title,
      words,
    ]),
    "If Open Anyway is not there, open Squurl from Applications again, then go back to step 2. Save these steps as a picture",
    "The pictures are simplified; the words in macOS’s windows are the system’s own.",
    ...(released
      ? [
          "Prefer Terminal?",
          "One line downloads Squurl, checks it against the signature published here and puts it in Applications. Squurl then opens without the steps above.",
          "curl -fsSL https://squurl.com/install.sh | sh Copy",
          "Read the script first · it changes nothing outside Applications.",
        ]
      : []),
    "Save from Chrome",
    "Right-click an image, a video, a link or a page and choose Save to Squurl. The extension’s small panel saves the page you are on, with a picture of what the tab shows, or that picture alone. What you save goes to Squurl on this Mac and nowhere else.",
    "Choose Pictures shows the page’s pictures and videos, largest first. Press the ones you want, or save them all.",
    "After a save the panel says where it went, lets it go elsewhere, and asks what caught your eye. Your answer is kept as the item’s note. If the page names who made it, that is kept too.",
    ...(released ? ["Add to Chrome Free · needs Squurl on this Mac"] : []),
  ].join(" ");
}

for (const released of [false, true]) {
  test(`every word of /download, in order, ${released ? "released" : "before the first release"}`, async ({
    page,
  }) => {
    await page.goto(`${released ? FIXTURE : ""}/download`);
    // biome-ignore lint/performance/useDomNodeTextContent: what shows, without the hidden touch button
    const text = (await main(page).innerText()).replace(/\s+/g, " ").trim();
    expect(text).toBe(pageWords(released));
  });
}

test("the three steps are one column at 767 px and side by side above it", async ({ page }) => {
  const lefts = async () =>
    page
      .locator(".fo-step")
      .evaluateAll((s) => s.map((e) => Math.round(e.getBoundingClientRect().x)));
  await page.setViewportSize({ width: 767, height: 900 });
  await page.goto("/download");
  expect(new Set(await lefts()).size).toBe(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(new Set(await lefts()).size).toBe(3);
});

test("Copy copies once on a double click and reads Copied for 2 seconds", async ({ page }) => {
  // The clock is paused: an installed clock that runs also moves with real time, and under load
  // the real time between the copy and the last runFor ate the 100 ms this test leaves.
  const start = Date.UTC(2026, 11, 9, 9, 0, 0);
  await page.clock.install({ time: start });
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.assign(window, { __copied: copied });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (t: string) => void copied.push(t) },
    });
  });
  await page.goto(`${FIXTURE}/download`);
  await page.clock.pauseAt(start + 600_000);
  const button = page.locator(".code-copy");
  await button.dblclick();
  await expect(button).toHaveText("Copied");
  await button.click();
  await page.clock.runFor(1900);
  await expect(button).toHaveText("Copied");
  await page.clock.runFor(200);
  await expect(button).toHaveText("Copy");
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(
    ["curl -fsSL https://squurl.com/install.sh | sh"],
  );
});

test("before the first release: the sentence, the steps and Chrome, no button and no Terminal", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/download");
  await expect(page.locator("h1")).toHaveText("Download Squurl");
  await expect(main(page)).toContainText(
    "Free, for Macs with Apple silicon and macOS 26 or later. Your library stays on your Mac.",
  );
  await expect(main(page)).toContainText("Squurl is not out yet, so there is nothing to download.");
  await expect(main(page)).not.toContainText("When it is ready");
  await expect(main(page).locator(".ink, [data-share]")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Prefer Terminal?" })).toHaveCount(0);
  await expect(page.locator("h3")).toHaveText(STEP_TITLES);
  for (const label of LABELS) await expect(page.getByRole("img", { name: label })).toBeVisible();
  const save = page.getByRole("link", { name: "Save these steps as a picture" });
  await expect(save).toHaveAttribute("href", PICTURE);
  await expect(save).toHaveAttribute("download", "");
  const chrome = page.locator("section#chrome");
  await expect(chrome.getByRole("heading", { level: 2 })).toHaveText("Save from Chrome");
  await expect(chrome).toContainText("What you save goes to Squurl on this Mac and nowhere else.");
  await expect(chrome.getByRole("img")).toHaveAccessibleName(
    "The extension’s panel with the pictures of a page, three of them chosen, and a button that says Save 3",
  );
  await expect(chrome.getByRole("link")).toHaveCount(0);
  await expect(chrome).not.toContainText("needs Squurl on this Mac");
  await context.close();
});

test("released: the button, its facts, Terminal with Copy, and Add to Chrome", async ({ page }) => {
  await page.addInitScript(() => {
    const copied: string[] = [];
    Object.assign(window, { __copied: copied });
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (t: string) => void copied.push(t) },
    });
  });
  await page.goto(`${FIXTURE}/download`);
  const button = main(page).getByRole("link", { name: "Download for Mac" });
  await expect(button).toHaveAttribute("href", RELEASE.url);
  await expect(main(page).locator(".doc-row .small").first()).toHaveText(
    "Squurl 1.0 · 24 MB disk image · What’s New",
  );
  await expect(page.getByRole("link", { name: "What’s New" }).first()).toHaveAttribute(
    "href",
    "/changes",
  );
  await expect(main(page)).not.toContainText("not out yet");
  await expect(page.getByRole("heading", { name: "Prefer Terminal?" })).toBeVisible();
  await expect(main(page)).toContainText("Squurl then opens without the steps above.");
  await expect(page.locator(".code-line code")).toHaveText(
    "curl -fsSL https://squurl.com/install.sh | sh",
  );
  await expect(page.getByRole("link", { name: "Read the script first" })).toHaveAttribute(
    "href",
    "/install.sh",
  );
  await expect(main(page)).toContainText(
    "Read the script first · it changes nothing outside Applications.",
  );
  await page.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual(
    ["curl -fsSL https://squurl.com/install.sh | sh"],
  );
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible({ timeout: 4000 });
  const chrome = page.locator("section#chrome");
  await expect(chrome.getByRole("link", { name: "Add to Chrome" })).toHaveAttribute(
    "href",
    FIXTURE_STORE_URL,
  );
  await expect(chrome).toContainText("Free · needs Squurl on this Mac");
});

// What the home offers follows the release: until there is one, the thing that works is to try it.
const NEEDS = "Free, for Macs with Apple silicon and macOS 26 or later.";
const LIVE = "The app above is live, with a sample library in it.";
/** What a person sees to press or to read on in a part of the page, in order, and how it looks. */
const offers = (page: Page, part: string) =>
  page
    .locator(`${part} :is(a, button):visible`)
    .evaluateAll((els) => els.map((e) => [e.textContent, /\bink\b/.test(e.className)]));
const saysUnder = async (page: Page, part: string) =>
  // biome-ignore lint/performance/useDomNodeTextContent: what shows, without what is said elsewhere
  (await page.locator(`${part} .note`).innerText()).replace(/\s+/g, " ").trim();

test("without a release the home offers the live app, and says once that Squurl is not out", async ({
  page,
}) => {
  await page.goto("/");
  expect(await offers(page, ".hero .acts")).toEqual([
    ["Try It Here", true],
    ["Not out yet", false],
  ]);
  await expect(page.getByRole("link", { name: "Not out yet" })).toHaveAttribute(
    "href",
    "/download",
  );
  expect(await saysUnder(page, ".hero")).toBe(`${NEEDS} ${LIVE}`);
  expect(await offers(page, ".end .acts")).toEqual([["Try It Here", true]]);
  expect(await saysUnder(page, ".end")).toBe(`Not out yet. ${NEEDS}`);
  await expect(page.getByText("Download for Mac")).toHaveCount(0);
  // Nor does any page's bar promise more: Download is a way on like the others.
  for (const route of ["/", "/privacy", "/download", "/changes"]) {
    await page.goto(route);
    expect((await offers(page, "header nav")).at(-1), route).toEqual(["Download", false]);
  }
});

test("on a phone, which has no such link, the first screen's small line says it", async ({
  browser,
}) => {
  const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
  for (const javaScriptEnabled of [true, false]) {
    const context = await browser.newContext({ ...phone, javaScriptEnabled });
    const page = await context.newPage();
    await page.goto("/");
    expect(await saysUnder(page, ".hero")).toBe(`Not out yet. ${NEEDS}`);
    await expect(page.getByRole("link", { name: "Not out yet" })).toHaveCount(0);
    await page.goto(`${FIXTURE}/`);
    expect(await saysUnder(page, ".hero")).toBe(NEEDS);
    await context.close();
  }
});

test("with a release the home offers the download", async ({ page }) => {
  await page.goto(`${FIXTURE}/`);
  expect(await offers(page, ".hero .acts")).toEqual([
    ["Download for Mac", true],
    ["Try It Here", false],
  ]);
  expect(await saysUnder(page, ".hero")).toBe(`${NEEDS} ${LIVE}`);
  expect(await offers(page, ".end .acts")).toEqual([["Download for Mac", true]]);
  expect(await saysUnder(page, ".end")).toBe(NEEDS);
  await expect(page.locator("main")).not.toContainText("Not out yet");
  for (const button of await page.getByRole("link", { name: "Download for Mac" }).all())
    await expect(button).toHaveAttribute("href", "/download");
  for (const route of ["/", "/privacy", "/changes"]) {
    await page.goto(`${FIXTURE}${route}`);
    expect((await offers(page, "header nav")).at(-1), route).toEqual(["Download", true]);
  }
});

test("on a touch screen the released page offers to send itself to a Mac", async ({ browser }) => {
  const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  await page.goto(`${FIXTURE}/download`);
  await expect(
    main(page).getByRole("button", { name: "Send This Page to Your Mac" }),
  ).toBeVisible();
  await expect(main(page).getByRole("link", { name: "Download for Mac" })).toBeHidden();
  await context.close();
});

test("the saved picture of the steps is committed and is the strip with 24 points around it, at 2x", async ({
  page,
  request,
}) => {
  const res = await request.get(PICTURE);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("image/png");
  const png = await res.body();
  const size = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  await page.goto("/download");
  const box = await page.locator(".fo-steps").boundingBox();
  // scripts/stills.ts puts 24 points (48 pixels at 2x) of the page's ground on every side.
  expect(size).toEqual({
    width: Math.round((box?.width ?? 0) * 2) + 2 * 48,
    height: Math.round((box?.height ?? 0) * 2) + 2 * 48,
  });
});

for (const width of [1440, 390]) {
  test(`at ${width}, the head ends as a block does and the three captions share one line`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const space = width > 767 ? 72 : 48;
    for (const base of ["", FIXTURE]) {
      await page.goto(`${base}/download`);
      const gap = await page.evaluate(() => {
        const head = document.querySelector(".doc-head") as HTMLElement;
        const range = document.createRange();
        range.selectNodeContents(head);
        const rects = [...range.getClientRects()].filter((r) => r.height > 0);
        const next = head.nextElementSibling?.getBoundingClientRect().top ?? 0;
        return next - Math.max(...rects.map((r) => r.bottom));
      });
      expect(gap, base || "before").toBeGreaterThanOrEqual(space);
      expect(gap, base || "before").toBeLessThan(space + 24);
    }
    const tops = await page.locator(".fo-label").evaluateAll((labels) =>
      labels.map((l) => {
        const box = l.getBoundingClientRect();
        const pic = (l.closest(".fo-pic") as HTMLElement).getBoundingClientRect();
        return { top: Math.round(box.top - pic.top), inside: box.bottom <= pic.bottom };
      }),
    );
    expect(tops).toHaveLength(3);
    expect(new Set(tops.map((t) => t.top)).size).toBe(1);
    expect(tops.every((t) => t.inside)).toBe(true);
    await context.close();
  });
}

test("at 390 the page of a release is no wider than its window, and its command is read whole", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${FIXTURE}/download`);
  const command = page.locator(".code-line code");
  await expect(command).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(await command.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await context.close();
});

test("at 390, “Save these steps as a picture” is one line of its own under its sentence", async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await context.newPage();
  for (const base of ["", FIXTURE]) {
    await page.goto(`${base}/download`);
    const link = page.getByRole("link", { name: "Save these steps as a picture" });
    const { lines, left, noteLeft } = await link.evaluate((a) => {
      const range = document.createRange();
      range.selectNodeContents(a);
      const tops = [...range.getClientRects()].filter((r) => r.height > 0).map((r) => r.top);
      const note = (a.parentElement as HTMLElement).getBoundingClientRect();
      return {
        lines: new Set(tops.map(Math.round)).size,
        left: a.getBoundingClientRect().left,
        noteLeft: note.left,
      };
    });
    expect(lines, base || "before").toBe(1);
    expect(left, base || "before").toBe(noteLeft);
  }
  await context.close();
});

test("before the first release What’s new lists no version", async ({ page }) => {
  await page.goto("/changes");
  await expect(main(page)).toHaveText(
    "What’s New" + "Squurl is not out yet. Each version will be listed here, newest first.",
  );
  await expect(page.locator("script")).toHaveCount(0);
});

test("once released What’s new lists every version of release/changes.json, in order, each with its id", async ({
  browser,
}) => {
  const changes = readChanges();
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`${FIXTURE}/changes`);
  await expect(page.locator("h1")).toHaveText("What’s New");
  await expect(page.getByRole("link", { name: "the download" })).toHaveAttribute(
    "href",
    "/download",
  );
  await expect(page.locator("script")).toHaveCount(0);
  const entries = page.locator("section.entry");
  expect(await entries.evaluateAll((s) => s.map((e) => e.id))).toEqual(
    changes.map((c) => `v${c.version}`),
  );
  for (const [i, change] of changes.entries()) {
    const entry = entries.nth(i);
    await expect(entry.locator("h2")).toHaveText(`Squurl ${change.version}`);
    await expect(entry.locator("li")).toHaveText(change.changes);
  }
  await expect(page.getByText("Your version")).toHaveCount(changes.length);
  for (const yours of await page.getByText("Your version").all()) await expect(yours).toBeHidden();
  await context.close();
});

test("/changes#v1.0 puts 1.0 on the band with “Your version”, and no other entry", async ({
  page,
}) => {
  await page.goto(`${FIXTURE}/changes#v1.0`);
  const here = page.locator("section#v1\\.0");
  await expect(here.getByText("Your version")).toBeVisible();
  await expect(page.locator("section.entry:not(#v1\\.0) .entry-yours:visible")).toHaveCount(0);
  const band = await here.evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(band).not.toBe("rgba(0, 0, 0, 0)");
});

// Baselines (macOS Chromium only, as the home's).
async function picture(
  browser: Browser,
  name: string,
  url: string,
  width: number,
  scheme: "light" | "dark",
) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: scheme,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto(url);
  // A picture further down is fetched only when the page comes near it.
  for (const img of await page.locator("img[loading=lazy]").all()) {
    await img.scrollIntoViewIfNeeded();
    await expect
      .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth))
      .toBeTruthy();
  }
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
  await context.close();
}

for (const [name, url, width, scheme] of [
  ["download-before-1440-light", "/download", 1440, "light"],
  ["download-before-390-light", "/download", 390, "light"],
  ["download-after-1440-light", `${FIXTURE}/download`, 1440, "light"],
  ["download-after-1440-dark", `${FIXTURE}/download`, 1440, "dark"],
  ["download-after-390-light", `${FIXTURE}/download`, 390, "light"],
  ["download-after-390-dark", `${FIXTURE}/download`, 390, "dark"],
  ["changes-before-1440-light", "/changes", 1440, "light"],
  ["changes-before-390-light", "/changes", 390, "light"],
  ["changes-1440-light", `${FIXTURE}/changes`, 1440, "light"],
  ["changes-1440-dark", `${FIXTURE}/changes`, 1440, "dark"],
  ["changes-390-light", `${FIXTURE}/changes`, 390, "light"],
  ["changes-yours-1440-light", `${FIXTURE}/changes#v1.0`, 1440, "light"],
] as const) {
  test(`picture of ${name}`, async ({ browser, browserName }) => {
    test.skip(process.platform !== "darwin" || browserName !== "chromium", "macOS Chromium only");
    await picture(browser, name, url, width, scheme);
  });
}
