import { expect, type Page, test } from "@playwright/test";
import type { ItemFilter, ItemSort } from "@squurl/api/types";
import { openStory } from "../helpers/story.ts";

declare global {
  interface Window {
    /** Test hook: whether a color was offered since it was set. */
    __offers?: number;
  }
}

// Color as a search condition (round 14, R14-1 A) on the mock core: the popover's ways in, the
// chip, Recent, the typed form, the sampler through a fake host only, and "Closest Color".

const input = (page: Page) => page.locator(".sq-shell-search .sq-search-input");
const popover = (page: Page) => page.locator(".sq-shell-colors");
const chip = (page: Page) =>
  page
    .locator(".sq-search .sq-shell-search-chip[data-removable]")
    .filter({ has: page.locator(".sq-shell-search-chip-swatch") });
const section = (page: Page, heading: string) =>
  popover(page).locator(`h3:text-is("${heading}") + *`);
const swatchesOf = (page: Page, heading: string) =>
  section(page, heading).locator(".sq-swatch-button");
const shown = (page: Page) =>
  page.evaluate(() => {
    const ctl = window.__squurlShell?.grid?.controller;
    if (!ctl) return [] as string[];
    return Array.from({ length: ctl.rows.count }, (_, i) => String(ctl.rows.idAt(i)));
  });
/** What the core answers for a filter and an order (the window's rows must equal it). */
const answer = (page: Page, filter: ItemFilter, sort: ItemSort) =>
  page.evaluate(
    async ([filter, sort]) => {
      const c = window.__colorMock?.client;
      const r = await c?.call("items.query", { filter, sort, limit: 200 });
      return (r?.rows ?? []).map((row) => String(row[0]));
    },
    [filter, sort] as const,
  );
const libraryColors = (page: Page) =>
  page.evaluate(async () => {
    const r = await window.__colorMock?.client.call("library.colors");
    return (r?.colors ?? []).map((c) => `#${c.color.toString(16).padStart(6, "0").toUpperCase()}`);
  });
