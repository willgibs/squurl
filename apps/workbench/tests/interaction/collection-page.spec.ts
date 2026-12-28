import { expect, type Page, test } from "@playwright/test";
import { openStory } from "../helpers/story.ts";

// A collection's own page says where you are: its name at the head of the grid, its count and the
// collections inside it, and the search field names it.

const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const field = (page: Page) => page.getByRole("searchbox", { name: /^Search / });
const top = (page: Page) => page.evaluate(() => document.querySelector(".sq-grid")?.scrollTop);
const cardTop = async (page: Page) =>
  (await page.locator(".sq-grid [data-idx='0']").boundingBox())?.y ?? -1;

async function open(page: Page, story: string): Promise<void> {
  await openStory(page, `app-collections--${story}`);
  await expect(page.locator(".sq-shell")).not.toHaveAttribute("data-settling");
}

test("names the collection and what is inside it; a press goes in, the parent's name goes back", async ({
  page,
}) => {
  await open(page, "opened-parent");
  await expect(heading(page)).toHaveText("Typography");
  await expect(page.locator(".sq-shell-head")).toContainText("5 items");
  await expect(field(page)).toHaveAttribute("placeholder", "Search Typography");
  const inside = page.getByRole("navigation", { name: "Inside Typography" });
  await inside.getByRole("link", { name: "Motion, 1 item" }).focus();
  await page.keyboard.press("Enter");
  await expect(heading(page)).toHaveText("Typography / Motion");
  await expect(field(page)).toHaveAttribute("placeholder", "Search Motion");
  // The link went with its page: the keyboard is in the new page's cards, not nowhere.
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".sq-grid")))
    .toBe(true);
  await heading(page).getByRole("link", { name: "Typography" }).click();
  await expect(heading(page)).toHaveText("Typography");
});

test("only a collection has a name at its head", async ({ page }) => {
  await open(page, "playground");
  await expect(heading(page)).toHaveCount(0);
  await expect(field(page)).toHaveAttribute("placeholder", "Search the library");
});

test("a search says how many it found, and the collection's own count comes back", async ({
  page,
}) => {
  await open(page, "opened-parent");
  const facts = page.locator(".sq-shell-head-facts > span");
  await expect(facts).toHaveText("5 items");
  await field(page).fill("zzzz");
  await expect(facts).toHaveText("0 of 5 items");
  await field(page).fill("");
  await expect(facts).toHaveText("5 items");
});

test("the name scrolls away with the cards; focus on it brings it back; a wheel over a link scrolls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 500 });
  await open(page, "opened-parent");
  const gap = async () => (await cardTop(page)) - ((await heading(page).boundingBox())?.y ?? 0);
  const rest = await gap();
  const link = page.getByRole("link", { name: "Motion, 1 item" });
  await link.hover();
  await page.mouse.wheel(0, 60);
  await expect.poll(() => top(page)).toBe(60);
  // Once, and not again by the browser once the cards are under the pointer.
  await page.waitForTimeout(400);
  expect(await top(page)).toBe(60);
  // The first card came under the pointer, which lifts it 2 px: the pointer leaves it.
  await page.mouse.move(1, 1);
  await expect.poll(gap).toBe(rest);
  await link.focus();
  await expect.poll(() => top(page)).toBe(0);
  await expect.poll(gap).toBe(rest);
});

test("a long name moves the cards down and the window's width moves them back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 700 });
  await open(page, "opened-long-name");
  const clear = async () => {
    const head = await page.locator(".sq-shell-head").boundingBox();
    return (await cardTop(page)) - ((head?.y ?? 0) + (head?.height ?? 0));
  };
  await expect.poll(clear).toBe(22);
  const narrow = await cardTop(page);
  await page.setViewportSize({ width: 1500, height: 700 });
  await expect.poll(() => cardTop(page)).toBeLessThan(narrow);
  await expect.poll(clear).toBe(22);
});

test("the collections past the twelfth wait behind one button, which hands focus on", async ({
  page,
}) => {
  await open(page, "opened-many-inside");
  const inside = page.getByRole("navigation", { name: "Inside Interiors" });
  await expect(inside.getByRole("link")).toHaveCount(12);
  await inside.getByRole("button", { name: "Show 5 More" }).focus();
  await page.keyboard.press("Enter");
  await expect(inside.getByRole("link")).toHaveCount(17);
  await expect(inside.getByRole("button")).toHaveCount(0);
  await expect(inside.getByRole("link").nth(12)).toBeFocused();
});

test("items dragged onto a collection inside are added to it", async ({ page }) => {
  await open(page, "opened-parent");
  const link = page.getByRole("link", { name: "Motion, 1 item" });
  const from = await page.locator(".sq-grid [data-idx='0']").boundingBox();
  const to = await link.boundingBox();
  if (!from || !to) throw new Error("no boxes");
  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 4 });
  await page.mouse.move(to.x + 30, to.y + 10, { steps: 8 });
  await expect(link).toHaveAttribute("data-drop-target", "");
  await page.mouse.up();
  await expect(page.getByRole("link", { name: "Motion, 2 items" })).toBeVisible();
});

test("an empty collection keeps its name over the empty state and counts nothing", async ({
  page,
}) => {
  await open(page, "opened-empty");
  await expect(heading(page)).toHaveText("Album covers");
  await expect(page.getByRole("status")).toContainText("This collection is empty");
  await expect(page.getByText("0 items")).toHaveCount(0);
});
