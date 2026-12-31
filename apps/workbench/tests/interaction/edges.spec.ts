import { expect, type Page, test } from "@playwright/test";
import { atRest, cardsAtRest, openStory } from "../helpers/story.ts";

// Where things stand by one another: the switcher's words, what opens from a glass capsule, the two
// edges of a page, and the foot of each page in a window so small that the places stand there.

const LIBRARY = "app-shell--playground";

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
async function box(page: Page, selector: string): Promise<Box> {
  const b = await page.locator(selector).last().boundingBox();
  if (!b) throw new Error(`no box for ${selector}`);
  return { left: b.x, right: b.x + b.width, top: b.y, bottom: b.y + b.height };
}
/** Where the text of an element begins, which its box does not say. */
const wordsLeft = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
      if (!text) throw new Error("no words");
      range.selectNodeContents(text);
      return range.getBoundingClientRect().left;
    });

test("the switcher's words stand still as the page changes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStory(page, LIBRARY);
  const places = () =>
    page
      .locator(".sq-mode, .sq-mode-link")
      .evaluateAll((all) =>
        all.map((el) => [el.getBoundingClientRect()].map((b) => [b.x, b.width])),
      );
  const at = await places();
  for (const name of ["Collections", "Boards", "Library"]) {
    const link = page.locator(".sq-mode").getByRole("link", { name, exact: true });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    expect(await places()).toEqual(at);
  }
});

test("what opens from a glass capsule stands 8 px clear of it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStory(page, LIBRARY);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await atRest(page.locator(".sq-shell-view-menu"));
  const actions = await box(page, ".sq-toolbar-actions[aria-label='Library actions']");
  expect((await box(page, ".sq-shell-view-menu")).top - actions.bottom).toBeCloseTo(8, 0);
  await page.keyboard.press("Escape");

  await page.locator(".sq-grid-card[data-idx='1']").click();
  const bar = page.getByRole("toolbar", { name: "Selection" });
  for (const name of ["Add to Collection", "Add to Board", "Tag"]) {
    await bar.getByRole("button", { name, exact: true }).click();
    const opened = page.locator(".sq-menu, .sq-popover").last();
    await atRest(opened);
    await atRest(bar);
    const b = await opened.boundingBox();
    const glass = await bar.boundingBox();
    expect((glass?.y ?? 0) - ((b?.y ?? 0) + (b?.height ?? 0)), name).toBeCloseTo(8, 0);
    await page.keyboard.press("Escape");
    await expect(opened).toHaveCount(0);
  }
});

test("a page has two edges on each side: the toolbar's, and that of everything else", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStory(page, LIBRARY);
  await page.getByRole("link", { name: /^Inbox/ }).click();
  const line = page.locator(".sq-shell-view-line");
  await expect(line).toBeVisible();
  await cardsAtRest(page);
  const cards = await page.locator(".sq-grid-card").evaluateAll((all) => {
    const of = all.map((el) => el.getBoundingClientRect());
    return { left: Math.min(...of.map((b) => b.left)), right: Math.max(...of.map((b) => b.right)) };
  });
  expect(await wordsLeft(page, ".sq-shell-view-line")).toBeCloseTo(cards.left + 2, 0);
  const sort = await line.getByRole("button", { name: "Sort Into Collections" }).boundingBox();
  expect((sort?.x ?? 0) + (sort?.width ?? 0)).toBeCloseTo(cards.right, 0);
  const toolbar = await box(page, ".sq-toolbar");
  expect(toolbar.left).toBeCloseTo(cards.left + 12, 0);
  expect(toolbar.right).toBeCloseTo(cards.right - 12, 0);
});

test("the open search has one ring, its own; the chip Return would take has a fill", async ({
  page,
}) => {
  await openStory(page, LIBRARY);
  await page.locator(".sq-shell-search .sq-search-input").click();
  const chip = page.locator(".sq-shell-suggest-form[data-highlighted]");
  await expect(chip).toBeVisible();
  await expect(chip).toHaveCSS("box-shadow", "none");
  const fills = await page
    .locator(".sq-shell-suggest-form")
    .evaluateAll((all) => all.map((el) => getComputedStyle(el).backgroundImage !== "none"));
  expect(fills.filter(Boolean)).toHaveLength(1);
});

/** What stands last on a page, and what scrolls it. */
const FEET: [name: string, story: string, last: string, scrolls: string][] = [
  ["the cards", LIBRARY, ".sq-grid-card", ".sq-shell-grid"],
  ["the shelves", "app-collections--board", ".sq-collection", ".sq-collections"],
  ["the boards", "app-boards--many", ".sq-board-card", ".sq-boards"],
  [
    "the end of More Like This",
    "app-more-like-this--end-line",
    ".sq-shell-like-end > *",
    ".sq-shell-grid",
  ],
  ["the ways to add", "app-first-days--eleven", ".sq-first-days-way", ".sq-shell-grid"],
];
for (const [name, story, last, scrolls] of FEET) {
  test(`in a small window ${name} can be scrolled clear of the places at its foot`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await openStory(page, story);
    const places = await box(page, ".sq-mode");
    expect(places.bottom).toBeCloseTo(700 - 24, 0);
    // The grid and the shelves draw what is near: the end is there once they have drawn it.
    await expect
      .poll(async () => {
        await page
          .locator(scrolls)
          .first()
          .evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
        const ends = await page
          .locator(last)
          .evaluateAll((all) => Math.max(...all.map((el) => el.getBoundingClientRect().bottom)));
        // The ways in keep 16 px more where they do not fill the window.
        const over = Math.round(places.top - ends);
        return name === "the ways to add" && over === 24 ? 8 : over;
      })
      .toBe(8);
  });
}

for (const width of [1440, 1200, 1024]) {
  test(`at ${width} the search opens to the right: its words stay under the pointer`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openStory(page, LIBRARY);
    const at = await box(page, ".sq-toolbar .sq-search");
    await page.locator(".sq-shell-search .sq-search-input").click();
    await expect(page.locator(".sq-shell-suggest")).toBeVisible();
    const open = await box(page, ".sq-toolbar .sq-search");
    expect(open.left).toBeCloseTo(at.left, 0);
    const actions = await box(page, ".sq-toolbar .sq-toolbar-actions");
    expect(actions.left - open.right).toBeCloseTo(12, 0);
  });
}