const hexNumber = (hex: string) => Number.parseInt(hex.slice(1), 16);

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-color--${story}`);
  await page.waitForFunction(() => !document.querySelector("[data-settling]"));
}
async function addColor(page: Page): Promise<void> {
  await input(page).click();
  await page.locator(".sq-shell-suggest-form", { hasText: /^Color$/ }).click();
  await expect(popover(page)).toBeVisible();
}

test("Color in Add a condition opens the popover; a swatch makes the chip, nearest first", async ({
  page,
}) => {
  await open(page, "plain");
  await addColor(page);
  const colors = await libraryColors(page);
  expect(colors.length).toBeGreaterThan(1);
  await expect(swatchesOf(page, "Colors in your library")).toHaveCount(colors.length);
  // Each swatch is named by its hex with "#", heaviest first.
  for (const [i, hex] of colors.entries())
    await expect(swatchesOf(page, "Colors in your library").nth(i)).toHaveAccessibleName(hex);
  await expect(popover(page).getByRole("button", { name: "Pick a Color on Screen…" })).toHaveCount(
    0,
  );
  const hex = colors[1] as string;
  await swatchesOf(page, "Colors in your library").nth(1).click();
  await expect(popover(page)).toHaveCount(0);
  // By its name, with the digits for who rests on it.
  await expect(chip(page)).toHaveText(/^[A-Z][a-z]+$/);
  await chip(page).hover();
  await expect(page.locator(".sq-tooltip", { hasText: hex })).toBeVisible();
  await expect(input(page)).toBeFocused();
  const want = await answer(page, { color: hexNumber(hex) }, "nearest_color");
  expect(want.length).toBeGreaterThan(0);
  await expect.poll(() => shown(page)).toEqual(want);
});

test("the chip's click opens the popover with its color ringed; × and ⌫ remove it", async ({
  page,
}) => {
  await open(page, "chip");
  const hex = (await libraryColors(page))[0] as string;
  const name = (await chip(page).textContent()) ?? "";
  await chip(page).locator(".sq-shell-search-chip-open").click();
  const ringed = popover(page).locator(".sq-swatch-button[aria-pressed='true']");
  await expect(ringed).toHaveCount(1);
  await expect(ringed).toHaveAccessibleName(hex);
  await page.keyboard.press("Escape");
  await expect(popover(page)).toHaveCount(0);
  await expect(input(page)).toBeFocused();

  await page.getByRole("button", { name: `Color: ${name}. Remove`, exact: true }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect.poll(() => shown(page)).toEqual(await answer(page, {}, "newest"));

  await addColor(page);
  await swatchesOf(page, "Colors in your library").first().click();
  await expect(chip(page)).toHaveCount(1);
  await page.keyboard.press("Backspace");
  await expect(chip(page)).toHaveCount(0);
});

test("Recent lists the colors chosen, newest first; a click outside closes the popover", async ({
  page,
}) => {
  await open(page, "chip");
  await chip(page).locator(".sq-shell-search-chip-open").click();
  await expect(popover(page).locator("h3", { hasText: "Recent" })).toHaveCount(0);
  const colors = await libraryColors(page);
  await swatchesOf(page, "Colors in your library").nth(2).click();
  await chip(page).locator(".sq-shell-search-chip-open").click();
  await swatchesOf(page, "Colors in your library").nth(4).click();
  await chip(page).locator(".sq-shell-search-chip-open").click();
  const recent = swatchesOf(page, "Recent");
  await expect(recent).toHaveCount(2);
  await expect(recent.nth(0)).toHaveAccessibleName(colors[4] as string);
  await expect(recent.nth(1)).toHaveAccessibleName(colors[2] as string);
  await expect(recent.nth(0)).toHaveAttribute("aria-pressed", "true");
  await page.locator(".sq-shell-grid").click({ position: { x: 5, y: 5 } });
  await expect(popover(page)).toHaveCount(0);
});

test("color: with six hex digits makes the chip; a beginning offers Choose a color…", async ({
  page,
}) => {
  await open(page, "typed");
  const rows = page.locator(".sq-shell-suggest [role='option']");
  await expect(rows).toHaveText(["F05A28", "Choose a Color…"]);
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveText("Color F05A28");
  await expect(input(page)).toHaveValue("");

  await input(page).fill("poster color:#f0");
  await expect(rows).toHaveText(["Choose a Color…"]);
  await page.keyboard.press("Enter");
  await expect(popover(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input(page)).toHaveValue("poster color:#f0");

  // Anything else stays words: no list.
  await input(page).fill("color:rouge");
  await expect(page.locator(".sq-shell-suggest")).toHaveCount(0);
});

test("color: takes a color word, and offers the words a beginning grows into", async ({ page }) => {
  await open(page, "typed");
  const rows = page.locator(".sq-shell-suggest [role='option']");
  await input(page).fill("color:gr");
  await expect(rows).toHaveText(["Green", "Grey", "Gray"]);
  await input(page).fill("color:red");
  await expect(rows).toHaveText(["Red"]);
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveText("Red");
  await expect(input(page)).toHaveValue("");
});

test("Pick a color on screen… asks the host's sampler; a cancel changes nothing", async ({
  page,
}) => {
  await open(page, "popover");
  const pick = popover(page).getByRole("button", { name: "Pick a Color on Screen…" });
  await page.evaluate(() => {
    if (window.__hostMock) window.__hostMock.sampled = null;
  });
  const before = await chip(page).textContent();
  await pick.click();
  await expect.poll(() => page.evaluate(() => window.__hostMock?.calls.length)).toBe(1);
  await expect(popover(page)).toBeVisible();
  await expect(chip(page)).toHaveText(before ?? "");

  await page.evaluate(() => {
    if (window.__hostMock) window.__hostMock.sampled = 0x16d85e;
  });
  await pick.click();
  await expect(chip(page)).toHaveText("Green");
  await expect(popover(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__hostMock?.calls)).toEqual([
    ["sampleColor", ""],
    ["sampleColor", ""],
  ]);
});

test("a library with no colors read says so; a color with no pictures shows No results", async ({
  page,
}) => {
  await open(page, "no-colors-read");
  await expect(popover(page).locator("h3")).toHaveText(["Colors in your library"]);
  await expect(popover(page).getByText("No colors read yet.")).toBeVisible();
  await page.keyboard.press("Escape");
  await input(page).fill("color:F05A28");
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveText("Color F05A28");
  await expect(page.getByText("No results")).toBeVisible();
  await expect(page.locator(".sq-button", { hasText: "Clear Search" })).toBeVisible();
});

test("Closest color leads the Order; another order re-sorts the same set, not the stored one", async ({
  page,
}) => {
  await open(page, "chip");
  const color = hexNumber((await libraryColors(page))[0] as string);
  const nearest = await answer(page, { color }, "nearest_color");
  await expect.poll(() => shown(page)).toEqual(nearest);
  const stored = () =>
    page.evaluate(() => window.__storyPreferencesKept?.initial["library.order"] ?? null);
  const before = await stored();
  const view = page.getByRole("button", { name: "View" });
  const menu = page.locator(".sq-shell-view-menu");
  await view.click();
  await expect(menu.getByRole("menuitemradio").first()).toHaveText("Closest Color");
  await expect(menu.getByRole("menuitemradio", { name: "Closest Color" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await menu.getByRole("menuitemradio", { name: "Oldest First" }).click();
  await expect.poll(() => shown(page)).toEqual(await answer(page, { color }, "oldest"));
  expect(await stored()).toBe(before);

  await chip(page).locator(".sq-tag-remove").click();
  await view.click();
  await expect(menu.getByRole("menuitemradio", { name: "Closest Color" })).toHaveCount(0);
  await expect(menu.getByRole("menuitemradio", { name: "Newest First" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.keyboard.press("Escape");

  // The same color again starts nearest first: the order chosen under the old chip is gone.
  await input(page).fill(`color:${color.toString(16).padStart(6, "0")}`);
  await input(page).press("Enter");
  await expect(chip(page)).toHaveCount(1);
  await expect.poll(() => shown(page)).toEqual(nearest);
  await view.click();
  await expect(menu.getByRole("menuitemradio", { name: "Closest Color" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

test("with a Like chip too, Most alike rules the Order and the color narrows it", async ({
  page,
}) => {
  await open(page, "like-and-color");
  await expect(chip(page)).toHaveCount(1);
  await page.getByRole("button", { name: "View" }).click();
  const menu = page.locator(".sq-shell-view-menu");
  await expect(menu.getByRole("menuitemradio", { name: "Most Alike" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(menu.getByRole("menuitemradio", { name: "Closest Color" })).toHaveCount(0);
});

/** A color the mock reads in one of the unread story's two pictures. */
const UNREAD = "33CCE5";
/** Searches the unread story for it: nothing is read yet, so nothing is found. */
async function searchUnread(page: Page): Promise<void> {
  await open(page, "unread");
  await input(page).fill(`color:${UNREAD}`);
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveText(`Color ${UNREAD}`);
  await expect.poll(() => shown(page)).toEqual([]);
}
const finishReading = (page: Page) =>
  page.evaluate(() => window.__colorMock?.library.finishAnalysis().length);

test("a picture whose colors are read while its color is searched comes into the grid", async ({
  page,
}) => {
  await searchUnread(page);
  expect(await finishReading(page)).toBe(2);
  const want = await answer(page, { color: hexNumber(`#${UNREAD}`) }, "nearest_color");
  expect(want).toHaveLength(1);
  await expect.poll(() => shown(page)).toEqual(want);
});

