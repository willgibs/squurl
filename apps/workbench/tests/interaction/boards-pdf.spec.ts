import { expect, type Page, test } from "@playwright/test";
import { atRest, openStory } from "../helpers/story.ts";

// A board on its way out as a PDF: the panel shows its pages, and what it asks of the host, which here
// makes nothing (Boards.stories.tsx). The file itself is held by the smoke check and the shell's tests.

const board = (page: Page) => page.locator(".sq-board-page:not([data-leaving])");
const surface = (page: Page) => board(page).locator(".sq-board-host").getByRole("listbox");
const button = (page: Page) => board(page).getByRole("button", { name: "Export", exact: true });
const panel = (page: Page) => page.locator(".sq-board-export");
const picture = (page: Page) => panel(page).locator(".sq-board-export-picture");
const facts = (page: Page) => panel(page).locator(".sq-board-export-facts");
const press = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true }).click();
const asked = (page: Page, what?: string) =>
  page.evaluate((what) => (window.__boards?.pdfs ?? []).filter((p) => p.what === what), what);
const toast = (page: Page) => page.locator(".sq-toast");
/** From here on a PDF is made only once this is called. */
const hold = (page: Page) =>
  page.evaluate(() => {
    if (!window.__boards) return;
    window.__boards.drawing = new Promise((done) => {
      Object.assign(window, { __made: () => done(true) });
    });
  });
const made = (page: Page) => page.evaluate(() => (window as { __made?: () => void }).__made?.());

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-boards--${story}`);
  await expect(surface(page)).toBeFocused();
  await expect(surface(page)).not.toHaveAttribute("data-moving");
  await button(page).click();
  await press(page, "PDF");
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 1280, height: 800 }));

test("its pages are the frames as Present shows them, and it is asked for once", async ({
  page,
}) => {
  await open(page, "present");
  await expect(facts(page)).toContainText("PDF, 6 pages");
  await expect(facts(page)).toContainText("3 things outside the frames are not in the PDF.");
  const titles: string[] = [];
  const next = panel(page).getByRole("button", { name: "Next Page" });
  // The panel grows into its place: measured on the way there, the button is a little smaller.
  await atRest(panel(page));
  const place = await next.boundingBox();
  for (let at = 1; at <= 6; at++) {
    await expect(panel(page).getByRole("status")).toHaveText(`${at} of 6`);
    titles.push((await picture(page).getAttribute("aria-label")) ?? "");
    // Under the pointer it stays, whatever the shape of the page.
    expect(await next.boundingBox()).toEqual(place);
    if (at < 6) await next.click();
  }
  await expect(next).toBeDisabled();
  expect(new Set(titles).size).toBe(6);

  // The same titles, one after another, in Present.
  await page.keyboard.press("Escape");
  await board(page).getByRole("button", { name: "Present", exact: true }).click();
  const show = page.locator(".sq-board-show").getByRole("status");
  for (const [i, title] of titles.entries()) {
    const name = title.replace(/^Page \d+, /, "");
    await expect(show).toContainText(/^Frame \d+$/.test(name) ? "Untitled frame" : name);
    await expect(show).toContainText(`${i + 1} of 6`);
    await page.keyboard.press("ArrowRight");
  }
});

test("near Save it is made, says how large it is, and that one is saved", async ({ page }) => {
  await open(page, "present");
  await press(page, "Dark");
  await expect(picture(page).locator(".sq-still")).toHaveAttribute("data-scheme", "dark");
  await panel(page).getByRole("button", { name: "Save…" }).hover();
  await expect(facts(page)).toContainText("PDF, 6 pages, 9.3 MB");
  await press(page, "Save…");
  await expect(toast(page)).toContainText("Saved the PDF.");
  await expect(panel(page)).toHaveCount(0);
  const [ready] = await asked(page, "ready");
  const [saved] = await asked(page, "save");
  expect(saved?.pdf).toEqual(ready?.pdf);
  expect(saved?.pdf).toMatchObject({ background: "dark", name: "A" });
  expect(await asked(page, "ready")).toHaveLength(2);
});

test("while it is saved it says which page it is at, also after the panel closed", async ({
  page,
}) => {
  await open(page, "present");
  await hold(page);
  await press(page, "Save…");
  await expect(facts(page)).toContainText("Making the PDF…");
  await page.evaluate(() => window.__boards?.drawn?.({ done: 2, of: 6 }));
  await expect(facts(page)).toContainText("Making page 3 of 6…");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await button(page).click();
  await expect(facts(page)).toContainText("Making page 3 of 6…");
  await made(page);
  await expect(toast(page)).toContainText("Saved the PDF.");
});

test("it can be stopped, and nothing is said to have failed", async ({ page }) => {
  await open(page, "present");
  await hold(page);
  await press(page, "Save…");
  await press(page, "Stop");
  await expect(panel(page).getByRole("button", { name: "Save…" })).toBeVisible();
  await expect(facts(page)).toContainText("PDF, 6 pages");
  expect(await asked(page, "stop")).toHaveLength(1);
  await expect(toast(page)).toHaveCount(0);
});

test("a board without frames is one page", async ({ page }) => {
  await open(page, "present-pictures");
  await expect(facts(page)).toHaveText("PDF, 1 page");
  await expect(panel(page).getByRole("button", { name: "Next Page" })).toHaveCount(0);
  await expect(picture(page).locator(".sq-still")).toHaveAttribute("data-ground", "board");
  // A PDF is not dragged out, and has no Copy.
  await expect(panel(page).getByRole("button", { name: "Copy" })).toHaveCount(0);
  await expect(picture(page)).toHaveCSS("cursor", "default");
});

test("credits come last when they are asked for, are printed, and are asked for again next time", async ({
  page,
}) => {
  await open(page, "present");
  const credits = panel(page).getByRole("switch", { name: "Credits at the end" });
  await expect(credits).not.toBeChecked();
  await credits.click();
  await expect(credits).toBeChecked();
  await expect(facts(page)).toContainText("PDF, 7 pages");
  // Just asked for, they are what shows.
  await expect(panel(page).getByRole("status")).toHaveText("7 of 7");
  await expect(picture(page)).toHaveAttribute("aria-label", /Credits/);
  await press(page, "Save…");
  await expect.poll(async () => (await asked(page, "save")).length).toBe(1);
  expect((await asked(page, "save"))[0]).toMatchObject({ pdf: { credits: true } });
  await expect(panel(page)).toHaveCount(0);

  await button(page).click();
  await press(page, "PDF");
  await expect(credits).toBeChecked();
  await expect(panel(page).getByRole("status")).toHaveText("1 of 7");
  await credits.click();
  await expect(facts(page)).toContainText("PDF, 6 pages");
});
