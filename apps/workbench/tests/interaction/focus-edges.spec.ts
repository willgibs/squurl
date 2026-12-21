import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// The focused view at its edges (lane FC1): an open asked for before the save's record or the
// view's own part has arrived, and a link whose picture fails after it opened. The story is
// "App/Focused view/Without pictures" (src/shell/FocusWithoutPictures.stories.tsx), whose
// stand-in client can hold `items.get`, add a note as another app would and send `media.ready`.

test.describe.configure({ timeout: 180_000 });
test.use({ viewport: { width: 1280, height: 800 } });

const story = (name: string) => `app-focused-view-without-pictures--${name}`;
const dialog = (page: Page) => page.getByRole("dialog");
const idOf = (page: Page, which: string) =>
  page.evaluate((c) => String(window.__focusWithoutPictures?.ids[c as "note"]), which);
const frames = (page: Page, n: number) =>
  page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) await new Promise((r) => requestAnimationFrame(r));
  }, n);

/** The grid card of a save, found by its place in the grid's rows. */
async function card(page: Page, id: string) {
  const idx = await page.evaluate(
    (i) => window.__squurlShell?.grid?.controller.rows.indexOf(i as never) ?? -1,
    id,
  );
  expect(idx).toBeGreaterThanOrEqual(0);
  return page.locator(`.sq-grid [data-idx='${idx}']`);
}

/** Opens the named save from its card, as Return does. */
async function openCase(page: Page, which: string): Promise<void> {
  const c = await card(page, await idOf(page, which));
  await c.evaluate((el: HTMLElement) => {
    el.focus();
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await expect(dialog(page)).toBeVisible();
}

test("a card double-clicked before its record arrives opens on the save once it has, never empty", async ({
  page,
}) => {
  await openStory(page, story("closed"));
  await page.evaluate(() => window.__focusWithoutPictures?.hold());
  const id = await page.evaluate(async () =>
    String(await window.__focusWithoutPictures?.add("Arrived from another app: a late note.")),
  );
  // Its card is in the grid, its record still on the way.
  await expect
    .poll(() =>
      page.evaluate(
        (i) => window.__squurlShell?.grid?.controller.rows.indexOf(i as never) ?? -1,
        id,
      ),
    )
    .toBeGreaterThanOrEqual(0);
  const late = await card(page, id);
  await expect(late).toBeVisible();
  expect(
    await page.evaluate(
      (i) => !window.__squurlShell?.grid?.controller.records?.get(i as never),
      id,
    ),
  ).toBe(true);
  await late.dblclick();
  await frames(page, 10);
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(() => window.__focusWithoutPictures?.release());
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator(".sq-focus-page[data-kind='note']")).toContainText(
    "Arrived from another app: a late note.",
  );
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
});

test("a note double-clicked before the focused view's part has arrived opens once it has", async ({
  page,
}) => {
  let release = () => {};
  const released = new Promise<void>((r) => {
    release = r;
  });
  await page.route("**/assets/FocusStage-*.js", async (route) => {
    await released;
    await route.continue();
  });
  // Not openStory: the shell counts the part in its first loads, so it never settles while held.
  await page.goto(`/iframe.html?id=${story("closed")}&viewMode=story&globals=scheme:light`);
  const note = page.locator(".sq-grid-card[data-words]").first();
  await expect(note).toBeVisible();
  const id = await idOf(page, "note");
  const target = await card(page, id);
  await expect(target).toBeVisible();
  await target.dblclick();
  await frames(page, 10);
  await expect(dialog(page)).toHaveCount(0);
  release();
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator(".sq-focus-page[data-kind='note']")).toContainText("Kerning notes");
});

test("a link whose picture fails after it opened shows its card's words in place through the close", async ({
  page,
}) => {
  let refuse = () => {};
  const refused = new Promise<void>((r) => {
    refuse = r;
  });
  await page.route("**/kc2-asked/**", async (route) => {
    await refused;
    await route.fulfill({ status: 404 });
  });
  await openStory(page, story("asked"));
  await openCase(page, "link");
  refuse();
  await expect(page.locator(".sq-focus-page[data-kind='link']")).toBeVisible();
  const linkCard = await card(page, await idOf(page, "link"));
  await expect(linkCard).toHaveAttribute("data-words", "");
  // Each frame of the close, until the layer has gone: the card's visibility and its face.
  await linkCard.evaluate((el) => {
    const seen = new Set<string>();
    (window as unknown as { __closeSeen: Set<string> }).__closeSeen = seen;
    const look = () => {
      seen.add(
        `${getComputedStyle(el).visibility}${el.hasAttribute("data-words") ? " words" : ""}`,
      );
      if (getComputedStyle(document.querySelector(".sq-morph") as Element).visibility !== "hidden")
        requestAnimationFrame(look);
      else seen.add("closed");
    };
    look();
  });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => [...(window as unknown as { __closeSeen: Set<string> }).__closeSeen]),
    )
    .toContain("closed");
  const seen = await page.evaluate(() => [
    ...(window as unknown as { __closeSeen: Set<string> }).__closeSeen,
  ]);
  expect(seen.sort()).toEqual(["closed", "visible words"]);
});

test("a picture that failed is asked for again when its save opens again", async ({ page }) => {
  const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#4a7"/></svg>`;
  let refuse = () => {};
  const refused = new Promise<void>((r) => {
    refuse = r;
  });
  let made = false;
  await page.route("**/kc2-asked/**", async (route) => {
    if (made) return route.fulfill({ contentType: "image/svg+xml", body: picture });
    await refused;
    return route.fulfill({ status: 404 });
  });
  await openStory(page, story("asked"));
  await openCase(page, "link");
  refuse();
  await expect(page.locator(".sq-focus-page[data-kind='link']")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  // Closed all the way: an open during the close takes it back, image and all.
  await expect(page.locator(".sq-morph")).toHaveCSS("visibility", "hidden");
  // The picture is made since: the core says so and the card shows it.
  made = true;
  const id = await idOf(page, "link");
  await page.evaluate((i) => window.__focusWithoutPictures?.ready(i as never), id);
  const linkCard = await card(page, id);
  await expect(linkCard.locator("img[data-loaded]")).toHaveCount(1);
  await expect(linkCard).not.toHaveAttribute("data-words", "");
  await openCase(page, "link");
  const image = page.locator(".sq-morph-image");
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth))
    .toBe(800);
  await expect(image).toHaveCSS("visibility", "visible");
  await expect(page.locator(".sq-focus-page")).toHaveCount(0);
});