test("the palette's count follows a color read, and a picture trashed, while it is open", async ({
  page,
}) => {
  await searchUnread(page);
  await page.keyboard.press("ControlOrMeta+k");
  const run = page.getByRole("option", { name: /^Show [\d,]+ items? in the library/ });
  await expect(run).toHaveText(/^Show 0 items/);
  await finishReading(page);
  await expect(run).toHaveText(/^Show 1 item /);
  const [id] = await answer(page, { color: hexNumber(`#${UNREAD}`) }, "nearest_color");
  await page.evaluate(
    (id) => window.__colorMock?.client.call("items.trash", { ids: [id as never] }),
    id,
  );
  await expect(run).toHaveText(/^Show 0 items/);
});

const offer = (page: Page) => page.locator(".sq-shell-suggest [role='option']");

test("a color's plain name is offered, and Return still searches for the word", async ({
  page,
}) => {
  await open(page, "in-words");
  await input(page).fill("orange");
  await expect(offer(page)).toHaveCount(1);
  await expect(offer(page)).toHaveAccessibleName("Color Orange");
  await expect(offer(page)).toHaveText("Color Orange");
  await expect(offer(page)).toHaveAttribute("aria-selected", "false");
  // The word finds what has the tag of that name; Return changes nothing in that.
  const word = await answer(page, { text: "orange" }, "best_match");
  expect(word.length).toBeGreaterThan(0);
  await expect.poll(async () => (await shown(page)).toSorted()).toEqual(word.toSorted());
  await page.keyboard.press("Enter");
  // It goes to the first picture found and chooses none, so no bar of commands comes up.
  await expect(page.locator(".sq-grid [role='option']").first()).toBeFocused();
  await expect(page.locator(".sq-grid [aria-selected='true']")).toHaveCount(0);
  await expect(page.locator(".sq-shell-selection[data-open]")).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);
  await expect(chip(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue("orange");
  expect((await shown(page)).toSorted()).toEqual(word.toSorted());
  // Back in the field it is offered again. An arrow key goes to it, and then Return takes it.
  await page.keyboard.press("ControlOrMeta+f");
  await expect(input(page)).toBeFocused();
  await expect(offer(page)).toHaveAttribute("aria-selected", "false");
  await page.keyboard.press("ArrowDown");
  await expect(offer(page)).toHaveAttribute("aria-selected", "true");
  await expect(offer(page)).toHaveText("Color Orange↵");
  await expect(input(page)).toHaveAttribute("aria-activedescendant", /-0$/);
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveText("Orange");
  await expect(input(page)).toHaveValue("");
  await expect(input(page)).toBeFocused();
  await expect(offer(page)).toHaveCount(0);
  const near = await answer(page, { color: 0xf28c28 }, "nearest_color");
  await expect.poll(() => shown(page)).toEqual(near);
  // A search has one color: a second word for one is a word.
  await input(page).fill("teal");
  await page.waitForTimeout(600);
  await expect(offer(page)).toHaveCount(0);
});

test("down and Return take a color's name right after its last letter", async ({ page }) => {
  await open(page, "in-words");
  await input(page).click();
  await page.keyboard.type("orange");
  await page.keyboard.press("ArrowDown");
  await expect(offer(page)).toHaveAttribute("aria-selected", "true");
  await expect(input(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveText("Orange");
  await expect(input(page)).toHaveValue("");
});

test("the words beside a color stay words", async ({ page }) => {
  await open(page, "in-words");
  await input(page).fill("green packaging");
  await expect(offer(page)).toHaveAccessibleName("Color Green packaging");
  await offer(page).click();
  await expect(chip(page)).toHaveText("Green");
  await expect(input(page)).toHaveValue("packaging ");
  await expect(input(page)).toBeFocused();
});

test("Return after six digits with # takes the color, and Escape makes them words", async ({
  page,
}) => {
  await open(page, "in-words");
  // At once, as one who pastes it does.
  await input(page).fill("#2F7D4F");
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveText("Color 2F7D4F");
  await expect(input(page)).toHaveValue("");

  await open(page, "in-words");
  await input(page).fill("#2F7D4F poster");
  await expect(offer(page)).toHaveText("Color 2F7D4Fposter↵");
  await expect(offer(page)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(offer(page)).toHaveCount(0);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(600);
  await expect(offer(page)).toHaveCount(0);
  await expect(chip(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue("#2F7D4F poster");
});

test("a word on its way to another offers no color, and Escape keeps the words", async ({
  page,
}) => {
  await open(page, "in-words");
  await input(page).click();
  const width = (await page.locator(".sq-search").boundingBox())?.width;
  // Typed without a rest, "red" is passed through.
  await page.evaluate(() => {
    window.__offers = 0;
    new MutationObserver(() => {
      if (document.querySelector(".sq-shell-suggest-said")) window.__offers = 1;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.keyboard.type("redesign");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.__offers)).toBe(0);
  await input(page).fill("teal");
  await expect(offer(page)).toHaveCount(1);
  // The pointer resting on it is no choice either.
  await offer(page).hover();
  await expect(offer(page)).toHaveAttribute("aria-selected", "false");
  // The field does not grow for it, as it does for a list that was asked for.
  expect((await page.locator(".sq-search").boundingBox())?.width).toBeLessThan(width ?? 0);
  await page.keyboard.press("Escape");
  await expect(offer(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue("teal");
  // Said no to once: more words beside it do not bring it back.
  await page.keyboard.type(" box");
  await page.waitForTimeout(600);
  await expect(offer(page)).toHaveCount(0);
  await expect(chip(page)).toHaveCount(0);
});
