import { expect, type Page, test } from "@playwright/test";
import { chosenText, pullOut } from "../helpers/chosen.ts";
import { openStory } from "../helpers/story.ts";

// What a press can choose as text. WebKit begins a choice even where none may be, once the pointer
// has left it, and it reaches over all that lies between: pictures stood under its color after they
// had been dragged into another app. Words that are there to be copied are chosen as ever.

test.use({ viewport: { width: 1280, height: 800 } });

const middle = async (page: Page, selector: string): Promise<[number, number]> => {
  const it = page.locator(selector).filter({ visible: true }).first();
  await expect(it).toBeVisible();
  const b = await it.boundingBox();
  if (!b) throw new Error(`no ${selector}`);
  return [b.x + b.width / 2, b.y + b.height / 2];
};

/** What is pressed and pulled out of the window: the story, how it is made ready, and where. */
const PULLED: [string, string, string, ((page: Page) => Promise<void>)?][] = [
  ["a card", "app-rediscover--closed", ".sq-grid-card[data-idx='1']"],
  ["a card of words", "app-focused-view-without-pictures--closed", ".sq-grid-card .sq-grid-words"],
  ["the Inspector's small picture", "app-more-like-this--inspector-similar", ".sq-inspector-near"],
  ["a video that is open", "app-focused-view-video--playground", ".sq-focus-media[data-shown]"],
  [
    "a PDF's page",
    "app-pdf-pages--library",
    ".sq-pdf-page[data-shown]",
    async (page) => {
      const card = page.locator(`.sq-grid [role="option"][aria-label*="Orchard Press"]`).first();
      await card.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".sq-pdf[data-up]")).toBeVisible();
    },
  ],
  ["a thing on a board", "app-boards--present", ".sq-board-host .sq-node--item"],
  [
    "a board that is presented",
    "app-boards--present",
    ".sq-board-show",
    async (page) => {
      await expect(page.locator(".sq-board-host > .sq-board")).toBeFocused();
      await page.keyboard.press("Alt+Meta+KeyP");
    },
  ],
  ["a picture in the panel over other apps", "app-from-any-app--opened", ".sq-any-tile"],
];

for (const [what, story, selector, ready] of PULLED) {
  test(`${what}, pulled out of the window, chooses no text`, async ({ page }) => {
    await openStory(page, story);
    await ready?.(page);
    await pullOut(page, ...(await middle(page, selector)));
    expect(await chosenText(page)).toBeNull();
    await page.mouse.up();
    expect(await chosenText(page)).toBeNull();
  });
}

const words = async (page: Page) => {
  const b = await page.locator(".sq-shell-image-text").boundingBox();
  if (!b) throw new Error("no words");
  await page.mouse.move(b.x + 4, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 48, { steps: 6 });
  return b;
};

test("a picture's words are chosen as ever, and a press on the picture lets them go", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit-text");
  await words(page);
  await page.mouse.up();
  expect((await page.evaluate(() => String(getSelection()))).length).toBeGreaterThan(8);
  await pullOut(page, ...(await middle(page, ".sq-morph-image")));
  expect(await chosenText(page)).toBeNull();
  await page.mouse.up();
});

test("a choice of words that is drawn on over the picture leaves it its own colors", async ({
  page,
}) => {
  await openStory(page, "app-inspector--edit-text");
  const [x, y] = await middle(page, ".sq-morph-image");
  const clip = { x: x - 20, y: y - 20, width: 40, height: 40 };
  const before = await page.screenshot({ clip });
  await words(page);
  // Out by the far side of the window: all that lies between is chosen, the picture too.
  await page.mouse.move(-40, 300, { steps: 8 });
  const reached = await page.evaluate(() => {
    const picture = document.querySelector(".sq-morph-image");
    return !!picture && !!getSelection()?.containsNode(picture, true);
  });
  expect(reached).toBe(true);
  expect(before.equals(await page.screenshot({ clip }))).toBe(true);
  await page.mouse.up();
});

test("a note that is open has its words chosen", async ({ page }) => {
  await openStory(page, "app-focused-view-without-pictures--note");
  const b = await page
    .locator(".sq-focus-page[data-kind='note'] .sq-focus-page-text")
    .boundingBox();
  if (!b) throw new Error("no words");
  await page.mouse.move(b.x + 4, b.y + 12);
  await page.mouse.down();
  await page.mouse.move(b.x + 160, b.y + 12, { steps: 6 });
  await page.mouse.up();
  const many = await page.evaluate(() => {
    const field = document.activeElement;
    return field instanceof HTMLTextAreaElement
      ? field.selectionEnd - field.selectionStart
      : String(getSelection()).length;
  });
  expect(many).toBeGreaterThan(3);
});
