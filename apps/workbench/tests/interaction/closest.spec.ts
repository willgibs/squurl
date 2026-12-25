import { expect as baseExpect, type Locator, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A search whose words no item has together: what comes closest under a line that says so, in the
// library and beside a board, on the mock core.

test.describe.configure({ timeout: 180_000 });
const expect = baseExpect.configure({ timeout: 60_000 });

const total = (page: Page): Promise<number> =>
  page.evaluate(() => window.__squurlShell?.grid?.controller.total ?? -1);

/** A word of a card's title, which the search then finds. */
async function wordOf(card: Locator): Promise<string> {
  const word = /[A-Za-z]{4,}/.exec((await card.getAttribute("aria-label")) ?? "")?.[0] ?? "";
  expect(word).not.toBe("");
  return word;
}

test("the closest stand under one line, which goes with the search that needed it", async ({
  page,
}) => {
  await openStory(page, "app-shell--playground");
  const search = page.getByRole("searchbox", { name: "Search the library" });
  const line = page.locator(".sq-shell-view-line");
  const card = page.locator(".sq-grid-card").first();
  await expect(card).toBeVisible();
  const top = (await card.boundingBox())?.y ?? 0;
  const all = await total(page);
  const found = async () => {
    const n = await total(page);
    return n > 0 && n < all;
  };

  await search.fill("ember");
  await expect.poll(found).toBe(true);
  const embers = await total(page);
  await expect(line).toHaveCount(0);

  await search.fill("ember zzqx");
  await expect(line).toHaveText("Nothing mentions “zzqx”. These come closest.");
  // Heard with how many there are.
  await expect(page.locator("[data-announcer]")).toHaveText(
    `Nothing mentions “zzqx”. These come closest. ${embers} items`,
  );
  await expect.poll(() => total(page)).toBe(embers);
  // The cards make room for it, without a second look for a place.
  const [words, first] = [await line.boundingBox(), await card.boundingBox()];
  expect(first?.y).toBeGreaterThanOrEqual((words?.y ?? 0) + (words?.height ?? 0));

  await search.fill("ember");
  await expect(line).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(embers);
  await expect.poll(async () => (await card.boundingBox())?.y).toBe(top);

  // A word that nothing has comes close to nothing.
  await search.fill("zzqx");
  await expect(page.getByText("No results for “zzqx”")).toBeVisible();
  await expect(line).toHaveCount(0);
});

test("in a part of the library the line speaks of that part", async ({ page }) => {
  await openStory(page, "app-shell--playground");
  await page.getByRole("link", { name: /^Inbox/ }).click();
  const line = page.locator(".sq-shell-view-line");
  await expect(line).toHaveText(/^Items that are in no collection yet\./);
  await page.evaluate(() => {
    document.querySelector(".sq-shell-grid")?.setAttribute("data-same", "");
  });
  const word = await wordOf(page.locator(".sq-grid-card").first());
  await page.getByRole("searchbox", { name: "Search the library" }).fill(`${word} zzqx`);
  await expect(line).toHaveText("Nothing here mentions “zzqx”. These come closest.");
  // The same grid: the line changed its words and no more.
  await expect(page.locator(".sq-shell-grid[data-same]")).toHaveCount(1);
});

test("the library beside a board says it too", async ({ page }) => {
  await openStory(page, "app-boards--open");
  const panel = page.getByRole("complementary", { name: "Library" });
  await expect(page.locator(".sq-board").first()).toBeVisible();
  await page.keyboard.press("Meta+f");
  await expect(panel.getByRole("searchbox")).toBeFocused();
  await expect(panel.locator(".sq-grid-card").first()).toBeVisible();
  const word = await wordOf(panel.locator(".sq-grid-card").first());
  await panel.getByRole("searchbox").fill(`${word} zzqx`);
  const line = panel.locator(".sq-shell-view-line");
  await expect(line).toHaveText("Nothing mentions “zzqx”. These come closest.");
  const [words, card] = [
    await line.boundingBox(),
    await panel.locator(".sq-grid-card").first().boundingBox(),
  ];
  expect(card?.y).toBeGreaterThanOrEqual((words?.y ?? 0) + (words?.height ?? 0) - 1);
});
