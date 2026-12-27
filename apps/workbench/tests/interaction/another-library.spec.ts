import { expect as baseExpect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// Another library is opened while one is in the window: one question first, and nothing is done by it;
// what does not open changes nothing; and there is a way back to the one that is left.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const MINE = "/Users/you/Pictures/Squurl/Main.squurllibrary";
const STUDIO = "/Volumes/T7/Work/Studio.squurllibrary";
const named = (name: string) => `“\u2068${name}\u2069”`;
const dialog = (page: Page) => page.getByRole("dialog");
const question = (page: Page, name = "Studio") =>
  page.getByRole("dialog", { name: `Open ${named(name)}?` });
/** The path of the library in the window, and of those that were left. */
const where = (page: Page) =>
  page.evaluate(() => {
    const { handlers } = window.__away?.library.service.place ?? {};
    const now = handlers?.["place.get"]();
    return [now?.place.displayPath, ...(now?.earlier ?? []).map((one) => one.displayPath)];
  });
const give = (page: Page, path: string) =>
  page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent("story-library-given", { detail })),
    path,
  );
const card = (page: Page) => page.locator(".sq-grid [data-idx]").first();

test("a cancel changes nothing, and the way back is chosen where it is the newer one", async ({
  page,
}) => {
  await openStory(page, "app-another-library--copy");
  const copy = page.getByRole("dialog", { name: "Open this copy of your library?" });
  await expect(copy.getByRole("term")).toHaveText(["This copy", "Your library"]);
  await expect(copy.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  expect(await where(page)).toEqual(["~/Pictures/Squurl/Main.squurllibrary"]);
  // It was answered: it does not come back with the next thing that happens.
  await give(page, STUDIO);
  await expect(page.getByText("There is no Squurl library there")).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
});

test("it opens in the same window, and Settings leads back", async ({ page }) => {
  await openStory(page, "app-another-library--another");
  await expect(question(page).getByRole("button", { name: "Open" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(card(page)).toBeVisible();
  expect(await where(page)).toEqual([STUDIO, "~/Pictures/Squurl/Main.squurllibrary"]);
  await page.keyboard.press("Meta+,");
  await page.getByRole("button", { name: `Open ${named("Main")} on this Mac` }).click();
  await expect.poll(() => where(page)).toEqual(["~/Pictures/Squurl/Main.squurllibrary", STUDIO]);
});

test("the command and the button in Settings ask the Mac for one", async ({ page }) => {
  await openStory(page, "app-library-away--open");
  await expect(card(page)).toBeVisible();
  await page.evaluate((path) => {
    if (!window.__away) return;
    window.__away.library.service.place.libraries.add(path);
  }, STUDIO);
  const fromPalette = async () => {
    await page.keyboard.press("Meta+k");
    await page.getByRole("combobox").last().fill("another library");
    await page.getByRole("option", { name: "Open Another Library…" }).click();
  };
  // Canceled in the panel.
  await fromPalette();
  await expect(page.getByRole("combobox", { name: /command/i })).toHaveCount(0);
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate((path) => {
    if (window.__away) window.__away.chosen = path;
  }, STUDIO);
  await fromPalette();
  await expect(question(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);

  await page.keyboard.press("Meta+,");
  const button = page.getByRole("button", { name: "Open Another Library…" });
  // Safari gives a button that is clicked no focus.
  await button.press("Enter");
  await expect(question(page)).toBeVisible();
  await question(page).getByRole("button", { name: "Cancel" }).click();
  // Settings is where it was, and so is the focus.
  await expect(question(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(await where(page)).toHaveLength(1);
});

test("the one that is open, and what is no library, are said in a sentence", async ({ page }) => {
  await openStory(page, "app-another-library--another");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await give(page, MINE);
  await expect(page.getByText("That library is open already.")).toBeVisible();
  await give(page, "/Users/you/Desktop");
  await expect(page.getByText("There is no Squurl library there.")).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
});

test("one that does not open says why, and the window goes on with its own", async ({ page }) => {
  await openStory(page, "app-another-library--refused");
  const open = question(page).getByRole("button", { name: "Open" });
  await open.click();
  await expect(question(page).getByRole("alert")).toContainText(
    "is open in another copy of Squurl",
  );
  expect(await where(page)).toEqual(["~/Pictures/Squurl/Main.squurllibrary"]);
  await expect(card(page)).toBeAttached();
  // Closed there, it opens at the next try.
  await page.evaluate(() => window.__away?.library.service.place.refusals.clear());
  await open.click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(() => where(page)).toEqual([STUDIO, "~/Pictures/Squurl/Main.squurllibrary"]);
});

test("a damaged one of theirs is offered its copy", async ({ page }) => {
  await openStory(page, "app-another-library--another");
  await page.evaluate((path) => {
    window.__away?.library.service.place.damaged.add(path);
  }, STUDIO);
  await question(page).getByRole("button", { name: "Open" }).click();
  const copy = page.getByRole("dialog", { name: "Open its copy instead?" });
  await expect(copy).toContainText("is damaged");
  await expect(question(page)).toHaveCount(0);
  await copy.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(await where(page)).toEqual(["~/Pictures/Squurl/Main.squurllibrary"]);
});

test("the question stands again when the library's own disk goes meanwhile", async ({ page }) => {
  await openStory(page, "app-another-library--long-copy");
  const copy = page.getByRole("dialog", { name: "Open this copy of your library?" });
  await expect(copy.getByRole("term")).toHaveCount(2);
  await page.evaluate(() => {
    const { place } = window.__away?.library.service ?? {};
    const disk = place?.disks.at(-1)?.name;
    if (disk) place.disconnect(disk);
  });
  // Under the question it is hidden from a screen reader.
  await expect(page.locator("h2", { hasText: "Your library is on" })).toBeAttached();
  // Now there is nothing to hold it against.
  await expect(copy).toContainText("once it can be opened, Settings › General leads back to it");
  await expect(copy.getByRole("term")).toHaveCount(0);
  await copy.getByRole("button", { name: "Open" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(card(page)).toBeVisible();
});
